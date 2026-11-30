// Downloads the CC0 texture sets listed in sets.json and writes ../../textures/<id>/{color,normal,rough}.ktx2
// (1024 px, UASTC + Zstandard with mipmaps; see ktx2.mjs for the quality rule), plus
// ../../textures/textures.json (read by the page) and ../../textures/CREDITS.md.
//   Usage: cd tools/assets && npm install && npm run textures
//          npm run textures -- <set id> ...   (re-encode only these sets; the others are kept)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";
import { encodeKTX2, closeKTX2 } from "./ktx2.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, "../../textures");
const UA = { "User-Agent": "walkthrough-asset-fetch/1.0" };
const { sets } = JSON.parse(fs.readFileSync(path.join(HERE, "sets.json"), "utf8"));
const only = process.argv.slice(2);
for (const id of only) if (!sets.some((s) => s.id === id)) throw new Error(`no set "${id}" in sets.json`);
const MM_PER_FT = 304.8;
const SIZE = 1024;

async function get(url, as = "buffer") {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { headers: UA, redirect: "follow" });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return as === "json" ? r.json() : Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
    }
  }
}

// Each source returns { sizeFt, page, files: { color?, normal?, rough? } as Buffers (the 1K originals) }
const SOURCES = {
  async polyhaven(s) {
    const info = await get(`https://api.polyhaven.com/info/${s.asset}`, "json");
    const files = await get(`https://api.polyhaven.com/files/${s.asset}`, "json");
    const key = { color: "Diffuse", normal: "nor_gl", rough: "Rough" };
    const out = {};
    for (const m of s.maps) out[m] = await get(files[key[m]]["1k"].jpg.url);
    return { sizeFt: s.sizeFt || info.dimensions[0] / MM_PER_FT, page: `https://polyhaven.com/a/${s.asset}`, files: out };
  },
  async ambientcg(s) {
    const zip = new AdmZip(await get(`https://ambientcg.com/get?file=${s.asset}_1K-JPG.zip`));
    const pick = (suffix) => zip.getEntries().find((e) => e.entryName.endsWith(suffix));
    const key = { color: "_Color.jpg", normal: "_NormalGL.jpg", rough: "_Roughness.jpg" };
    const out = {};
    for (const m of s.maps) out[m] = pick(key[m]).getData();
    return { sizeFt: s.sizeFt, page: `https://ambientcg.com/view?id=${s.asset}`, files: out };
  },
};
// the previous pipeline's JPEG settings: the quality the KTX2 has to beat
const BASELINE = { color: { format: "jpeg", quality: 84 }, rough: { format: "jpeg", quality: 84 }, normal: { format: "jpeg", quality: 90 } };
const KIND = { color: "color", rough: "linear", normal: "normal" };

fs.mkdirSync(OUT, { recursive: true });
const manifest = { license: "CC0 1.0 (public domain)", format: "KTX2 (UASTC, Zstandard, mipmaps, rows bottom-up)", sets: {} };
if (only.length) Object.assign(manifest.sets, JSON.parse(fs.readFileSync(path.join(OUT, "textures.json"), "utf8")).sets); // keep the others
const credits = ["# Texture credits", "", "All textures are CC0 (public domain): free for any use, no attribution required. Listed for reference.", "", "| Set | Source | Asset | Used for |", "|---|---|---|---|"];
const t0 = Date.now();
await Promise.all(
  sets.filter((s) => !only.length || only.includes(s.id)).map(async (s) => {
    const { sizeFt, page, files } = await SOURCES[s.source](s);
    const dir = path.join(OUT, s.id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const maps = {},
      quality = {};
    await Promise.all(
      Object.entries(files).map(async ([m, buf]) => {
        // flipY: three.js cannot flip compressed textures, so rows are stored bottom-up instead
        const r = await encodeKTX2(buf, { size: [SIZE, SIZE], kind: KIND[m], flipY: true, baseline: BASELINE[m] });
        fs.writeFileSync(path.join(dir, `${m}.ktx2`), r.ktx);
        maps[m] = `${s.id}/${m}.ktx2`;
        quality[m] = { psnr: +r.psnr.toFixed(2), jpegPsnr: +r.base.toFixed(2), rdo: r.rdo, kb: Math.round(r.ktx.length / 1024) };
        console.log(`${(s.id + "/" + m).padEnd(24)} ${String(quality[m].kb).padStart(5)} KB  PSNR ${r.psnr.toFixed(2)} dB (JPEG was ${r.base.toFixed(2)}, target ${r.target.toFixed(2)}, rdo ${r.rdo})`);
      }),
    );
    manifest.sets[s.id] = { sizeFt: +sizeFt.toFixed(3), maps, source: s.source, asset: s.asset, page, quality };
  }),
);
await closeKTX2();
// keep the listing order of sets.json
manifest.sets = Object.fromEntries(sets.map((s) => [s.id, manifest.sets[s.id]]));
for (const s of sets) credits.push(`| ${s.id} | ${s.source === "polyhaven" ? "Poly Haven" : "ambientCG"} | [${s.asset}](${manifest.sets[s.id].page}) | ${s.use} |`);
fs.writeFileSync(path.join(OUT, "textures.json"), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(OUT, "CREDITS.md"), credits.join("\n") + "\n");
console.log(`wrote ${OUT} in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
