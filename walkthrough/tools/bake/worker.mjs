// Light-bake worker: traces rays against the house with a BVH.
// Receives the scene once, then jobs: { kind: "faces", from, to } or { kind: "probes", from, to }.
import { parentPort, workerData } from "node:worker_threads";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

const { tris, triMat, mats, faces, lights, atlas, volume, samples } = workerData;
const GROUND = 0.3; // radiance of the ground relative to the sky (rays that leave the house downwards)
const FAR_BOUNCE = 0.12; // rough allowance for light beyond the first bounce
const LAMP_RADIUS = 0.3; // ft; lamps are small spheres, which softens their shadows
const EPS = 0.02;

// ---- scene + BVH -------------------------------------------------------------------------------
const geo = new THREE.BufferGeometry();
geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tris), 3));
const bvh = new MeshBVH(geo);
const index = geo.index.array; // MeshBVH adds (and reorders) an index; vertices stay in place
const albedo = mats.map((m) => new THREE.Vector3(...m).dot(new THREE.Vector3(0.2126, 0.7152, 0.0722)));

const ray = new THREE.Ray();
function trace(o, d, far = Infinity) {
  ray.origin.copy(o);
  ray.direction.copy(d);
  return bvh.raycastFirst(ray, THREE.DoubleSide, 0, far);
}

// ---- sampling ----------------------------------------------------------------------------------
let seed = (workerData.seed * 2654435761) >>> 0 || 1;
const rnd = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
};
const _t = new THREE.Vector3(),
  _b = new THREE.Vector3();
function cosineDir(n, out) {
  // cosine-weighted direction around n
  const r1 = rnd(),
    r2 = rnd(),
    r = Math.sqrt(r1),
    phi = 2 * Math.PI * r2;
  const x = r * Math.cos(phi),
    y = r * Math.sin(phi),
    z = Math.sqrt(1 - r1);
  if (Math.abs(n.x) < 0.9) _t.set(1, 0, 0);
  else _t.set(0, 1, 0);
  _b.crossVectors(n, _t).normalize();
  _t.crossVectors(_b, n);
  return out.copy(_t).multiplyScalar(x).addScaledVector(_b, y).addScaledVector(n, z).normalize();
}

// three.js point-light falloff (physically based lights, decay 2, with the light's cut-off distance)
function falloff(dist, cutoff) {
  let f = 1 / Math.max(dist * dist, 0.01);
  if (cutoff > 0) {
    const q = Math.min(Math.max(1 - (dist / cutoff) ** 4, 0), 1);
    f *= q * q;
  }
  return f;
}

const L = lights.map((l) => ({ ...l, p: new THREE.Vector3(l.x, l.y, l.z) }));
const _lp = new THREE.Vector3(),
  _ld = new THREE.Vector3(),
  _o = new THREE.Vector3();
// irradiance at p (normal n) from lamp l, soft shadow with `count` samples; returns 0 when out of range
function lampIrradiance(l, p, n, count) {
  const d0 = l.p.distanceTo(p);
  if (d0 >= l.d) return 0;
  let acc = 0;
  for (let s = 0; s < count; s++) {
    _lp.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).normalize().multiplyScalar(LAMP_RADIUS * Math.cbrt(rnd()));
    _lp.add(l.p);
    _ld.subVectors(_lp, p);
    const dist = _ld.length();
    _ld.divideScalar(dist);
    const ndl = n.dot(_ld);
    if (ndl <= 0) continue;
    _o.copy(p).addScaledVector(n, EPS);
    if (trace(_o, _ld, dist - EPS * 2)) continue;
    acc += ndl * falloff(dist, l.d) * l.I;
  }
  return acc / count;
}

// one hemisphere sample with a single bounce: returns { sky, hit, lamps[] (bounce irradiance) }
const _d = new THREE.Vector3(),
  _d2 = new THREE.Vector3(),
  _q = new THREE.Vector3(),
  _qn = new THREE.Vector3(),
  _qo = new THREE.Vector3();
function gather(p, n, N, lampAcc) {
  let sky = 0,
    back = 0;
  _o.copy(p).addScaledVector(n, EPS);
  const origin = _o.clone();
  for (let s = 0; s < N; s++) {
    cosineDir(n, _d);
    const h = trace(origin, _d);
    if (!h) {
      sky += _d.y > 0 ? 1 : GROUND;
      continue;
    }
    _qn.copy(h.face.normal);
    if (_qn.dot(_d) > 0) {
      _qn.negate(); // hit the back of a face: we are inside something
      back++;
    }
    const tri = index[h.faceIndex * 3] / 3,
      a = albedo[triMat[tri]];
    _q.copy(h.point);
    // sky bounce: one ray from the hit point
    cosineDir(_qn, _d2);
    _qo.copy(_q).addScaledVector(_qn, EPS);
    const h2 = trace(_qo, _d2);
    sky += a * (h2 ? FAR_BOUNCE : _d2.y > 0 ? 1 : GROUND);
    // lamp bounce: direct lamp light arriving at the hit point
    for (let k = 0; k < L.length; k++) if (_q.distanceTo(L[k].p) < L[k].d) lampAcc[k] += a * lampIrradiance(L[k], _q, _qn, 1);
  }
  return { sky: sky / N, back: back / N };
}

// ---- jobs --------------------------------------------------------------------------------------
const AXES = [
  [2, 1],
  [0, 2],
  [0, 1],
];
const P = new THREE.Vector3(),
  Nn = new THREE.Vector3();
function bakeFace(fi) {
  const o = fi * 11;
  const [x0, y0, iw, ih, k, sign, c, minU, minV, su, sv] = faces.subarray(o, o + 11);
  const [a, b] = AXES[k];
  const out = new Float32Array(iw * ih * 17); // 16 channels + "inside" flag
  Nn.set(0, 0, 0).setComponent(k, sign);
  for (let j = 0; j < ih; j++)
    for (let i = 0; i < iw; i++) {
      P.setComponent(k, c);
      P.setComponent(a, minU + ((i + 0.5) / iw) * su);
      P.setComponent(b, minV + ((j + 0.5) / ih) * sv);
      const lampAcc = new Float64Array(L.length);
      const g = gather(P, Nn, samples.texel, lampAcc);
      const t = (j * iw + i) * 17;
      out[t] = g.sky;
      for (let q = 0; q < L.length; q++) out[t + 1 + q] = lampIrradiance(L[q], P, Nn, samples.lamp) + lampAcc[q] / samples.texel;
      out[t + 16] = g.back > 0.35 ? 1 : 0;
    }
  return out;
}

const UP = new THREE.Vector3(0, 1, 0),
  DOWN = new THREE.Vector3(0, -1, 0);
function bakeProbe(pi) {
  const [nx, ny] = volume.n;
  const x = pi % nx,
    y = Math.floor(pi / nx) % ny,
    z = Math.floor(pi / (nx * ny));
  P.set(volume.min[0] + x * volume.step, volume.min[1] + y * volume.step, volume.min[2] + z * volume.step);
  const accU = new Float64Array(L.length),
    accD = new Float64Array(L.length);
  const up = gather(P, UP, samples.probe, accU),
    dn = gather(P, DOWN, samples.probe, accD);
  let lu = 0,
    ld = 0;
  for (let k = 0; k < L.length; k++) {
    // direct lamp light on an up- and a down-facing surface, plus a share for vertical faces
    const e = lampOmni(L[k], P);
    lu += e.up + accU[k] / samples.probe;
    ld += e.down + accD[k] / samples.probe;
  }
  const inside = (up.back + dn.back) / 2 > 0.4 ? 1 : 0;
  return [up.sky, dn.sky, lu, ld, inside];
}
function lampOmni(l, p) {
  const d0 = l.p.distanceTo(p);
  if (d0 >= l.d) return { up: 0, down: 0 };
  let up = 0,
    down = 0;
  const n = samples.lamp;
  for (let s = 0; s < n; s++) {
    _lp.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).normalize().multiplyScalar(LAMP_RADIUS * Math.cbrt(rnd()));
    _lp.add(l.p);
    _ld.subVectors(_lp, p);
    const dist = _ld.length();
    _ld.divideScalar(dist);
    if (trace(p, _ld, dist - EPS)) continue;
    const e = falloff(dist, l.d) * l.I;
    up += e * (0.75 * Math.max(_ld.y, 0) + 0.25);
    down += e * (0.75 * Math.max(-_ld.y, 0) + 0.25);
  }
  return { up: up / n, down: down / n };
}

parentPort.on("message", (job) => {
  if (job.kind === "faces") {
    const res = [];
    for (let f = job.from; f < job.to; f++) res.push(bakeFace(f));
    parentPort.postMessage({ kind: "faces", from: job.from, res });
  } else {
    const res = new Float32Array((job.to - job.from) * 5);
    for (let p = job.from; p < job.to; p++) res.set(bakeProbe(p), (p - job.from) * 5);
    parentPort.postMessage({ kind: "probes", from: job.from, res }, [res.buffer]);
  }
});
parentPort.postMessage({ kind: "ready" });
