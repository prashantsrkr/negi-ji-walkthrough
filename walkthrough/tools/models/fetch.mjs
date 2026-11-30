// Downloads the CC0 models listed in models.json from Poly Haven (glTF, 1K textures) and writes
// ../../models/<id>.glb: welded + deduplicated, meshopt-compressed geometry, WebP textures capped at
// textureSize. Also writes ../../models/models.json (read by the page) and CREDITS.md.
//   Usage: cd tools/models && npm install && npm run fetch
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, weld, meshopt, textureCompress } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, "../../models");
const UA = { "User-Agent": "walkthrough-model-fetch/1.0" };
const { models } = JSON.parse(fs.readFileSync(path.join(HERE, "models.json"), "utf8"));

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
const manifest = { license: "CC0 1.0 (public domain)", units: "metres", models: {} };
const credits = ["# Model credits", "", "All models are CC0 (public domain) from Poly Haven: free for any use, no attribution required. Listed for reference.", "", "| Model | Used for |", "|---|---|"];
for (const m of models) {
  process.stdout.write(`${m.id.padEnd(28)} `);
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
  await doc.transform(
    dedup(),
    prune(),
    weld(),
    textureCompress({ encoder: sharp, targetFormat: "webp", resize: [m.textureSize, m.textureSize], quality: 85 }),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  const file = `${m.id}.glb`;
  await io.write(path.join(OUT, file), doc);
  const kb = fs.statSync(path.join(OUT, file)).size / 1024;
  manifest.models[m.id] = { file, dimensionsMm: info.dimensions, page: `https://polyhaven.com/a/${m.id}` };
  credits.push(`| [${info.name || m.id}](https://polyhaven.com/a/${m.id}) | ${m.use} |`);
  console.log(`${kb.toFixed(0)} KB`);
}
fs.rmSync(tmp, { recursive: true, force: true });
fs.writeFileSync(path.join(OUT, "models.json"), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(OUT, "CREDITS.md"), credits.join("\n") + "\n");
console.log(`wrote ${OUT}/models.json and CREDITS.md`);
