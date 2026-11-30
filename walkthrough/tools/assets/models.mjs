// Downloads the CC0 models listed in models.json from Poly Haven (glTF, 1K textures) and writes
// ../../models/<id>.glb: welded and deduplicated, meshopt-compressed geometry, KTX2 textures
// (UASTC + Zstandard with mipmaps, capped at textureSize; see ktx2.mjs for the quality rule).
// Also writes ../../models/models.json (read by the page) and CREDITS.md.
//   Usage: cd tools/assets && npm install && npm run models
//          npm run models -- <model id> ...   (re-encode only these models; the others are kept)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRTextureBasisu } from "@gltf-transform/extensions";
import { dedup, prune, weld, meshopt, getTextureColorSpace, listTextureSlots } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";
import { encodeKTX2, closeKTX2 } from "./ktx2.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, "../../models");
const UA = { "User-Agent": "walkthrough-asset-fetch/1.0" };
const { models } = JSON.parse(fs.readFileSync(path.join(HERE, "models.json"), "utf8"));
const only = process.argv.slice(2);
for (const id of only) if (!models.some((m) => m.id === id)) throw new Error(`no model "${id}" in models.json`);
const BASELINE = { format: "webp", quality: 85 }; // what the previous pipeline put in the GLBs

async function get(url, as) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return as === "json" ? r.json() : Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
    }
  }
}

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "models-"));
const manifest = { license: "CC0 1.0 (public domain)", units: "metres", textures: "KTX2 (UASTC, Zstandard, mipmaps)", models: {} };
const names = {};
if (only.length) {
  // keep the other models as they are (their names come back from the existing credits)
  Object.assign(manifest.models, JSON.parse(fs.readFileSync(path.join(OUT, "models.json"), "utf8")).models);
  for (const line of fs.readFileSync(path.join(OUT, "CREDITS.md"), "utf8").split("\n")) {
    const m = line.match(/^\| \[(.+?)\]\(https:\/\/polyhaven\.com\/a\/(.+?)\)/);
    if (m) names[m[2]] = m[1];
  }
}
const credits = ["# Model credits", "", "All models are CC0 (public domain) from Poly Haven: free for any use, no attribution required. Listed for reference.", "", "| Model | Used for |", "|---|---|"];
const t0 = Date.now();
await Promise.all(
  models.filter((m) => !only.length || only.includes(m.id)).map(async (m) => {
    const info = await get(`https://api.polyhaven.com/info/${m.id}`, "json");
    const files = (await get(`https://api.polyhaven.com/files/${m.id}`, "json")).gltf["1k"].gltf;
    const dir = path.join(tmp, m.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "model.gltf"), await get(files.url));
    for (const [rel, f] of Object.entries(files.include)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), await get(f.url));
    }
    const doc = await io.read(path.join(dir, "model.gltf"));
    await doc.transform(dedup(), prune(), weld());
    const basisu = doc.createExtension(KHRTextureBasisu).setRequired(true),
      quality = [];
    await Promise.all(
      doc.getRoot().listTextures().map(async (tex) => {
        const img = tex.getImage(),
          meta = await sharp(Buffer.from(img)).metadata(),
          k = Math.min(1, m.textureSize / Math.max(meta.width, meta.height)),
          size = [Math.max(4, Math.round((meta.width * k) / 4) * 4), Math.max(4, Math.round((meta.height * k) / 4) * 4)],
          kind = listTextureSlots(tex).some((s) => /normal/i.test(s)) ? "normal" : getTextureColorSpace(tex) === "srgb" ? "color" : "linear";
        const r = await encodeKTX2(img, { size, kind, flipY: false, baseline: BASELINE });
        tex.setImage(r.ktx).setMimeType("image/ktx2");
        if (tex.getURI()) tex.setURI(tex.getURI().replace(/\.[a-z]+$/i, ".ktx2"));
        quality.push({ kind, size: size.join("x"), psnr: +r.psnr.toFixed(2), webpPsnr: +r.base.toFixed(2), rdo: r.rdo });
      }),
    );
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
    const file = `${m.id}.glb`;
    await io.write(path.join(OUT, file), doc);
    const kb = fs.statSync(path.join(OUT, file)).size / 1024;
    manifest.models[m.id] = { file, dimensionsMm: info.dimensions, page: `https://polyhaven.com/a/${m.id}`, quality };
    names[m.id] = info.name || m.id;
    console.log(`${m.id.padEnd(28)} ${kb.toFixed(0).padStart(5)} KB  ` + quality.map((q) => `${q.kind} ${q.psnr}/${q.webpPsnr}`).join(", "));
  }),
);
await closeKTX2();
fs.rmSync(tmp, { recursive: true, force: true });
manifest.models = Object.fromEntries(models.map((m) => [m.id, manifest.models[m.id]]));
for (const m of models) credits.push(`| [${names[m.id] || m.id}](https://polyhaven.com/a/${m.id}) | ${m.use} |`);
fs.writeFileSync(path.join(OUT, "models.json"), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(OUT, "CREDITS.md"), credits.join("\n") + "\n");
console.log(`wrote ${OUT} in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
