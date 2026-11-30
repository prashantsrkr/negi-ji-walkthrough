// Downloads the CC0 texture sets listed in sets.json into ../../textures/<id>/{color,normal,rough}.jpg,
// re-encoded as 1024x1024 JPEGs, and writes ../../textures/textures.json (read by the page) and
// ../../textures/CREDITS.md.   Usage: cd tools/textures && npm install && npm run fetch
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";
import sharp from "sharp";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, "../../textures");
const UA = { "User-Agent": "walkthrough-texture-fetch/1.0" };
const { sets } = JSON.parse(fs.readFileSync(path.join(HERE, "sets.json"), "utf8"));
const MM_PER_FT = 304.8;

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

// Each source returns { sizeFt, files: { color?, normal?, rough? } as Buffers }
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

fs.mkdirSync(OUT, { recursive: true });
const manifest = { license: "CC0 1.0 (public domain)", sets: {} };
const credits = ["# Texture credits", "", "All textures are CC0 (public domain): free for any use, no attribution required. Listed for reference.", "", "| Set | Source | Asset | Used for |", "|---|---|---|---|"];
for (const s of sets) {
  process.stdout.write(`${s.id.padEnd(18)} ${s.source}/${s.asset} ... `);
  const { sizeFt, page, files } = await SOURCES[s.source](s);
  const dir = path.join(OUT, s.id);
  fs.mkdirSync(dir, { recursive: true });
  const maps = {};
  let bytes = 0;
  for (const [m, buf] of Object.entries(files)) {
    const file = path.join(dir, `${m}.jpg`);
    // normal maps keep more quality: compression artefacts show up as bumps
    await sharp(buf).resize(1024, 1024, { fit: "fill" }).jpeg({ quality: m === "normal" ? 90 : 84, mozjpeg: true }).toFile(file);
    bytes += fs.statSync(file).size;
    maps[m] = `${s.id}/${m}.jpg`;
  }
  manifest.sets[s.id] = { sizeFt: +sizeFt.toFixed(3), maps, source: s.source, asset: s.asset, page };
  credits.push(`| ${s.id} | ${s.source === "polyhaven" ? "Poly Haven" : "ambientCG"} | [${s.asset}](${page}) | ${s.use} |`);
  console.log(`${(bytes / 1024).toFixed(0)} KB, ${sizeFt.toFixed(2)} ft`);
}
fs.writeFileSync(path.join(OUT, "textures.json"), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(OUT, "CREDITS.md"), credits.join("\n") + "\n");
console.log(`wrote ${OUT}/textures.json and CREDITS.md`);
