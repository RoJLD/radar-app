// @ts-nocheck -- the math of a body, over the app's own three.js
// A person: one human body that takes any age, build and face (`traits`, characters-core.js), dressed from the same look as
// the drawn character and moved by its bones (characters.js): its poses, its gestures, its stick and its wheelchair.
// createPersons answers what createCharacters does, so a scene takes one for the other.
//
// The shapes are NOT in the kit: they weigh 2 MB, and come from Anny (Naver) under the Apache licence 2.0. The app serves them and
// `data()` answers { info, bytes }: what is in them, and their ArrayBuffer. Until they are read, or when they cannot be, the drawn
// character is there. Metres; x = the body's left, y = up, z = where it looks.
import { createCharacters } from "./characters.js";
import { bodyOf } from "./characters-core.js";

const TYPES = { int16: Int16Array, uint16: Uint16Array, int8: Int8Array, uint8: Uint8Array }, TALL = 1.76;
/** What `data()` must answer, for a test or a tool to say. */
export const DATA = "person/v1";
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), mix = (a, b, k) => a + (b - a) * k;
const soft = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };
const third = (x) => (x < 1 ? [1 - x, x, 0] : [0, 2 - x, x - 1]);
/** The kit's 16 bones, and which bones of the shapes each one moves. */
const BONES = ["pelvis", "spine", "chest", "head", "thigh_L", "shin_L", "foot_L", "upper_arm_L", "forearm_L", "hand_L", "thigh_R", "shin_R", "foot_R", "upper_arm_R", "forearm_R", "hand_R"];
const TO = { bassin: 0, ventre: 1, torse: 2, tete: 3, cuisse: 4, jambe: 5, pied: 6, orteils: 6, epaule: 2, bras: 7, avant: 8, main: 9, doigts: 9, bouts: 9 };

/** The shapes, read once for all the persons of a page: { bytes, info } made ready. */
function model(T, { info: I, bytes }) {
  if (I.format !== DATA) throw new Error(`the body's shapes are ${I.format}, ${DATA} is expected`);
  const F = Object.fromEntries(Object.entries(I.meta).map(([k, m]) => [k, new TYPES[m.t](bytes, m.o, m.n)])), N = I.sommets, K = I.points * 3, names = I.os.map((o) => o[0]), up = I.os.map((o) => (o[1] === null ? -1 : names.indexOf(o[1]))), bone = (n) => names.indexOf(n);

  // ---- The shape: sex, age, muscle and fat are weights of a grid, a detail of the face is moved points
  function raw(b, tall) {
    const w = new Float32Array(I.rang), X = new Float32Array(K), q = I.meta.moy.q;
    let i = 0;
    for (const s of [1 - b.genre, b.genre]) for (const a of third(b.age * 2)) for (const m of third(b.muscle * 2)) for (const g of third(b.gras * 2)) for (const h of [1 - tall, tall]) { const k = s * a * m * g * h, at = I.scores[i++]; if (k) for (let r = 0; r < I.rang; r++) w[r] += k * at[r]; }
    for (let k = 0; k < K; k++) X[k] = F.moy[k] * q;
    for (let r = 0; r < I.rang; r++) { const s = w[r] * I.ech[r], fine = r < I.fin, from = fine ? F.h : F.l, o = (fine ? r : r - I.fin) * K; if (Math.abs(s) > 1e-9) for (let k = 0; k < K; k++) X[k] += s * from[o + k]; }
    return X;
  }
  const span = (X) => { let a = 9, b = -9; for (let i = 2; i < N * 3; i += 3) { a = Math.min(a, X[i]); b = Math.max(b, X[i]); } return [a, b]; };
  function shape(b) {
    const X = raw(b, 0), Z = raw(b, 1), e = span(X), f = span(Z), k = clamp((b.taille - (e[1] - e[0])) / (f[1] - f[0] - e[1] + e[0]));
    for (let i = 0; i < K; i++) X[i] += (Z[i] - X[i]) * k;
    for (const [name, v] of Object.entries(b.visage)) {
      const s = name + (v > 0 ? "+" : "-"), at = F[`${s}i`], d = F[`${s}d`], a = Math.abs(v) * I.det[s];
      if (v && at) for (let j = 0; j < at.length; j++) for (let c = 0; c < 3; c++) X[at[j] * 3 + c] += a * d[j * 3 + c];
    }
    const P = new Float32Array(K);
    for (let i = 0; i < I.points; i++) { P[i * 3] = X[i * 3]; P[i * 3 + 1] = X[i * 3 + 2]; P[i * 3 + 2] = -X[i * 3 + 1]; }
    return P;
  }

  const palm = { G: new T.Vector3(0, -1, 0), D: new T.Vector3(0, -1, 0) };
  // ---- To the kit's pose at rest: the arms down along the body, palms to the thighs
  const q = (x, y, z, a) => new T.Quaternion().setFromAxisAngle(new T.Vector3(x, y, z), a);
  const joints = (P) => names.map((_, i) => new T.Vector3().fromArray(P, (N + i) * 3));
  function rest(P) {
    const J = joints(P), R = names.map(() => new T.Quaternion()), at = J.map((j) => j.clone());
    const to = (a, b, x, y, z, twist = 0) => { const d = new T.Vector3(x, y, z).normalize(); return new T.Quaternion().setFromUnitVectors(J[b].clone().sub(J[a]).normalize(), d).premultiply(new T.Quaternion().setFromAxisAngle(d, twist)); };
    for (const [c, s] of [["G", 1], ["D", -1]]) {
      const b = (n) => bone(n + c), flat = palm[c];
      // The palm looks at the thigh: the hand turns as far as it takes, the forearm most of it, the arm a little.
      const bare = flat.clone().applyQuaternion(to(b("main"), b("doigts"), 0.015 * s, -0.1, 0.013)), axis = new T.Vector3(0.015 * s, -0.1, 0.013).normalize(), goal = new T.Vector3(-s, 0, 0).addScaledVector(axis, s * axis.x).normalize(); bare.addScaledVector(axis, -bare.dot(axis)).normalize();
      const round = Math.atan2(new T.Vector3().crossVectors(bare, goal).dot(axis), bare.dot(goal));
      R[b("bras")] = to(b("bras"), b("avant"), 0.095 * s, -0.28, 0, 0.35 * round); R[b("avant")] = to(b("avant"), b("main"), 0.055 * s, -0.23, 0.005, 0.8 * round);
      R[b("main")] = to(b("main"), b("doigts"), 0.015 * s, -0.1, 0.013, round); R[b("doigts")] = q(0, 0, 1, -0.22 * s).multiply(R[b("main")]); R[b("bouts")] = q(0, 0, 1, -0.32 * s).multiply(R[b("doigts")]);
      R[b("cuisse")] = to(b("cuisse"), b("jambe"), 0.01 * s, -0.41, 0.004); R[b("jambe")] = to(b("jambe"), b("pied"), 0.002 * s, -0.39, -0.012);
    }
    names.forEach((_, i) => { if (up[i] >= 0) at[i].copy(J[i]).sub(J[up[i]]).applyQuaternion(R[up[i]]).add(at[up[i]]); });
    const M = R.map((r, i) => new T.Matrix4().compose(at[i], r, new T.Vector3(1, 1, 1)).multiply(new T.Matrix4().makeTranslation(-J[i].x, -J[i].y, -J[i].z)).elements), Q = new Float32Array(N * 3);
    let low = 9, high = -9;
    for (let i = 0; i < N; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      let a = 0, b = 0, c = 0;
      for (let j = 0; j < 4; j++) { const w = F.sw[i * 4 + j] / 255; if (!w) continue; const m = M[F.si[i * 4 + j]]; a += w * (m[0] * x + m[4] * y + m[8] * z + m[12]); b += w * (m[1] * x + m[5] * y + m[9] * z + m[13]); c += w * (m[2] * x + m[6] * y + m[10] * z + m[14]); }
      Q[i * 3] = a; Q[i * 3 + 1] = b; Q[i * 3 + 2] = c; low = Math.min(low, b); high = Math.max(high, b);
    }
    // In the kit's space a person is 1.76 m tall, feet on the floor, hips on the axis.
    const k = TALL / (high - low), z0 = (at[bone("cuisseG")].z + at[bone("cuisseD")].z) / 2;
    for (let i = 0; i < N; i++) { Q[i * 3] *= k; Q[i * 3 + 1] = (Q[i * 3 + 1] - low) * k; Q[i * 3 + 2] = (Q[i * 3 + 2] - z0) * k; }
    for (const p of at) p.set(p.x * k, (p.y - low) * k, (p.z - z0) * k);
    return { Q, at };
  }
  /** Where the kit's 16 bones are in this body. */
  function bones(at) {
    const g = (n) => at[bone(n)], hip = g("cuisseG").clone().add(g("cuisseD")).multiplyScalar(0.5), top = g("brasG").clone().add(g("brasD")).multiplyScalar(0.5), on = (k) => hip.clone().lerp(top, k);
    const side = (c) => ["cuisse", "jambe", "pied", "bras", "avant", "main"].map((n) => g(n + c).clone());
    return [on(0.02), on(0.333), on(0.725), g("cou").clone().lerp(g("tete"), 0.4), ...side("G"), ...side("D")];
  }

  // ---- What does not change with the shape, on a middle body: which bone, which garment, which neighbours
  const ref = shape({ genre: 0.5, age: 0.5, muscle: 0.5, gras: 0.5, taille: 1.75, visage: {} }), low = (() => { let a = 9; for (let i = 1; i < N * 3; i += 3) a = Math.min(a, ref[i]); return a; })();
  for (let i = 1; i < K; i += 3) ref[i] -= low;
  const J = Object.fromEntries(joints(ref).map((p, i) => [names[i], p])), v = new T.Vector3(), t = new T.Vector3(), si = new Uint16Array(N * 4), sw = new Float32Array(N * 4), kind = new Array(N);
  for (let i = 0; i < N; i++) {
    const sum = new Map(), add = (b, w) => sum.set(b, (sum.get(b) ?? 0) + w);
    kind[i] = names[F.si[i * 4]];
    for (let j = 0; j < 4; j++) {
      const n = names[F.si[i * 4 + j]], w = F.sw[i * 4 + j] / 255;
      if (n === "cou") { add(2, w * 0.45); add(3, w * 0.55); continue; }
      const side = /[GD]$/.test(n), b = TO[side ? n.slice(0, -1) : n]; add(b + (n.endsWith("D") && b > 3 ? 6 : 0), w);
    }
    const best = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 4), all = best.reduce((s, x) => s + x[1], 0);
    best.forEach(([b, w], j) => { si[i * 4 + j] = b; sw[i * 4 + j] = w / all; });
  }
  // Which way the palms look on the middle body: across the fingers and the thumb.
  for (const c of ["G", "D"]) {
    const m = J[`main${c}`], d = J[`doigts${c}`].clone().sub(m).normalize(), thumb = new T.Vector3(); let far = 0;
    for (let i = 0; i < N; i++) if (kind[i] === `main${c}`) { v.fromArray(ref, i * 3).sub(m); v.addScaledVector(d, -v.dot(d)); if (v.length() > far) { far = v.length(); thumb.copy(v); } }
    palm[c].crossVectors(d, thumb.normalize()).multiplyScalar(c === "G" ? 1 : -1);
  }
  const isArm = (n) => /^(bras|avant|main|doigts|bouts)/.test(n);
  const eyes = [2, 3].map((c) => { const b = new T.Box3(); for (let i = 0; i < N; i++) if (F.comp[i] === c) b.expandByPoint(v.fromArray(ref, i * 3)); return { c: b.getCenter(new T.Vector3()), r: (b.max.x - b.min.x) / 2 }; }).sort((a, b) => b.c.x - a.c.x);
  const EY = eyes[0].c.y, EZ = eyes[0].c.z, waist = J.bassin.y, ankle = J.piedG.y, knee = J.jambeG.y;
  const lips = new T.Box3(); for (let i = 0; i < N; i++) if (F.m_levres[i] > 128 && !F.comp[i]) lips.expandByPoint(v.fromArray(ref, i * 3));
  const zone = Object.fromEntries(["top", "legs", "shoes", "hair", "beard", "moustache"].map((n) => [n, new Float32Array(N).fill(-1)]));
  const HAIRLINE = [[0, 0.062], [28, 0.06], [48, 0.046], [66, 0.02], [80, -0.012], [92, 0.012], [118, 0.008], [132, -0.05], [180, -0.085]], BEARD = [[0, -0.012], [0.02, -0.01], [0.032, 0.004], [0.045, 0.018], [0.058, 0.04], [0.075, 0.062], [0.2, 0.062]];
  const along = (list, x) => { let i = 1; while (i < list.length - 1 && list[i][0] < x) i++; return mix(list[i - 1][1], list[i][1], soft(list[i - 1][0], list[i][0], x)); };
  for (let i = 0; i < N; i++) {
    if (F.comp[i]) continue; // the eyes
    v.fromArray(ref, i * 3); const n = kind[i], c = n.at(-1), arm = isArm(n), head = n === "tete";
    let sleeve = 1;
    if (arm) { const a = J[`bras${c}`], e = J[`avant${c}`], m = J[`main${c}`], l = a.distanceTo(e); const s = n.startsWith("bras") ? t.copy(e).sub(a).normalize().dot(v.clone().sub(a)) : l + t.copy(m).sub(e).normalize().dot(v.clone().sub(e)); sleeve = l + e.distanceTo(m) * 0.96 - s; }
    const collar = Math.hypot(v.x / 1.25, (v.y - J.cou.y - 0.012) / 1.05, (v.z - J.cou.z - 0.03) / 1.15) - 0.078;
    if (!head && !(n === "cou" && v.y > J.cou.y + 0.05)) zone.top[i] = Math.min(collar, v.y - waist + 0.012, sleeve);
    if (!arm && !head) { zone.legs[i] = Math.min(waist + 0.075 - v.y, v.y - ankle + 0.012); if (v.y < knee) zone.shoes[i] = ankle + 0.012 - v.y; }
    if (head || n === "cou") {
      const from = Math.abs((Math.atan2(v.x, v.z - (J.tete.z + EZ) / 2 + 0.02) * 180) / Math.PI);
      zone.hair[i] = Math.min(v.y - EY - along(HAIRLINE, from), 0.2);
      const x = Math.abs(v.x), front = v.z - EZ + 0.085;
      zone.beard[i] = Math.min(lips.min.y + along(BEARD, x) - v.y, v.y - lips.min.y + 0.075 + 0.25 * (v.z - EZ), front);
      zone.moustache[i] = v.z > EZ - 0.02 ? 0.008 * clamp(1.15 - (x / 0.036) ** 2) - 0.0008 - Math.abs(v.y - lips.max.y - 0.0065 + 0.012 * (x / 0.03) ** 2) : -1;
    }
  }
  const near = Array.from({ length: N }, () => new Set()), f = F.f;
  for (let i = 0; i < f.length; i += 3) for (let a = 0; a < 3; a++) near[f[i + a]].add(f[i + ((a + 1) % 3)]).add(f[i + ((a + 2) % 3)]);
  const next = near.map((s) => Uint16Array.from(s));
  const normals = (A) => {
    const n = new Float32Array(N * 3);
    for (let i = 0; i < f.length; i += 3) { const a = f[i] * 3, b = f[i + 1] * 3, c = f[i + 2] * 3, ux = A[b] - A[a], uy = A[b + 1] - A[a + 1], uz = A[b + 2] - A[a + 2], vx = A[c] - A[a], vy = A[c + 1] - A[a + 1], vz = A[c + 2] - A[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const p of [a, b, c]) { n[p] += x; n[p + 1] += y; n[p + 2] += z; } }
    for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
    return n;
  };
  // The cloth of a top: an average a few centimetres around, weighed by the area, so that it falls instead of clinging.
  const area = new Float32Array(N), facing = normals(ref), H = 0.055, box = new Map(), cell = (i) => [0, 1, 2].map((k) => Math.floor(ref[i * 3 + k] / H)), limb = (i) => (/^(bras|avant|main)/.test(kind[i]) ? kind[i].at(-1) : ""), topPoints = [];
  for (let i = 0; i < f.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => new T.Vector3().fromArray(ref, f[i + k] * 3)), s = b.sub(a).cross(c.sub(a)).length() / 6; for (let k = 0; k < 3; k++) area[f[i + k]] += s; }
  for (let i = 0; i < N; i++) if (zone.top[i] > -0.05) { topPoints.push(i); const k = cell(i).join(); if (box.has(k)) box.get(k).push(i); else box.set(k, [i]); }
  const cloth = topPoints.map((i) => {
    const [x, y, z] = cell(i), at = [], w = []; let all = 0;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) for (const j of box.get([x + a, y + b, z + c].join()) ?? []) {
      const d = (ref[i * 3] - ref[j * 3]) ** 2 + (ref[i * 3 + 1] - ref[j * 3 + 1]) ** 2 + (ref[i * 3 + 2] - ref[j * 3 + 2]) ** 2;
      if (d > H * H || (limb(i) !== limb(j) && d > 0.0009) || facing[i * 3] * facing[j * 3] + facing[i * 3 + 1] * facing[j * 3 + 1] + facing[i * 3 + 2] * facing[j * 3 + 2] < 0) continue;
      const g = area[j] * Math.exp(-d / 0.0011); at.push(j); w.push(g); all += g;
    }
    return [i, Uint16Array.from(at), Float32Array.from(w, (g) => g / all)];
  });
  const faces = (keep) => { const o = []; for (let i = 0; i < f.length; i += 3) if (keep(f[i], f[i + 1], f[i + 2])) o.push(f[i], f[i + 1], f[i + 2]); return new T.BufferAttribute(new Uint16Array(o), 1); }, any = (d) => faces((a, b, c) => Math.max(d[a], d[b], d[c]) > 0);
  const index = { skin: faces((a) => !F.comp[a]), eyes: faces((a) => F.comp[a] > 0), beard: faces((a, b, c) => Math.max(zone.beard[a], zone.beard[b], zone.beard[c], zone.moustache[a], zone.moustache[b], zone.moustache[c]) > 0), ...Object.fromEntries(["top", "legs", "hair"].map((n) => [n, any(zone[n])])) };
  const shared = { skinIndex: new T.BufferAttribute(si, 4), skinWeight: new T.BufferAttribute(sw, 4), aRef: new T.BufferAttribute(ref.slice(0, N * 3), 3), aRed: new T.BufferAttribute(F.m_levres, 1, true) };
  return { N, F, kind, isArm, ref, zone, next, cloth, normals, index, shared, eyes, lips, waist, knee, ankle, EY, EZ, make: (b) => { const { Q, at } = rest(shape(b)); return { P: Q, bones: bones(at), neck: at[bone("cou")] }; } };
}

/** The skin smoothed over `rounds`, then let out along its normals by `out(point, zone)`. */
function shell(M, P, n, d, rounds, out) {
  const at = []; for (let i = 0; i < M.N; i++) if (d[i] > -0.05) at.push(i);
  let A = P.slice();
  for (let r = 0; r < rounds; r++) { const B = A.slice(); for (const i of at) { const S = M.next[i], c = S.length || 1; for (let k = 0; k < 3; k++) { let s = 0; for (const j of S) s += A[j * 3 + k]; B[i * 3 + k] = mix(A[i * 3 + k], s / c, 0.6); } } A = B; }
  for (const i of at) { const a = i * 3, e = out(i, d[i]) + Math.max(0, (P[a] - A[a]) * n[a] + (P[a + 1] - A[a + 1]) * n[a + 1] + (P[a + 2] - A[a + 2]) * n[a + 2]); for (let k = 0; k < 3; k++) A[a + k] += n[a + k] * e; }
  return A;
}
function fallen(M, P, d, rounds) {
  let A = P.slice();
  for (let r = 0; r < rounds; r++) { const B = A.slice(); for (const [i, at, w] of M.cloth) for (let k = 0; k < 3; k++) { let s = 0; for (let j = 0; j < at.length; j++) s += A[at[j] * 3 + k] * w[j]; B[i * 3 + k] = s; } A = B; }
  const n = M.normals(A);
  for (const [i] of M.cloth) { const a = i * 3, inside = Math.max(0, (P[a] - A[a]) * n[a] + (P[a + 1] - A[a + 1]) * n[a + 1] + (P[a + 2] - A[a + 2]) * n[a + 2]), e = 0.011 + 0.008 * soft(0.12, 0, d[i]) + inside * (/^(torse|ventre|bassin)/.test(M.kind[i]) ? 1 - soft(0, 0.05, d[i]) : 0.8); for (let k = 0; k < 3; k++) A[a + k] += n[a + k] * e; }
  // The collar lies on the neck and the shoulders: held away from them, one would see under it.
  const skin = M.normals(P);
  for (const [i] of M.cloth) { const a = i * 3, on = M.ref[a + 1] > M.waist + 0.2 && !M.isArm(M.kind[i]) ? 1 - soft(0.004, 0.05, d[i]) : 0; if (on > 0) for (let k = 0; k < 3; k++) A[a + k] = mix(A[a + k], P[a + k] + skin[a + k] * 0.005, on); }
  return A;
}

/** What is not cut from the skin: a skirt, long hair, glasses, a hat. Points, colours, bones and triangles, in one mesh. */
function trimmings(T) {
  const p = [], c = [], b = [], w = [], idx = [], ink = new T.Color();
  /** A net of `A` by `B` cells: `at(a, b)` a point [x, y, z], `held(point)` its [bone, weight] pairs, `tone(a, b)` its light. */
  const net = (A, B, colour, at, { held = () => [[3, 1]], tone = () => 1 } = {}) => {
    const o = p.length / 3, from = idx.length; ink.set(colour);
    for (let y = 0; y <= B; y++) for (let x = 0; x <= A; x++) {
      const q = at(x / A, y / B), k = tone(x / A, y / B), h = held(q).filter((e) => e[1] > 0).slice(0, 4); p.push(...q); c.push(ink.r * k, ink.g * k, ink.b * k);
      for (let i = 0; i < 4; i++) { b.push(h[i]?.[0] ?? 0); w.push(h[i]?.[1] ?? 0); }
      if (x < A && y < B) { const i = o + y * (A + 1) + x, j = i + A + 1; idx.push(i, j, i + 1, i + 1, j, j + 1); }
    }
    // Its triangles look outwards, whichever way it was walked.
    const mid = new T.Vector3(), at3 = (i) => new T.Vector3().fromArray(p, i * 3); let out = 0; for (let i = o; i < p.length / 3; i++) mid.add(at3(i)); mid.divideScalar(p.length / 3 - o);
    for (let i = from; i < idx.length; i += 3) { const a = at3(idx[i]), n = at3(idx[i + 1]).sub(a).cross(at3(idx[i + 2]).sub(a)); out += n.dot(a.sub(mid)); }
    if (out < 0) for (let i = from; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  };
  const tube = (points, r, colour) => net(6, points.length - 1, colour, (a, y) => { const i = Math.round(y * (points.length - 1)), at = points[i], d = new T.Vector3().subVectors(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)]).normalize(), u = new T.Vector3(0.3, 1, 0.2).cross(d).normalize(), s = d.clone().cross(u); return at.clone().addScaledVector(u, Math.cos(a * 6.2832) * r).addScaledVector(s, Math.sin(a * 6.2832) * r).toArray(); });
  return { net, tube, geometry() {
    if (!idx.length) return null;
    const g = new T.BufferGeometry(); g.setIndex(idx); g.setAttribute("position", new T.Float32BufferAttribute(p, 3)); g.setAttribute("color", new T.Float32BufferAttribute(c, 3)); g.setAttribute("skinIndex", new T.Uint16BufferAttribute(b, 4)); g.setAttribute("skinWeight", new T.Float32BufferAttribute(w, 4)); g.computeVertexNormals(); return g;
  } };
}

const noise = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const curls = (x, y, z) => 0.5 + 0.5 * Math.sin(x * 210 + Math.sin(y * 170) * 1.6) * Math.sin(y * 190 + Math.sin(z * 160) * 1.7) * Math.cos(z * 200 + x * 90);
const HAIR_OUT = { court: 0.017, boucles: 0.038, long: 0.016, carre: 0.016, chignon: 0.011 };

const READ = new WeakMap(); // the shapes are read once for each `data`
/**
 * @param {any} THREE
 * @param {{ data: () => Promise<{ info: any, bytes: ArrayBuffer }>, real?: () => boolean, ready?: () => void, lost?: (e: unknown) => void }} options
 *   `real()` says at each image whether the person is wanted rather than the drawn character; `ready()` hears that the shapes have come, `lost()` that they could not be read
 */
export function createPersons(THREE, { data, real = () => true, ready = () => {}, lost = () => {} }) {
  const drawn = createCharacters(THREE), all = new Set();
  let M = null, asked = false, dead = false;
  function ask() {
    if (asked) return; asked = true;
    if (!READ.has(data)) { const p = data().then((d) => model(THREE, d)); p.catch(() => READ.delete(data)); READ.set(data, p); }
    READ.get(data).then((m) => { if (!dead) { M = m; ready(); } }, (e) => { if (!dead) lost(e); });
  }

  // ---- The matters. `vD` is how far inside its zone a point is: a garment ends where it falls under zero, wherever the triangles are
  const matter = (o, cut, paint = "", more = "", own = {}) => {
    const m = new THREE.MeshStandardMaterial(o); m.userData.own = own;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, own);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aIn;attribute vec3 aRef;attribute float aRed;varying float vD;varying vec3 vR;varying float vL;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvD=aIn;vR=aRef;vL=aRed;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying float vD;varying vec3 vR;varying float vL;${more}`).replace("#include <map_fragment>", `#include <map_fragment>\n${cut}\n${paint}`);
    };
    m.customProgramCacheKey = () => cut + paint + more;
    return m;
  };
  const vec = (v) => `vec3(${[v.x, v.y, v.z].map((x) => x.toFixed(5)).join()})`;
  function matters() {
    const [a, b] = M.eyes, ey = a.c.y.toFixed(5), cloth = "if(vD<0.)discard;", weave = "diffuseColor.rgb*=.965+.035*sin(vR.x*2600.)*sin(vR.y*2600.);diffuseColor.rgb*=mix(.8,1.,smoothstep(.0,.004,abs(vD-.018)));", D = THREE.DoubleSide, ink = () => ({ value: new THREE.Color() });
    return {
      skin: matter({ roughness: 0.56 }, "if(vD>.0)discard;", `
        float br=0.;{vec2 q=vec2(abs(vR.x)-${a.c.x.toFixed(5)},vR.y-${ey});float t=(q.x+.017)/.043;float y=.0215+.0062*sin(clamp(t,0.,1.)*2.4)-.004*t;float e=mix(.0042,.0014,clamp(t,0.,1.));
        if(t>-.05&&t<1.05&&vR.z>${(a.c.z - 0.02).toFixed(5)})br=smoothstep(e,e*.35,abs(q.y-y))*smoothstep(-.05,.08,t)*smoothstep(1.05,.8,t);br*=.72+.28*sin(q.x*2600.+q.y*1500.);}
        float jo=smoothstep(.034,.0,distance(vR,vec3(sign(vR.x)*.036,${(a.c.y - 0.037).toFixed(5)},${(a.c.z + 0.004).toFixed(5)})));
        diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.05,.72,.68),max(jo*.32,vL*.8));diffuseColor.rgb=mix(diffuseColor.rgb,uBrow,br*.86);`, "uniform vec3 uBrow;", { uBrow: ink() }),
      eyes: matter({ roughness: 0.12, color: "#f4f1ec" }, "", `
        {vec3 c=vR.x>0.?${vec(a.c)}:${vec(b.c)};vec2 q=vR.xy-c.xy;float d=length(q)/${a.r.toFixed(5)};if(vR.z>c.z){float an=atan(q.y,q.x);vec3 ir=uIris*(.72+.4*smoothstep(.12,.42,d)+.12*sin(an*23.)*sin(an*7.+d*20.));ir=mix(ir,ir*.35,smoothstep(.36,.45,d));
        diffuseColor.rgb=mix(ir,diffuseColor.rgb,smoothstep(.43,.47,d));diffuseColor.rgb=mix(vec3(.015),diffuseColor.rgb,smoothstep(.15,.185,d));}}`, "uniform vec3 uIris;", { uIris: ink() }),
      top: matter({ roughness: 0.9, side: D }, cloth, weave), legs: matter({ roughness: 0.86, side: D }, cloth, weave),
      hair: matter({ roughness: 0.62, side: D }, "if(vD<.001+.0045*abs(sin(atan(vR.x,vR.z+.02)*173.)))discard;", "float an=atan(vR.x,vR.z+.02);if(uCurl>.5)diffuseColor.rgb*=.62+.5*abs(sin(vR.x*520.+sin(vR.y*430.)*1.5)*sin(vR.y*480.+sin(vR.z*410.)*1.5));diffuseColor.rgb*=.78+.22*sin(an*95.+sin(vR.y*60.)*1.5)*(1.-.7*uCurl)+.1*sin(an*233.);", "uniform float uCurl;", { uCurl: { value: 0 } }),
      beard: matter({ roughness: 0.8, side: D }, "if(vD<.0012*abs(sin(vR.x*1900.+vR.y*700.)))discard;", "diffuseColor.rgb*=.72+.4*abs(sin(vR.x*1500.+sin(vR.y*900.)*1.5));"),
      more: new THREE.MeshStandardMaterial({ roughness: 0.72, side: D, vertexColors: true }),
    };
  }

  function character(kept, own, n) {
    const one = drawn.character(kept, own, n), plain = one.group.getObjectByProperty("isSkinnedMesh", true), body = plain.parent, group = new THREE.Group();
    let mesh = null, mats = null, said = "", frame = null;
    function mount() {
      mats = matters(); mesh = {};
      const still = new THREE.BufferAttribute(new Float32Array(M.N), 1);
      for (const k of Object.keys(mats)) {
        const g = new THREE.BufferGeometry();
        if (k !== "more") {
          g.setIndex(M.index[k]); for (const [a, x] of Object.entries(M.shared)) g.setAttribute(a, a === "aRed" && k !== "skin" ? still : x);
          g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(M.N * 3), 3)); g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(M.N * 3), 3)); g.setAttribute("aIn", new THREE.BufferAttribute(new Float32Array(M.N), 1));
        }
        const m = new THREE.SkinnedMesh(g, mats[k]); m.castShadow = k !== "eyes"; m.receiveShadow = true; m.frustumCulled = false; m.bind(plain.skeleton, new THREE.Matrix4()); mesh[k] = m; group.add(m);
      }
      body.add(group);
    }
    function dress(L) {
      const made = M.make(bodyOf(L)), { P } = made, N = M.N, Z = M.zone, n = M.normals(P), skirt = L.bas.forme !== "pantalon", hat = L.porte.find((x) => x === "chapeau" || x === "beret"), hair = L.cheveux.forme, ref = M.ref, young = L.taille < 1.5;
      const place = (k, X, inside) => { const g = mesh[k].geometry; g.attributes.position.array.set(X); g.attributes.position.needsUpdate = true; g.computeVertexNormals(); const a = g.attributes.aIn.array; for (let i = 0; i < N; i++) a[i] = inside(i); g.attributes.aIn.needsUpdate = true; };
      // The skirt starts at the waist and goes over the top.
      const waist = M.waist + 0.06, end = L.bas.forme === "longue" ? M.ankle + 0.035 : M.knee - 0.03, wool = fallen(M, P, Z.top, young ? 5 : 3), brow = M.EY + 0.045;
      const bare = (i) => Math.max(Z.top[i] - 0.05, skirt ? (Z.legs[i] > -1 && !M.isArm(M.kind[i]) ? Math.min(waist - 0.02 - ref[i * 3 + 1], ref[i * 3 + 1] - end - 0.05) : -1) : Z.legs[i] - 0.02, Z.shoes[i] - 0.01, hair === "aucun" ? -1 : Z.hair[i] - 0.03);
      place("skin", P, bare); place("eyes", P, () => 1);
      place("top", wool, (i) => (skirt ? Math.min(Z.top[i], ref[i * 3 + 1] - waist + 0.02 + (M.isArm(M.kind[i]) ? 9 : 0)) : Z.top[i]));
      mesh.legs.visible = !skirt; if (!skirt) place("legs", shell(M, P, n, Z.legs, 6, (i, d) => (0.008 + 0.018 * soft(0.3, 0, d)) * (1 - 0.75 * soft(M.waist - 0.14, M.waist - 0.04, ref[i * 3 + 1]))), (i) => Math.min(Z.legs[i], 0.004 - Z.top[i]));
      const cap = shell(M, P, n, Z.hair, 5, (i, d) => { const a = i * 3, [x, y, z] = [ref[a], ref[a + 1], ref[a + 2]]; return HAIR_OUT[hair] * (hat && y > brow - 0.02 ? 0.35 : 1) * soft(-0.004, hair === "boucles" ? 0.03 : 0.045, d) * (hair === "boucles" ? 0.72 + 0.4 * curls(x, y, z) : hair === "court" ? 0.75 + 0.4 * noise(x, y, z) * soft(1.5, 1.7, y) : 1) + 0.0012 || 0; });
      mesh.hair.visible = hair !== "aucun"; if (mesh.hair.visible) place("hair", cap, (i) => Z.hair[i]);
      const beard = L.porte.includes("barbe"), lip = L.porte.includes("moustache"); mesh.beard.visible = beard || lip;
      if (mesh.beard.visible) { const d = Float32Array.from({ length: N }, (_, i) => Math.max(beard ? Z.beard[i] : -1, lip || beard ? Z.moustache[i] : -1)); place("beard", shell(M, P, n, d, 2, (i) => 0.001 + (beard ? 0.0075 * soft(0, 0.02, Z.beard[i]) : 0) + 0.0045 * soft(0, 0.005, Z.moustache[i])), (i) => d[i]); }

      // ---- Beside the skin
      const X = trimmings(THREE), eye = [0, 1].map((s) => { const b = new THREE.Box3(), p = new THREE.Vector3(); for (let i = 0; i < N; i++) if (M.F.comp[i] === (s ? 3 : 2)) b.expandByPoint(p.fromArray(P, i * 3)); return { c: b.getCenter(new THREE.Vector3()), z: b.max.z }; }).sort((a, b) => b.c.x - a.c.x), Y = eye[0].c.y;
      const round = (A, y0, high = 0.012) => { let za = 9, zb = -9, xb = 0; for (let i = 0; i < N; i++) if (M.kind[i] === "tete" && !M.F.comp[i] && Math.abs(A[i * 3 + 1] - y0) < high * 2) { za = Math.min(za, A[i * 3 + 2]); zb = Math.max(zb, A[i * 3 + 2]); xb = Math.max(xb, Math.abs(A[i * 3])); } return { x: xb, z: (za + zb) / 2, d: (zb - za) / 2, back: za }; };
      const skull = hair === "aucun" ? P : cap, dye = L.cheveux.couleur, lock = (a) => 0.78 + 0.22 * Math.sin(a * 116);
      if (hair === "long" || hair === "carre") {
        const o = round(skull, Y + 0.02), long = Y - made.neck.y + (hair === "long" ? 0.06 : -0.045);
        X.net(40, 16, dye, (a, u) => { const an = ((80 + 200 * a) * Math.PI) / 180, k = (1 + 0.07 * Math.sin(u * 3)) * mix(0.9, 1, soft(0, 0.14, u)), wave = 0.0035 * Math.sin(a * 68 + u * 3); return [Math.sin(an) * (o.x * k * (1 - 0.12 * u) + wave), Y + 0.06 - u * (long + 0.015), o.z + 0.004 + Math.cos(an) * (o.d * k + wave) - 0.012 * u]; }, { tone: lock, held: (q) => { const c = 0.6 * soft(made.neck.y + 0.05, made.neck.y - 0.05, q[1]); return [[3, 1 - c], [2, c]]; } });
      }
      if (hair === "chignon" && hat !== "chapeau") { const o = round(skull, Y + 0.05); X.net(18, 12, dye, (a, u) => { const th = u * Math.PI, r = 0.036 * (1 + 0.06 * Math.sin(a * 37.7 + u * 9)); return [Math.sin(a * 6.2832) * Math.sin(th) * r * 1.1, Y + 0.062 + Math.cos(th) * r, o.back - 0.018 + Math.cos(a * 6.2832) * Math.sin(th) * r]; }, { tone: (a, u) => 0.8 + 0.2 * Math.sin(a * 60 + u * 14) }); }
      if (L.porte.includes("lunettes")) {
        const wide = round(P, Y + 0.03).x, at = (s) => new THREE.Vector3(eye[s].c.x * 1.04, Y - 0.002, Math.max(eye[0].z, eye[1].z) + 0.0125), bar = "#2a2226";
        for (const s of [0, 1]) {
          const c = at(s), side = s ? -1 : 1; X.tube(Array.from({ length: 25 }, (_, i) => new THREE.Vector3(c.x + Math.cos((i / 24) * 6.2832) * 0.0235, c.y + Math.sin((i / 24) * 6.2832) * 0.0205, c.z - 0.004 * Math.abs(Math.cos((i / 24) * 6.2832)))), 0.0014, bar);
          const out = Math.max(wide + 0.003, Math.abs(c.x) + 0.028); X.tube([new THREE.Vector3(c.x + side * 0.0235, c.y + 0.004, c.z - 0.004), new THREE.Vector3(side * out, c.y + 0.006, c.z - 0.02), new THREE.Vector3(side * out, c.y + 0.006, c.z - 0.06), new THREE.Vector3(side * out, c.y + 0.004, c.z - 0.095), new THREE.Vector3(side * (out - 0.002), c.y - 0.012, c.z - 0.11)], 0.0014, bar);
        }
        const [l, r] = [at(0), at(1)]; X.tube([0, 0.25, 0.5, 0.75, 1].map((k) => new THREE.Vector3(mix(l.x - 0.0235, r.x + 0.0235, k), l.y + 0.004 + 0.004 * Math.sin(k * Math.PI), l.z)), 0.0014, bar);
      }
      if (hat) {
        const y = Y + 0.052, o = round(skull, y, 0.008), rx = o.x + 0.004, rz = o.d + 0.004, ring = (list, colour, turn = 0) => X.net(36, list.length - 1, colour, (a, u) => { const [r, h, ahead = 0] = list[Math.round(u * (list.length - 1))], an = a * 6.2832; return [Math.sin(an) * (rx + r), y + h + turn * Math.sin(an) * (rx + r), o.z + Math.cos(an) * (rz + r) + ahead]; });
        const shut = -Math.min(rx, rz) + 0.001;
        if (hat === "chapeau") { ring([[0, 0.012], [0.03, 0.003], [0.052, 0.004], [0.056, 0.01], [0.05, 0.009], [0.028, 0.008], [0.001, 0.016], [0.001, 0.045], [-0.001, 0.09], [-0.008, 0.115], [-0.022, 0.13], [-0.045, 0.137], [shut, 0.139]], "#2b2630"); ring([[0.0025, 0.014], [0.0025, 0.038]], "#6a2a35"); }
        else ring([[0, -0.004], [0.003, 0.008], [0.022, 0.018], [0.034, 0.034], [0.028, 0.052], [0.006, 0.066], [-0.03, 0.074], [shut, 0.077]], "#7b2a35", -0.12);
      }
      if (skirt) {
        const A = 48, B = 22, H = made.bones[4], under = [];
        for (let i = 0; i < N; i++) if (!M.isArm(M.kind[i]) && !M.F.comp[i] && ref[i * 3 + 1] < waist + 0.05) under.push(i);
        // Heights on this body, from those of the middle one: by the hips, the knee and the ankle.
        const low = (r) => { const k = made.bones[5].y, a = made.bones[6].y; return r > M.knee ? mix(k, H.y, (r - M.knee) / (M.waist - M.knee)) : mix(a, k, (r - M.ankle) / (M.knee - M.ankle)); }, y0 = low(waist), y1 = low(end), rows = [];
        for (let b = 0; b <= B; b++) { const y = mix(y0, y1, b / B), row = new Float32Array(A).fill(0.05), z0 = 0.0; for (const i of under) for (const S of [P, wool]) { if (Math.abs(S[i * 3 + 1] - y) > (y0 - y1) / B) continue; for (let a = 0; a < A; a++) { const an = (a / A) * 6.2832, r = S[i * 3] * Math.sin(an) + (S[i * 3 + 2] - z0) * Math.cos(an); if (r > row[a]) row[a] = r; } } for (let a = 0; a < A; a++) { row[a] += b ? 0.012 : 0.004; if (b) row[a] = Math.max(row[a], rows[b - 1][a] + (b < 4 ? -0.004 : L.bas.forme === "longue" ? 0.0016 : 0.0022)); } rows.push(row); }
        for (let r = 0; r < 2; r++) for (let b = 1; b < B; b++) rows[b] = rows[b].map((x, a) => Math.max(x, (rows[b - 1][a] + rows[b + 1][a] + rows[b][(a + 1) % A] + rows[b][(a + A - 1) % A]) / 4));
        const knees = made.bones[5].y;
        X.net(A, B, L.bas.couleur, (a, u) => { const an = a * 6.2832, b = Math.round(u * B), r = rows[b][Math.round(a * A) % A] + 0.007 * soft(0.25, 1, u) * Math.sin(an * 9); return [Math.sin(an) * r, mix(y0, y1, u), Math.cos(an) * r]; }, {
          tone: (a, u) => 1 - 0.13 * soft(0.2, 1, u) * (0.5 - 0.5 * Math.sin(a * 6.2832 * 9)),
          held: ([x, y]) => { const leg = soft(H.y + 0.03, H.y - 0.2, y), l = soft(-0.1, 0.1, x), s = 0.85 * soft(knees + 0.03, knees - 0.12, y); return [[4, leg * l * (1 - s)], [10, leg * (1 - l) * (1 - s)], [0, 1 - leg], [5, leg * l * s], [11, leg * (1 - l) * s]].sort((p, q) => q[1] - p[1]).slice(0, 4).map((e, _, all) => [e[0], e[1] / all.reduce((t, z) => t + z[1], 0)]); },
        });
      }
      // The shoes: around the foot, without its toes.
      for (const [c, foot] of [["G", 6], ["D", 12]]) {
        const at = [], top = made.bones[foot].y + 0.012, side = c === "G" ? 1 : -1; let za = 9, zb = -9;
        for (let i = 0; i < N; i++) if (Z.shoes[i] > -0.004 && P[i * 3] * side > 0) { at.push(i); za = Math.min(za, P[i * 3 + 2]); zb = Math.max(zb, P[i * 3 + 2]); }
        const A = 28, B = 26, len = zb - za, rows = [], turn = Array.from({ length: A }, (_, a) => [Math.sin((a / A) * 6.2832), Math.cos((a / A) * 6.2832)]);
        let last = null;
        for (let b = 0; b <= B; b++) {
          const z = za + (len * b) / B, near = at.filter((i) => Math.abs(P[i * 3 + 2] - z) < len / 16);
          let x0 = 9, x1 = -9, y1 = 0; for (const i of near) { x0 = Math.min(x0, P[i * 3]); x1 = Math.max(x1, P[i * 3]); y1 = Math.max(y1, Math.min(top, P[i * 3 + 1])); }
          const cx = (x0 + x1) / 2, cy = y1 / 2, r = turn.map(([u, v]) => { let m = 0; for (const i of near) m = Math.max(m, (P[i * 3] - cx) * u + (Math.min(top, P[i * 3 + 1]) - cy) * v); return m; });
          last = { cx, cy, r: r.map((m, a) => m * 0.96 + 0.005 + 0.002 * Math.max(0, turn[a][1])) }; rows.push(last);
        }
        for (let k = 0; k < 3; k++) for (let b = 1; b < B; b++) { const [p, q, o] = [rows[b - 1], rows[b], rows[b + 1]]; rows[b] = { cx: (p.cx + 2 * q.cx + o.cx) / 4, cy: (p.cy + 2 * q.cy + o.cy) / 4, r: q.r.map((m, a) => (p.r[a] + 2 * m + o.r[a]) / 4) }; }
        // Two more rows at each end round it off.
        const ends = [[0, 0, -0.012], [0, 0.72, -0.01], ...rows.map((_, b) => [b, 1, 0]), [B, 0.72, 0.012], [B, 0, 0.015]];
        X.net(A, ends.length - 1, L.chaussures, (a, u) => { const [b, k, ahead] = ends[Math.round(u * (ends.length - 1))], o = rows[b], i = Math.round(a * A) % A, y = o.cy + turn[i][1] * o.r[i] * k; return [o.cx + turn[i][0] * o.r[i] * k, Math.max(0, y), za + (len * b) / B + ahead]; }, { held: () => [[foot, 1]], tone: (a, u) => (Math.cos(a * 6.2832) < -0.55 ? 0.6 : 1) * (0.94 + 0.06 * Math.sin(u * 9)) });
      }
      const g = X.geometry(); mesh.more.visible = !!g; if (g) { mesh.more.geometry.dispose(); mesh.more.geometry = g; }

      const inkOf = (c, k = 1) => new THREE.Color(c).multiplyScalar(k), b = bodyOf(L);
      mats.skin.color.set(L.peau); mats.skin.userData.own.uBrow.value.copy(hair === "aucun" && !beard ? inkOf("#4a3a34") : inkOf(dye, 0.62)); mats.eyes.userData.own.uIris.value.set(b.yeux);
      mats.top.color.set(L.haut); mats.legs.color.set(L.bas.couleur); mats.hair.color.set(dye); mats.beard.color.set(dye); mats.hair.userData.own.uCurl.value = hair === "boucles" ? 1 : 0;
      let front = 0; const c = made.bones[2]; for (let i = 0; i < N; i++) if (Math.abs(wool[i * 3]) < 0.06 && Math.abs(wool[i * 3 + 1] - c.y) < 0.1 && !M.isArm(M.kind[i])) front = Math.max(front, wool[i * 3 + 2]);
      // Where the mouth is: a hand that goes to the drawn face goes to this one.
      const mouth = new THREE.Vector3(); let seen = 0; for (let i = 0; i < N; i++) if (M.F.m_levres[i] > 128 && !M.F.comp[i]) { mouth.x += P[i * 3]; mouth.y += P[i * 3 + 1]; mouth.z = Math.max(mouth.z, P[i * 3 + 2]); seen++; }
      mouth.x = 0; mouth.y /= seen;
      frame = { rest: made.bones, front, mouth, lap: skirt ? 0.05 : 0 };
    }
    /** Puts on the body that is wanted now, once its shapes are here. */
    function put() {
      const want = real(); if (want) ask();
      const on = want && !!M;
      if (on) { const key = JSON.stringify(one.look); if (!mesh) mount(); if (key !== said) { dress(one.look); said = key; } }
      one.frame(on ? frame : null); plain.visible = !on; group.visible = on;
      return on;
    }
    const mine = {
      group: one.group, get look() { return one.look; }, get real() { return !!mesh && group.visible; },
      wear(...how) { one.wear(...how); },
      poseAt(q, o) { put(); one.poseAt(q, o); },
      dispose() { if (mesh) for (const k of Object.keys(mesh)) { mesh[k].geometry.dispose(); mats[k].dispose(); } mesh = null; one.dispose(); all.delete(mine); },
    };
    all.add(mine);
    return mine;
  }
  return { character, dispose() { dead = true; drawn.dispose(); } };
}
