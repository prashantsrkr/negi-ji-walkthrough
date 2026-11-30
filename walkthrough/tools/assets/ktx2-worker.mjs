// Encodes one image to KTX2 (UASTC, Zstandard, mipmaps) at the smallest size that still meets the
// quality target. Runs in a worker thread; see ktx2.mjs.
import { parentPort } from "node:worker_threads";
import sharp from "sharp";
import { encodeToKTX2, NodeBasisEncoder } from "ktx2-encoder";

// RDO trades size for accuracy; the search walks from the smallest file to lossless-ish UASTC
const RDO_STEPS = [3, 2, 1.25, 0.75, 0.4, 0];
const FLOOR = { color: 40, linear: 40, normal: 44 }; // dB; never accept less than this

const basis = await new NodeBasisEncoder().init(); // the Basis Universal module (encoder + transcoder)

function decodeLevel0(ktx) {
  const f = new basis.KTX2File(new Uint8Array(ktx));
  if (!f.isValid() || !f.startTranscoding()) throw new Error("invalid KTX2 output");
  const out = new Uint8Array(f.getImageTranscodedSizeInBytes(0, 0, 0, 13)); // 13 = RGBA32
  f.transcodeImage(out, 0, 0, 0, 13, 0, -1, -1);
  const levels = f.getLevels();
  f.close();
  f.delete();
  return { rgba: out, levels };
}
function psnr(a, b, channels) {
  let se = 0,
    n = 0;
  for (let i = 0; i < a.length; i += 4)
    for (const c of channels) {
      const e = a[i + c] - b[i + c];
      se += e * e;
      n++;
    }
  return se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / n));
}
const flipRows = (rgba, w, h) => {
  const out = new Uint8Array(rgba.length),
    row = w * 4;
  for (let y = 0; y < h; y++) out.set(rgba.subarray(y * row, (y + 1) * row), (h - 1 - y) * row);
  return out;
};

parentPort.on("message", async ({ id, buf, size, kind, flipY, baseline }) => {
  try {
    // the reference both formats are judged against: the original, resized as the page uses it
    let img = sharp(Buffer.from(buf));
    if (size) img = img.resize(size[0], size[1], { fit: "fill" });
    const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const ref = new Uint8Array(data),
      { width: w, height: h } = info;
    let alpha = false;
    for (let i = 3; i < ref.length; i += 4) if (ref[i] < 255) { alpha = true; break; }
    const ch = alpha ? [0, 1, 2, 3] : [0, 1, 2];
    // what the previous pipeline shipped (JPEG for texture sets, WebP inside the models)
    const raw = sharp(Buffer.from(ref), { raw: { width: w, height: h, channels: 4 } });
    const lossy = baseline.format === "jpeg" ? raw.jpeg({ quality: baseline.quality, mozjpeg: true }) : raw.webp({ quality: baseline.quality });
    const back = new Uint8Array((await sharp(await lossy.toBuffer()).ensureAlpha().raw().toBuffer()));
    const base = psnr(ref, back, ch),
      target = Math.max(base + 1, FLOOR[kind]);
    const imageDecoder = async () => ({ data: ref, width: w, height: h });
    let best = null;
    for (const rdo of RDO_STEPS) {
      const ktx = await encodeToKTX2(ref, {
        isUASTC: true,
        uastcLDRQualityLevel: 2,
        enableRDO: rdo > 0,
        rdoQualityLevel: rdo > 0 ? rdo : undefined,
        needSupercompression: true,
        generateMipmap: true,
        isYFlip: !!flipY,
        isNormalMap: kind === "normal",
        isPerceptual: kind === "color",
        isSetKTX2SRGBTransferFunc: kind === "color",
        imageDecoder,
      });
      const dec = decodeLevel0(ktx),
        got = psnr(flipY ? flipRows(ref, w, h) : ref, dec.rgba, ch);
      best = { ktx, rdo, psnr: got, levels: dec.levels };
      if (got >= target) break;
    }
    parentPort.postMessage({ id, ok: true, ktx: best.ktx, rdo: best.rdo, psnr: best.psnr, base, target, w, h, alpha, levels: best.levels }, [best.ktx.buffer]);
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String(e && e.stack || e) });
  }
});
