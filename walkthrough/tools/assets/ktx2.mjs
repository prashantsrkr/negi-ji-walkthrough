// KTX2 encoding pool shared by textures.mjs and models.mjs.
//   encodeKTX2(buffer, { size: [w, h], kind: "color" | "linear" | "normal", flipY, baseline })
// resolves to { ktx (Uint8Array), rdo, psnr, base, target, ... }. Quality rule: the KTX2 must be at
// least 1 dB closer to the original than the format shipped before (baseline), and never below a
// floor of 40 dB (44 dB for normal maps); among the settings that pass, the smallest file wins.
import os from "node:os";
import { Worker } from "node:worker_threads";

const workers = [],
  idle = [],
  queue = [],
  pending = new Map();
let nextId = 1;
function spawn() {
  const w = new Worker(new URL("./ktx2-worker.mjs", import.meta.url));
  w.on("message", (msg) => {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    idle.push(w);
    pump();
    if (msg.ok) p.resolve({ ...msg, ktx: new Uint8Array(msg.ktx) });
    else p.reject(new Error(msg.error));
  });
  w.on("error", (e) => {
    for (const p of pending.values()) p.reject(e);
    pending.clear();
  });
  workers.push(w);
  idle.push(w);
}
function pump() {
  while (idle.length && queue.length) {
    const w = idle.pop(),
      job = queue.shift();
    pending.set(job.msg.id, job);
    w.postMessage(job.msg);
  }
}
export function encodeKTX2(buf, opts) {
  if (!workers.length) for (let i = 0; i < Math.max(1, os.availableParallelism()); i++) spawn();
  return new Promise((resolve, reject) => {
    const copy = new Uint8Array(buf); // the worker gets its own copy
    queue.push({ msg: { id: nextId++, buf: copy, ...opts }, resolve, reject });
    pump();
  });
}
export async function closeKTX2() {
  await Promise.all(workers.map((w) => w.terminate()));
  workers.length = idle.length = 0;
}
