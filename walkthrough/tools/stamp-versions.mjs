// Stamps content hashes into a deployed copy of the walkthrough so every asset URL changes when,
// and only when, its file changes (index.html then requests e.g. models/lemon.glb?v=3f9c1a2b7d).
//   Usage: node tools/stamp-versions.mjs <deployed folder>     (no dependencies)
// The Pages workflow runs it on _site. Serve index.html with a short or no-cache lifetime and
// everything else as long-lived (e.g. Cache-Control: public, max-age=31536000, immutable).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] || ".");
const page = path.join(root, "index.html");
if (!fs.existsSync(page)) {
  console.error(`no index.html in ${root}`);
  process.exit(1);
}
const versions = {};
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (full !== page && !e.name.startsWith(".") && e.name !== "CNAME" && !e.name.endsWith(".md")) {
      const rel = path.relative(root, full).split(path.sep).join("/");
      versions[rel] = crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex").slice(0, 10);
    }
  }
})(root);
const html = fs.readFileSync(page, "utf8"),
  marker = "/*@asset-versions*/ {}";
if (!html.includes(marker)) {
  console.error("index.html has no unstamped /*@asset-versions*/ marker (already stamped?)");
  process.exit(1);
}
fs.writeFileSync(page, html.replace(marker, () => "/*@asset-versions*/ " + JSON.stringify(versions)));
console.log(`stamped ${Object.keys(versions).length} asset versions into ${path.relative(process.cwd(), page) || page}`);
