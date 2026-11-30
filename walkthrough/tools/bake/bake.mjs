// Light bake for the walkthrough.
//
//   cd tools/bake && npm install && npm run bake        (about a few minutes on 4 cores)
//   npm run bake:quick                                   (fast, noisier preview)
//
// 1. Serves the walkthrough folder locally and opens index.html?bake in headless Chromium.
// 2. Reads the exact geometry, materials, room lights and lightmap layout from the page.
// 3. Traces rays on every CPU core: sky light and each room's lamps, with occlusion and one bounce,
//    for every lightmap texel (walls, floors, ceilings, stairs) and for a 1 ft grid of probes that
//    lights the furniture.
// 4. Writes ../../lightmaps/: lightmap.lmz (4 RGBA planes: sky + 15 room channels, gzip),
//    volume.bin (probe grid, half floats), meta.json.
//    meta.json carries the layout fingerprint; the page ignores a bake made for other geometry.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import zlib from "node:zlib";
import { DataUtils } from "three";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Playwright via require(): uses this folder's copy, or a machine-wide install when there is one
const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(ROOT, "lightmaps");
const QUICK = process.argv.includes("--quick");
const SAMPLES = QUICK ? { texel: 16, lamp: 4, probe: 16 } : { texel: 64, lamp: 8, probe: 48 };
const THREADS = Math.max(1, os.cpus().length);
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s]`, ...a);

// ---- 1. serve + extract --------------------------------------------------------------------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".bin": "application/octet-stream" };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": TYPES[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
log(`extracting the scene from index.html (port ${port})`);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
// use the local copy of three.js when available (works offline, same version as the page)
const localThree = path.join(HERE, "node_modules/three");
if (fs.existsSync(localThree))
  await page.route("https://cdn.jsdelivr.net/npm/three@0.160.0/**", (r) =>
    r.fulfill({ path: path.join(localThree, r.request().url().split("three@0.160.0/")[1]), contentType: "text/javascript" }),
  );
await page.goto(`http://127.0.0.1:${port}/index.html?bake`);
await page.waitForFunction(() => typeof window.__bakeExport === "function", null, { timeout: 120000 }).catch(() => {
  throw new Error("The page did not expose its bake data. Page errors: " + errors.join(" | "));
});
const data = await page.evaluate(() => window.__bakeExport());
await browser.close();
server.close();
const dec = (b64, T) => {
  const b = Buffer.from(b64, "base64");
  return new T(b.buffer, b.byteOffset, b.byteLength / T.BYTES_PER_ELEMENT);
};
const shared = (src, T) => {
  const sab = new SharedArrayBuffer(src.byteLength);
  const out = new T(sab);
  out.set(src);
  return out;
};
const tris = shared(dec(data.tris, Float32Array), Float32Array);
const triMat = shared(dec(data.triMat, Uint16Array), Uint16Array);
const faces = shared(dec(data.faces, Float32Array), Float32Array);
const nFaces = faces.length / 11;
const { w: W, h: H, pad: PAD } = data.atlas;
const [nx, ny, nz] = data.volume.n;
const nProbes = nx * ny * nz;
let texels = 0;
for (let f = 0; f < nFaces; f++) texels += faces[f * 11 + 2] * faces[f * 11 + 3];
log(`${(tris.length / 9).toLocaleString()} triangles, ${nFaces} surfaces, ${texels.toLocaleString()} lightmap texels (${W}x${H}), ${nProbes.toLocaleString()} probes, ${data.lights.length} room lights, ${THREADS} threads${QUICK ? ", quick" : ""}`);

// ---- 2. trace on all cores --------------------------------------------------------------------
const workers = await Promise.all(
  Array.from({ length: THREADS }, (_, i) => {
    const w = new Worker(path.join(HERE, "worker.mjs"), {
      workerData: { tris, triMat, mats: data.mats, faces, lights: data.lights, atlas: data.atlas, volume: data.volume, samples: SAMPLES, seed: i + 1 },
    });
    return new Promise((res) => w.once("message", () => res(w)));
  }),
);
async function run(kind, total, chunk, onResult) {
  let next = 0,
    done = 0,
    lastLog = 0;
  await Promise.all(
    workers.map(
      (w) =>
        new Promise((resolve) => {
          const send = () => {
            if (next >= total) return resolve();
            const from = next,
              to = Math.min(total, next + chunk);
            next = to;
            w.postMessage({ kind, from, to });
          };
          w.on("message", (m) => {
            if (m.kind !== kind) return;
            onResult(m);
            done += kind === "faces" ? m.res.length : m.res.length / 5;
            if (Date.now() - lastLog > 5000) {
              lastLog = Date.now();
              log(`  ${kind}: ${((done / total) * 100).toFixed(0)}%`);
            }
            send();
          });
          send();
        }),
    ),
  );
  for (const w of workers) w.removeAllListeners("message");
}

const CH = 16;
const atlas = new Float32Array(W * H * CH);
const inside = new Uint8Array(W * H);
log("baking lightmaps");
const faceData = new Array(nFaces);
await run("faces", nFaces, 24, (m) => m.res.forEach((r, i) => (faceData[m.from + i] = r)));

// ---- 3. clean up each surface: fill buried texels, soften noise, pad the edges -----------------
for (let f = 0; f < nFaces; f++) {
  const o = f * 11,
    x0 = faces[o] + PAD,
    y0 = faces[o + 1] + PAD,
    iw = faces[o + 2],
    ih = faces[o + 3],
    src = faceData[f];
  const val = (i, j, c) => src[(j * iw + i) * 17 + c],
    bad = (i, j) => src[(j * iw + i) * 17 + 16] > 0;
  const clean = new Float32Array(iw * ih * CH);
  const anyGood = (() => {
    for (let t = 0; t < iw * ih; t++) if (!src[t * 17 + 16]) return true;
    return false;
  })();
  // 7x7 gaussian over good texels only, within this surface (light is smooth; noise is not)
  const K = [1, 6, 15, 20, 15, 6, 1],
    R = 3;
  for (let j = 0; j < ih; j++)
    for (let i = 0; i < iw; i++) {
      let wsum = 0;
      const acc = new Float64Array(CH);
      for (let dj = -R; dj <= R; dj++)
        for (let di = -R; di <= R; di++) {
          const ii = i + di,
            jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= iw || jj >= ih || (anyGood && bad(ii, jj))) continue;
          const wgt = K[di + R] * K[dj + R];
          wsum += wgt;
          for (let c = 0; c < CH; c++) acc[c] += wgt * val(ii, jj, c);
        }
      if (!wsum) {
        // a buried texel with no good neighbour nearby: borrow from the nearest good one in its row/column
        let best = -1,
          bd = 1e9;
        for (let t = 0; t < iw * ih; t++)
          if (!src[t * 17 + 16]) {
            const d = Math.abs((t % iw) - i) + Math.abs(Math.floor(t / iw) - j);
            if (d < bd) (bd = d), (best = t);
          }
        for (let c = 0; c < CH; c++) acc[c] = best < 0 ? val(i, j, c) : src[best * 17 + c];
        wsum = 1;
      }
      for (let c = 0; c < CH; c++) clean[(j * iw + i) * CH + c] = acc[c] / wsum;
    }
  // write with padding: edge texels repeat outwards so filtering never pulls in a neighbour
  for (let j = -PAD; j < ih + PAD; j++)
    for (let i = -PAD; i < iw + PAD; i++) {
      const ci = Math.min(iw - 1, Math.max(0, i)),
        cj = Math.min(ih - 1, Math.max(0, j)),
        t = ((y0 + j) * W + (x0 + i)) * CH;
      for (let c = 0; c < CH; c++) atlas[t + c] = clean[(cj * iw + ci) * CH + c];
    }
}

// ---- 4. probes --------------------------------------------------------------------------------
log("baking the furniture light grid");
const probes = new Float32Array(nProbes * 5);
await run("probes", nProbes, 256, (m) => probes.set(m.res, m.from * 5));
for (const w of workers) w.terminate();
// probes buried inside walls or furniture take the average of their open neighbours
const good = new Uint8Array(nProbes);
for (let p = 0; p < nProbes; p++) good[p] = probes[p * 5 + 4] ? 0 : 1;
for (let pass = 0; pass < 6; pass++) {
  const next = good.slice();
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const p = x + nx * (y + ny * z);
        if (good[p]) continue;
        const acc = [0, 0, 0, 0];
        let n = 0;
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          const X = x + dx, Y = y + dy, Z = z + dz;
          if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
          const q = X + nx * (Y + ny * Z);
          if (!good[q]) continue;
          for (let c = 0; c < 4; c++) acc[c] += probes[q * 5 + c];
          n++;
        }
        if (n) {
          for (let c = 0; c < 4; c++) probes[p * 5 + c] = acc[c] / n;
          next[p] = 1;
        }
      }
  good.set(next);
}

// ---- 5. write files ---------------------------------------------------------------------------
fs.mkdirSync(OUT, { recursive: true });
const pct = (arr, stride, chans, q) => {
  const v = [];
  for (let t = 0; t < arr.length; t += stride) for (const c of chans) if (arr[t + c] > 0) v.push(arr[t + c]);
  v.sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * q))] : 1;
};
const SKY_MAX = 1.25;
const LAMP_MAX = Math.max(1, pct(atlas, CH, Array.from({ length: 15 }, (_, i) => i + 1), 0.999));
const enc = (x, max) => Math.round(Math.sqrt(Math.min(Math.max(x / max, 0), 1)) * 255);
// raw bytes rather than PNG: browsers may alter colour where a PNG's alpha is 0, and here alpha is data
const planes = new Uint8Array(W * H * 16);
for (let m = 0; m < 4; m++)
  for (let t = 0; t < W * H; t++)
    for (let c = 0; c < 4; c++) {
      const ch = m * 4 + c;
      planes[m * W * H * 4 + t * 4 + c] = ch === 0 ? enc(atlas[t * CH], SKY_MAX) : enc(atlas[t * CH + ch], LAMP_MAX);
    }
for (const f of fs.readdirSync(OUT)) if (/^lm\d\.png$/.test(f)) fs.unlinkSync(path.join(OUT, f)); // older format
fs.writeFileSync(path.join(OUT, "lightmap.lmz"), zlib.gzipSync(planes, { level: 9 }));
const half = new Uint16Array(nProbes * 4);
for (let p = 0; p < nProbes; p++) for (let c = 0; c < 4; c++) half[p * 4 + c] = DataUtils.toHalfFloat(probes[p * 5 + c]);
fs.writeFileSync(path.join(OUT, "volume.bin"), Buffer.from(half.buffer));
const meta = {
  hash: data.hash,
  atlas: data.atlas,
  lightmap: { file: "lightmap.lmz", planes: 4, encoding: "sqrt, 8-bit; plane 0 = sky + rooms 0-2, then 4 rooms per plane" },
  skyMax: SKY_MAX,
  lampMax: LAMP_MAX,
  rooms: data.lights.map((l) => l.name),
  volume: { file: "volume.bin", ...data.volume },
  samples: SAMPLES,
  bakedAt: new Date().toISOString(),
};
fs.writeFileSync(path.join(OUT, "meta.json"), JSON.stringify(meta, null, 2));
log(`done: lightmap.lmz, volume.bin, meta.json in ${path.relative(process.cwd(), OUT) || OUT} (lamp scale ${LAMP_MAX.toFixed(1)})`);
