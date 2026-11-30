// Smoke test for a built site folder (the Pages workflow runs it on _site before deploying).
// Serves the folder, opens it in headless Chromium with software WebGL, waits for the lighting,
// textures and models to finish loading, and fails on: a page or console error, a missing or
// failed file, a stale light bake, an asset that did not load, or (on a stamped site) an asset
// requested without its version. A phone pass checks that the light version loads cleanly too.
//   Usage: cd tools/smoke && npm ci && npx playwright install --with-deps chromium
//          node smoke.mjs <site folder>
//   Env:   SMOKE_TIMEOUT (seconds, default 420), SMOKE_THREE_DIR (serve three.js from a local copy)
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const root = path.resolve(process.argv[2] || "../..");
const TIMEOUT = 1000 * Number(process.env.SMOKE_TIMEOUT || 420);
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const stamped = !html.includes("/*@asset-versions*/ {}");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".md": "text/markdown" };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname),
    f = path.join(root, p.endsWith("/") ? p + "index.html" : p);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream", "Content-Length": fs.statSync(f).size });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const problems = [];

async function visit(name, ctxOpts, expect) {
  const ctx = await browser.newContext(ctxOpts),
    page = await ctx.newPage(),
    assets = [];
  const fail = (msg) => problems.push(`[${name}] ${msg}`);
  if (process.env.SMOKE_THREE_DIR)
    await page.route("https://cdn.jsdelivr.net/npm/three@0.160.0/**", (r) =>
      r.fulfill({ path: path.join(process.env.SMOKE_THREE_DIR, r.request().url().split("three@0.160.0/")[1]) }),
    );
  page.on("pageerror", (e) => fail(`page error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") fail(`console error: ${m.text()}`);
    if (m.type() === "warning" && /re-run tools\/bake/.test(m.text())) fail(`stale bake: ${m.text()}`);
  });
  page.on("requestfailed", (r) => fail(`request failed: ${r.url()} (${r.failure()?.errorText})`));
  page.on("response", (r) => {
    if (r.status() >= 400) fail(`HTTP ${r.status()}: ${r.url()}`);
    const u = new URL(r.url());
    if (u.origin === origin && /^\/(lightmaps|textures|models)\//.test(u.pathname)) assets.push(u.pathname + u.search);
  });
  const t0 = Date.now();
  // the scene is built synchronously while the page loads, which is slow under software rendering, so
  // only wait for the navigation here; walkthroughStatus below has the real (longer) timeout
  await page.goto(origin + "/index.html", { waitUntil: "commit", timeout: 120000 });
  await page.waitForFunction(() => typeof window.walkthroughStatus === "function", null, { timeout: 120000 });
  let st;
  for (;;) {
    st = await page.evaluate(() => window.walkthroughStatus());
    if (st.done || Date.now() - t0 > TIMEOUT) break;
    await page.waitForTimeout(3000);
  }
  console.log(`[${name}] ${((Date.now() - t0) / 1000).toFixed(0)} s, ${assets.length} asset requests, status ${JSON.stringify(st)}`);
  if (!st.done) fail(`still loading after ${TIMEOUT / 1000} s: ${JSON.stringify(st)}`);
  if (st.failed) fail(`${st.failed} item(s) failed to load`);
  if (!st.bake) fail("baked lighting is not applied");
  for (const k of ["textures", "models"]) {
    if (expect[k] && (st[k] === "off" || st[k].split("/")[0] !== st[k].split("/")[1])) fail(`${k}: ${st[k]}`);
    if (!expect[k] && st[k] !== "off") fail(`${k} should not load here: ${st[k]}`);
  }
  if (stamped) {
    const plain = assets.filter((a) => !/\?v=[0-9a-f]{10}$/.test(a));
    if (plain.length) fail(`requested without a version: ${plain.slice(0, 5).join(", ")}`);
  }
  // diagnostic only: software rendering can be slow to hand over a frame, so this never fails the test
  await page.screenshot({ path: `smoke-${name}.png`, timeout: 90000 }).catch((e) => console.log(`[${name}] no screenshot: ${e.message.split("\n")[0]}`));
  await ctx.close();
}

try {
  await visit("desktop", { viewport: { width: 1280, height: 720 } }, { textures: true, models: true });
  await visit("phone", { ...devices["iPhone 13"] }, { textures: false, models: false });
} catch (e) {
  problems.push(`smoke test crashed: ${e.stack || e}`);
}
await browser.close();
server.close();
if (problems.length) {
  console.error(`SMOKE TEST FAILED (${problems.length}):\n  ` + problems.join("\n  "));
  process.exit(1);
}
console.log(`smoke test passed (${stamped ? "stamped" : "unstamped"} site)`);
