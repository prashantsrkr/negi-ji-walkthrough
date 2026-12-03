// SketchUp export for the walkthrough.
//
//   cd tools/export && npm install && npm run export
//
// 1. Serves the walkthrough folder locally and opens index.html?export in headless Chromium (the
//    furniture stays as separate pieces there), waits until the baked lighting, the texture scans
//    and the models have all loaded, then reads the scene from the page twice: once in full detail
//    and once with low-poly leaves.
// 2. Writes two COLLADA files for SketchUp Pro (File > Import > COLLADA), each zipped with its
//    textures, into ./out:
//      Negi_Ji_Home_edit.zip    lighter: dense pieces simplified (for working on the design)
//      Negi_Ji_Home_render.zip  full detail (for client renders in V-Ray, Enscape, D5 and the like)
//    Units are feet. Every piece is its own group, named, inside a group per category
//    (Walls, Floors, Furniture and decor, Soft furnishings, Plants, Lighting ...) inside a group per
//    room. Lamp and LED surfaces use materials named LIGHT_..., ready to be made emissive.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { MeshoptSimplifier } from "meshoptimizer";
import AdmZip from "adm-zip";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Playwright via require(): this folder's copy, or a machine-wide install when there is one
const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(HERE, "out");
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s]`, ...a);

// ---- 1. serve the page and read the scene ----------------------------------------------------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webp": "image/webp" };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": TYPES[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
// the local copy of three.js when there is one (same version as the page), else the CDN
const localThree = [path.join(HERE, "node_modules/three"), path.join(HERE, "../bake/node_modules/three")].find((p) => fs.existsSync(p));
if (localThree)
  await page.route("https://cdn.jsdelivr.net/npm/three@0.160.0/**", (r) =>
    r.fulfill({ path: path.join(localThree, r.request().url().split("three@0.160.0/")[1]), contentType: "text/javascript" }),
  );
let sink = null;
await page.exposeFunction("__emit", (p) => sink(p));
log("loading the walk-through with its scans and models (a few minutes in software rendering)");
await page.goto(`http://127.0.0.1:${server.address().port}/index.html?export`);
for (let last = "", tw = Date.now(); ; ) {
  const st = await page.evaluate(() => (typeof window.__sceneExport === "function" && window.walkthroughStatus ? window.walkthroughStatus() : null)).catch(() => null);
  if (st?.done) break;
  const line = st ? `textures ${st.textures}, models ${st.models}, pending ${st.pending}` : "building";
  if (line !== last || Date.now() - tw > 60000) {
    log("  " + line);
    last = line;
    tw = Date.now();
  }
  if (Date.now() - t0 > 30 * 60 * 1000) throw new Error("The page did not finish loading. Page errors: " + errors.join(" | "));
  await new Promise((r) => setTimeout(r, 3000));
}
const status = await page.evaluate(() => window.walkthroughStatus());
log("loaded:", JSON.stringify(status));

async function extract(opts) {
  const data = { textures: new Map(), materials: new Map(), pieces: [] };
  sink = (p) => {
    if (p.type === "texture") data.textures.set(p.id, p);
    else if (p.type === "material") data.materials.set(p.id, p);
    else if (data.pieces.push(p) % 200 === 0) log(`  ${data.pieces.length} pieces read`);
  };
  const r = await page.evaluate((o) => window.__sceneExport(window.__emit, o), opts);
  log(`read ${r.pieces} pieces, ${r.materials} materials, ${r.textures} textures`);
  return data;
}
const full = await extract({ lowLeaves: false, maxTex: 1024 });
const light = await extract({ lowLeaves: true, maxTex: 1024 });
await browser.close();
server.close();
if (errors.length) log("page errors:", errors.join(" | "));

// ---- 2. geometry: decode, simplify -----------------------------------------------------------
await MeshoptSimplifier.ready;
const dec = (b64, T) => {
  if (!b64) return null;
  const b = Buffer.from(b64, "base64");
  return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
// drop vertices no triangle uses any more
function compact(m) {
  const used = new Int32Array(m.pos.length / 3).fill(-1);
  let n = 0;
  for (const i of m.idx) if (used[i] < 0) used[i] = n++;
  const pos = new Float32Array(n * 3),
    nrm = new Float32Array(n * 3),
    uv = m.uv ? new Float32Array(n * 2) : null;
  for (let i = 0; i < used.length; i++) {
    const j = used[i];
    if (j < 0) continue;
    pos.set(m.pos.subarray(i * 3, i * 3 + 3), j * 3);
    nrm.set(m.nrm.subarray(i * 3, i * 3 + 3), j * 3);
    if (uv) uv.set(m.uv.subarray(i * 2, i * 2 + 2), j * 2);
  }
  return { ...m, pos, nrm, uv, idx: m.idx.map((i) => used[i]) };
}
// simplify dense meshes: keeps the silhouette within `error` (a fraction of the mesh's size)
function simplify(m, ratio, error, minTris) {
  const tris = m.idx.length / 3;
  if (tris <= minTris) return m;
  const target = Math.max(minTris * 3, Math.floor((m.idx.length * ratio) / 3) * 3);
  const [idx] = MeshoptSimplifier.simplify(m.idx, m.pos, 3, target, error);
  return idx.length >= 3 ? compact({ ...m, idx }) : m;
}
const SOFT_NAMES = /linen|duvet|throw|fab|boucle|velvet|cotton|knit|sand|taupe|grey/i;
function prepare(data, lod) {
  let before = 0,
    after = 0;
  for (const p of data.pieces)
    p.meshes = p.meshes.map((s) => {
      let m = { mat: s.mat, pos: dec(s.pos, Float32Array), nrm: dec(s.nrm, Float32Array), uv: dec(s.uv, Float32Array), idx: dec(s.idx, Uint32Array) };
      before += m.idx.length / 3;
      const name = data.materials.get(m.mat)?.name || "",
        procLeaf = /^leaf\d/.test(name); // the generated leaves are already low-poly in the light read
      if (lod === "edit") {
        if (p.model) m = simplify(m, 0.12, 0.04, 100); // scanned models (plants, cabinet, books): dense
        else if (!procLeaf) m = simplify(m, SOFT_NAMES.test(name) ? 0.18 : 0.25, 0.012, 200);
      }
      if (lod === "render") {
        if (p.model) m = simplify(m, 0.45, 0.003, 5000); // the scans carry far more detail than shows
        else m = simplify(m, 0.5, 0.0015, 20000);
      }
      after += m.idx.length / 3;
      return m;
    });
  log(`${lod}: ${Math.round(before).toLocaleString()} -> ${Math.round(after).toLocaleString()} triangles`);
  return after;
}

// ---- 3. COLLADA ------------------------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tok = (s) => String(s).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
const rgb = (hex) => [0, 2, 4].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4)).join(" ");
const num = (x) => {
  const r = Math.round(x * 10000) / 10000;
  return r === 0 ? "0" : String(r);
};
function writeDae(data, file) {
  const fd = fs.openSync(file, "w");
  let buf = [],
    size = 0;
  const w = (s) => {
    buf.push(s);
    size += s.length;
    if (size > 1 << 22) flush();
  };
  const flush = () => {
    fs.writeSync(fd, buf.join(""));
    buf = [];
    size = 0;
  };
  const now = new Date().toISOString();
  w(`<?xml version="1.0" encoding="utf-8"?>\n<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">\n`);
  w(`<asset><contributor><author>Taksha Studio</author><authoring_tool>Negi Ji's Home walk-through, tools/export</authoring_tool></contributor><created>${now}</created><modified>${now}</modified><unit name="foot" meter="0.3048"/><up_axis>Y_UP</up_axis></asset>\n`);
  w(`<library_images>\n`);
  for (const t of data.textures.values()) w(`<image id="img-${t.id}" name="${t.id}"><init_from>textures/${t.id}.${t.ext}</init_from></image>\n`);
  w(`</library_images>\n<library_effects>\n`);
  for (const m of data.materials.values()) {
    w(`<effect id="fx-${m.id}"><profile_COMMON>`);
    if (m.tex) w(`<newparam sid="surf-${m.id}"><surface type="2D"><init_from>img-${m.tex}</init_from></surface></newparam><newparam sid="samp-${m.id}"><sampler2D><source>surf-${m.id}</source></sampler2D></newparam>`);
    w(`<technique sid="common"><lambert>`);
    if (m.glow) w(`<emission><color>${rgb(m.color)} 1</color></emission>`);
    w(m.tex ? `<diffuse><texture texture="samp-${m.id}" texcoord="UVSET0"/></diffuse>` : `<diffuse><color>${rgb(m.color)} 1</color></diffuse>`);
    if (m.opacity < 1) w(`<transparent opaque="A_ONE"><color>1 1 1 ${m.opacity.toFixed(3)}</color></transparent><transparency><float>1</float></transparency>`);
    w(`</lambert></technique></profile_COMMON></effect>\n`);
  }
  w(`</library_effects>\n<library_materials>\n`);
  for (const m of data.materials.values()) w(`<material id="${m.id}" name="${esc(m.name)}"><instance_effect url="#fx-${m.id}"/></material>\n`);
  w(`</library_materials>\n<library_geometries>\n`);
  let gi = 0;
  for (const p of data.pieces)
    for (const m of p.meshes) {
      const id = `g${gi++}`,
        nv = m.pos.length / 3,
        nt = m.idx.length / 3;
      m.gid = id;
      const arr = (a) => {
        let s = "";
        for (let i = 0; i < a.length; i++) s += (i ? " " : "") + num(a[i]);
        return s;
      };
      w(`<geometry id="${id}"><mesh>`);
      w(`<source id="${id}-p"><float_array id="${id}-pa" count="${nv * 3}">${arr(m.pos)}</float_array><technique_common><accessor source="#${id}-pa" count="${nv}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>`);
      w(`<source id="${id}-n"><float_array id="${id}-na" count="${nv * 3}">${arr(m.nrm)}</float_array><technique_common><accessor source="#${id}-na" count="${nv}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>`);
      if (m.uv) w(`<source id="${id}-t"><float_array id="${id}-ta" count="${nv * 2}">${arr(m.uv)}</float_array><technique_common><accessor source="#${id}-ta" count="${nv}" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>`);
      w(`<vertices id="${id}-v"><input semantic="POSITION" source="#${id}-p"/></vertices>`);
      w(`<triangles material="${m.mat}" count="${nt}"><input semantic="VERTEX" source="#${id}-v" offset="0"/><input semantic="NORMAL" source="#${id}-n" offset="0"/>`);
      if (m.uv) w(`<input semantic="TEXCOORD" source="#${id}-t" offset="0" set="0"/>`);
      w(`<p>${m.idx.join(" ")}</p></triangles></mesh></geometry>\n`);
    }
  w(`</library_geometries>\n<library_visual_scenes><visual_scene id="scene" name="Negi Ji's Home">\n`);
  // rooms > categories > pieces
  const tree = new Map();
  for (const p of data.pieces) {
    if (!tree.has(p.room)) tree.set(p.room, new Map());
    const cats = tree.get(p.room);
    if (!cats.has(p.category)) cats.set(p.category, []);
    cats.get(p.category).push(p);
  }
  let ni = 0;
  for (const [room, cats] of [...tree].sort((a, b) => a[0].localeCompare(b[0]))) {
    w(`<node id="n${ni++}" name="${esc(room)}">\n`);
    for (const [cat, list] of [...cats].sort((a, b) => a[0].localeCompare(b[0]))) {
      w(` <node id="n${ni++}" name="${esc(room + " - " + cat)}" layer="${tok(cat)}">\n`);
      for (const p of list) {
        w(`  <node id="n${ni++}" name="${esc(p.name)}">`);
        for (const m of p.meshes)
          w(`<instance_geometry url="#${m.gid}"><bind_material><technique_common><instance_material symbol="${m.mat}" target="#${m.mat}"><bind_vertex_input semantic="UVSET0" input_semantic="TEXCOORD" input_set="0"/></instance_material></technique_common></bind_material></instance_geometry>`);
        w(`</node>\n`);
      }
      w(` </node>\n`);
    }
    w(`</node>\n`);
  }
  w(`</visual_scene></library_visual_scenes>\n<scene><instance_visual_scene url="#scene"/></scene>\n</COLLADA>\n`);
  flush();
  fs.closeSync(fd);
}

// ---- 4. write and zip --------------------------------------------------------------------------
fs.mkdirSync(OUT, { recursive: true });
const summary = [];
for (const [lod, data] of [["edit", light], ["render", full]]) {
  const tris = prepare(data, lod),
    dir = path.join(OUT, `Negi_Ji_Home_${lod}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "textures"), { recursive: true });
  for (const t of data.textures.values()) fs.writeFileSync(path.join(dir, "textures", `${t.id}.${t.ext}`), Buffer.from(t.data, "base64"));
  writeDae(data, path.join(dir, `Negi_Ji_Home_${lod}.dae`));
  fs.writeFileSync(
    path.join(dir, "README.txt"),
    [
      `Negi Ji's Home: ${lod === "edit" ? "lighter model for editing the design" : "full-detail model for renders"}`,
      `Made by Taksha Studio from the 3D walk-through.`,
      ``,
      `SketchUp Pro: File > Import, choose COLLADA (*.dae), pick Negi_Ji_Home_${lod}.dae (keep the textures folder next to it).`,
      `Import options: tick "Validate COLLADA file" off for speed; "Merge coplanar faces" on for cleaner walls.`,
      `Units are feet. Every piece is a named group, inside a group per category, inside a group per room.`,
      `After importing: select all, right-click > Soften/Smooth Edges (about 30 degrees) for smooth cushions and curves.`,
      `Lamps and LED strips use materials named LIGHT_...: make those emissive in your renderer (V-Ray, Enscape, D5).`,
      `${Math.round(tris).toLocaleString()} triangles, ${data.pieces.length} pieces, ${data.textures.size} textures.`,
    ].join("\n"),
  );
  const zip = new AdmZip();
  zip.addLocalFolder(dir);
  zip.writeZip(`${dir}.zip`);
  const mb = (f) => (fs.statSync(f).size / 1e6).toFixed(1);
  summary.push(`${lod}: ${Math.round(tris).toLocaleString()} triangles, ${data.pieces.length} pieces, ${data.textures.size} textures, .dae ${mb(path.join(dir, `Negi_Ji_Home_${lod}.dae`))} MB, zip ${mb(`${dir}.zip`)} MB`);
}
for (const s of summary) log(s);
log(`done: ${OUT}`);
