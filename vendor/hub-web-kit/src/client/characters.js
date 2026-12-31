// @ts-nocheck -- the math of a posed body, over the app's own three.js
// The characters in 3D: a body with a soft skin on 16 bones, dressed from a look, and posed at any second from what the
// scene already knows (see poseAt). Nothing is remembered between two images, so one can jump anywhere in the scene.
// three.js is handed in. In the body's own space: x = its left, y = up, z = where it looks.
import { BYTES, SHAPE } from "./characters-data.js";
import { gestureAt, lookOf } from "./characters-core.js";

const DEG = Math.PI / 180, SITS_BACK = 0.42, FRONT = 0.123, MOUTH = [0.331, 0.127], PACE = 1.24;
const ease = (k) => { const x = Math.max(0, Math.min(1, k)); return x * x * (3 - 2 * x); };

export function createCharacters(THREE) {
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
  const raw = Uint8Array.from(atob(BYTES), (c) => c.charCodeAt(0)), part = Object.fromEntries(SHAPE.pieces.map((p) => [p.n, p]));
  const i16 = (o, n) => new Int16Array(raw.buffer, o, n), i8 = (o, n) => new Int8Array(raw.buffer, o, n), u8 = (o, n) => new Uint8Array(raw.buffer, o, n), u16 = (o, n) => new Uint16Array(raw.buffer, o, n);
  const B = Object.fromEntries(SHAPE.bones.map((b, i) => [b.n, i])), rest = SHAPE.bones.map((b) => V(...b.at)), up = SHAPE.bones.map((b) => b.p), N = rest.length;
  const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
  const steel = new THREE.MeshStandardMaterial({ color: "#8d939c", roughness: 0.4, metalness: 0.5 }), dark = new THREE.MeshStandardMaterial({ color: "#26222b", roughness: 0.8 }), wood = new THREE.MeshStandardMaterial({ color: "#6b4226", roughness: 0.6 });

  // ---- The body: the chosen pieces in one mesh, one drawing for each character
  function dress(L) {
    const legs = [["jambe_L", L.bas.couleur], ["jambe_R", L.bas.couleur]], hair = L.cheveux.forme, line = new THREE.Color(L.cheveux.couleur).multiplyScalar(0.6);
    const list = [["tronc", L.haut], ["col", new THREE.Color(L.haut).lerp(new THREE.Color("#fff6e6"), 0.65)], ["manche_L", L.haut], ["manche_R", L.haut], ["main_L", L.peau], ["main_R", L.peau], ...legs, ["pied_L", L.chaussures], ["pied_R", L.chaussures], ["tete", L.peau], ["yeux", "#1d1719"], ["sourcils", hair === "aucun" && !L.porte.includes("barbe") ? "#4a3a34" : line], ["bouche", new THREE.Color(L.peau).lerp(new THREE.Color("#8a2f30"), 0.55)]];
    if (L.bas.forme !== "pantalon") list.push([L.bas.forme, L.bas.couleur]);
    if (hair !== "aucun") { list.push(["court", L.cheveux.couleur]); if (hair !== "court" && !(hair === "chignon" && L.porte.includes("chapeau"))) list.push([hair, L.cheveux.couleur]); }
    for (const x of L.porte) list.push([x, x === "lunettes" ? "#2a2226" : x === "chapeau" ? "#2b2630" : x === "beret" ? "#7b2a35" : L.cheveux.couleur]);
    const n = list.reduce((s, [k]) => s + part[k].v, 0), c = list.reduce((s, [k]) => s + part[k].c, 0);
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), at = new Uint8Array(n * 4), wt = new Uint8Array(n * 4), idx = new Uint16Array(c);
    let v = 0, f = 0;
    for (const [k, colour] of list) {
      const p = part[k], a = i16(p.p, p.v * 3), fat = i8(p.f, p.v * 3), hip = i8(p.h, p.v * 3), j = u8(p.j, p.v * 3), w = u8(p.w, p.v * 3), ix = u16(p.i, p.c), C = new THREE.Color(colour);
      for (let i = 0; i < p.v * 3; i++) pos[v * 3 + i] = a[i] / 15000 + (fat[i] * L.corpulence + hip[i] * L.hanches) / 1200;
      if (k === "tronc" && L.bas.forme !== "pantalon") for (let i = 0; i < p.v; i++) { const o = (v + i) * 3, tuck = 1 - 0.2 * ease((1.03 - pos[o + 1]) / 0.08); pos[o] *= tuck; pos[o + 2] *= tuck; } // a top goes inside a skirt
      for (let i = 0; i < p.v; i++) { col[(v + i) * 3] = C.r; col[(v + i) * 3 + 1] = C.g; col[(v + i) * 3 + 2] = C.b; for (let q = 0; q < 3; q++) { at[(v + i) * 4 + q] = j[i * 3 + q]; wt[(v + i) * 4 + q] = w[i * 3 + q]; } }
      for (let i = 0; i < p.c; i++) idx[f + i] = ix[i] + v;
      v += p.v; f += p.c;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3)); g.setAttribute("skinIndex", new THREE.BufferAttribute(at, 4)); g.setAttribute("skinWeight", new THREE.BufferAttribute(wt, 4, true));
    g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
    return g;
  }
  function solid(to, geometry, material, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geometry, material); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; to.add(m); return m; }
  function wheelchair() {
    const g = new THREE.Group(), box = (w, h, d, m, x, y, z) => solid(g, new THREE.BoxGeometry(w, h, d), m, x, y, z), wheels = [];
    box(0.44, 0.05, 0.42, dark, 0, 0.44, 0.02); box(0.42, 0.42, 0.04, dark, 0, 0.72, -0.2);
    for (const s of [-1, 1]) {
      const w = new THREE.Group(); w.position.set(s * 0.27, 0.3, -0.05); g.add(w); wheels.push(w);
      solid(w, new THREE.TorusGeometry(0.29, 0.016, 8, 36).rotateY(Math.PI / 2), dark); solid(w, new THREE.TorusGeometry(0.25, 0.008, 6, 32).rotateY(Math.PI / 2), steel, s * 0.03);
      for (let i = 0; i < 6; i++) solid(w, new THREE.BoxGeometry(0.006, 0.56, 0.006).rotateX((i * Math.PI) / 6), steel);
      solid(g, new THREE.TorusGeometry(0.06, 0.018, 8, 18).rotateY(Math.PI / 2), dark, s * 0.2, 0.078, 0.36);
      box(0.02, 0.02, 0.44, steel, s * 0.225, 0.42, 0.02); box(0.02, 0.5, 0.02, steel, s * 0.215, 0.72, -0.2); box(0.045, 0.03, 0.28, dark, s * 0.235, 0.67, -0.03); box(0.02, 0.24, 0.02, steel, s * 0.235, 0.55, 0.08);
      box(0.018, 0.32, 0.018, steel, s * 0.12, 0.28, 0.33).rotation.x = -0.5; box(0.13, 0.02, 0.18, dark, s * 0.09, 0.1, 0.46);
    }
    return { g, wheels };
  }

  // ---- The movements kept from BoneDry: rotations of each bone from the rest, in the body's space
  const clip = (name) => { const c = SHAPE.clips[name]; return { n: c.n, d: c.d, q: i16(c.q, c.n * N * 4), t: i16(c.t, c.n * 3) }; }, walk = clip("marche"), idle = clip("debout"), qa = Q(), qb = Q();
  function read(c, k, out, move) {
    const x = (((k % 1) + 1) % 1) * (c.n - 1), i = Math.min(c.n - 2, Math.floor(x)), f = x - i;
    for (let b = 0; b < N; b++) { const o = (i * N + b) * 4, p = o + N * 4; qa.set(c.q[o], c.q[o + 1], c.q[o + 2], c.q[o + 3]).normalize(); qb.set(c.q[p], c.q[p + 1], c.q[p + 2], c.q[p + 3]).normalize(); out[b].slerpQuaternions(qa, qb, f); }
    move.set(0, 1, 2).fromArray([0, 1, 2].map((j) => (c.t[i * 3 + j] + (c.t[i * 3 + 3 + j] - c.t[i * 3 + j]) * f) / 15000));
  }

  // ---- Reaching with an arm or a leg
  const M1 = new THREE.Matrix4(), frame = (d, n) => { const x = d.clone().normalize(), z = n.clone().addScaledVector(x, -n.dot(x)).normalize(); return Q().setFromRotationMatrix(M1.makeBasis(x, V().crossVectors(z, x), z)); };
  const turn = (d0, n0, d1, n1) => frame(d1, n1).multiply(frame(d0, n0).invert());
  const limbsOf = (rest) => { const LIMB = {}; for (const [a, b, c, bend] of [["thigh", "shin", "foot", 1], ["upper_arm", "forearm", "hand", -1]]) for (const s of ["L", "R"]) {
    const A = B[`${a}_${s}`], K = B[`${b}_${s}`], E = B[`${c}_${s}`], d1 = rest[K].clone().sub(rest[A]), d2 = rest[E].clone().sub(rest[K]);
    LIMB[a + s] = { A, K, E, d1, d2, l1: d1.length(), l2: d2.length(), n: V().crossVectors(rest[E].clone().sub(rest[A]), V(0, 0, bend)).normalize() };
  } return LIMB; }, LIMB = limbsOf(rest);
  const HAND = { L: V(0.015, -0.1, 0.013).normalize(), R: V(-0.015, -0.1, 0.013).normalize() };

  /** One character. `kept` is figures[].allure (or nothing), `own` the figure's colour, `n` its rank. */
  function character(kept, own, n) {
    const group = new THREE.Group(), body = new THREE.Group(), bones = rest.map(() => new THREE.Bone()), rot = rest.map(() => Q()), alt = rest.map(() => Q()), place = rest.map(() => V()), m0 = V(), m1 = V();
    /** Where this one's bones are, and how long its limbs: the drawn body's, or those of a person (person.js), whose front may stand further out. */
    let joints = rest, limbs = LIMB, person = null, out = 0, lift = 0, reachIn = 0, lap = 0;
    group.add(body); body.add(...bones);
    const skeleton = new THREE.Skeleton(bones, rest.map((r) => new THREE.Matrix4().makeTranslation(-r.x, -r.y, -r.z)));
    let L = lookOf(kept, own, n), mesh = null, chair = null, stick = null, said = "";
    function wear(next, colour = own, rank = n) {
      const now = lookOf(next, colour, rank), key = JSON.stringify(now);
      if (key === said) return;
      said = key; L = now; own = colour; n = rank;
      const g = dress(L);
      if (mesh) { mesh.geometry.dispose(); mesh.geometry = g; } else { mesh = new THREE.SkinnedMesh(g, skin); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; body.add(mesh); mesh.bind(skeleton, new THREE.Matrix4()); }
      for (const x of [chair?.g, stick]) if (x) { x.traverse((o) => o.geometry?.dispose()); x.removeFromParent(); }
      chair = stick = null;
      if (L.aide === "fauteuil") { chair = wheelchair(); group.add(chair.g); }
      if (L.aide === "canne") { stick = new THREE.Group(); solid(stick, new THREE.CylinderGeometry(0.011, 0.009, 1, 10).translate(0, -0.5, 0), wood); body.add(stick); solid(stick, new THREE.CapsuleGeometry(0.015, 0.09, 3, 8).rotateX(Math.PI / 2), wood); }
    }
    const joint = (b) => { const p = up[b]; return p < 0 ? place[b] : place[b].copy(joints[b]).sub(joints[p]).applyQuaternion(rot[p]).add(place[p]); };
    const chainFrom = (b) => { for (let i = b; i < N; i++) if (up[i] >= 0) joint(i); };
    /** The end of the limb goes to `to`, the knee or elbow towards `pole`; `w` says how much of it replaces the pose. */
    function reach(l, to, pole, w = 1) {
      joint(l.A); const S = place[l.A], d = to.clone().sub(S), far = Math.min(d.length(), (l.l1 + l.l2) * 0.9985), u = d.normalize(), a = Math.acos(Math.max(-1, Math.min(1, (l.l1 ** 2 + far ** 2 - l.l2 ** 2) / (2 * l.l1 * far))));
      const side = pole.clone().addScaledVector(u, -pole.dot(u)).normalize(), nn = V().crossVectors(u, side), k = u.clone().multiplyScalar(Math.cos(a) * l.l1).addScaledVector(side, Math.sin(a) * l.l1), e = u.clone().multiplyScalar(far).sub(k);
      rot[l.A].slerp(turn(l.d1, l.n, k, nn), w); rot[l.K].slerp(turn(l.d2, l.n, e, nn), w); joint(l.K); joint(l.E);
    }
    /** At this second: `q` is a figure of castAt; `o` = { t, speaking, holds, gesture: { nom, main, s } | null }. */
    function poseAt(q, o = {}) {
      const t = (o.t || 0) + n * 1.7, k = L.taille / 1.76, wheels = L.aide === "fauteuil", metres = ((q.step || 0) * 0.72) / Math.PI, stride = wheels ? 0 : q.stride || 0, sit = wheels ? 1 : q.sit || 0, moving = q.stride || 0;
      group.position.set(q.x, q.up || 0, -q.y); group.rotation.y = Math.PI - q.dir * DEG; body.scale.setScalar(k);
      read(idle, t / idle.d, rot, m0);
      if (stride > 0) { read(walk, metres / (PACE * k), alt, m1); for (let b = 0; b < N; b++) rot[b].slerp(alt[b], stride); m0.lerp(m1, stride); }
      // Arms closer to the body than at rest, a little less for a round one.
      for (const [s, x] of [["L", 1], ["R", -1]]) { const c = (1 - 0.6 * L.corpulence) * (L.bas.forme === "pantalon" ? 1 : 0.55); rot[B[`upper_arm_${s}`]].multiply(qa.setFromAxisAngle(V(0, 0, 1), -x * 11 * c * DEG)); rot[B[`forearm_${s}`]].multiply(qa.setFromAxisAngle(V(0, 0, 1), -x * 6 * c * DEG)); }
      const G = o.gesture ? gestureAt(o.gesture.nom, o.gesture.s) : null, main = L.aide === "canne" || o.holds ? "L" : o.gesture?.main === "gauche" ? "L" : "R", ms = main === "L" ? 1 : -1;
      const talk = o.speaking ? 1 - (G ? G.w : 0) : 0, bow = Math.sin(Math.PI * ease(sit)) * (wheels ? 0 : 30) + (L.aide === "canne" ? 5 * (1 - sit) : 0) + (wheels ? 7 * moving : 0), b = G ? G.buste.map((x) => x * G.w) : [0, 0, 0], h = G ? G.tete.map((x) => x * G.w) : [0, 0, 0];
      const lean = (bone, p, y, r) => rot[bone].premultiply(qa.setFromEuler(new THREE.Euler(p * DEG, y * DEG, r * DEG, "YXZ")));
      const pitch = bow + b[0]; lean(B.pelvis, pitch * 0.35 * (sit > 0.98 ? 0.4 : 1), 0, 0); lean(B.spine, pitch * 0.7, ms * b[1] * 0.5, -ms * b[2] * 0.5); lean(B.chest, pitch, ms * b[1], -ms * b[2]);
      lean(B.head, pitch * 0.45 + h[0] + talk * 2.2 * Math.sin(t * 2.7), ms * (b[1] * 0.6 + h[1]) + talk * 4 * Math.sin(t * 0.9), -ms * h[2] + talk * 2 * Math.sin(t * 1.3));
      // Standing in front of the seat, then back and down onto it. `ahead` says it early, while walking; without it, sitting does.
      const s = ease(sit), ahead = wheels ? 0 : (q.ahead ?? ease(sit * 2.4)) * SITS_BACK, seat = wheels ? 0.5 : q.seat || 0.45, low = (seat + 0.075) / k, near = (Math.max(0, 1 - k) * ahead) / k; // the small sit nearer the edge, feet in the air
      place[B.pelvis].copy(joints[B.pelvis]).add(m0); place[B.pelvis].y += (low - joints[B.pelvis].y) * s; place[B.pelvis].z += (ahead / k) * (1 - s) + near * s - (wheels ? 0.06 / k : 0);
      chainFrom(1);
      if (G?.epaules) for (const x of ["L", "R"]) place[B[`upper_arm_${x}`]].y += G.epaules * G.w;
      if (sit > 0) for (const [x, d] of [["L", 1], ["R", -1]]) {
        const foot = wheels ? V((d * 0.09) / k, 0.17 / k, 0.43 / k) : V(d * (Math.abs(joints[B.foot_L].x) + 0.02 * s), joints[B.foot_L].y + Math.max(0, low - 0.6) * s, ((ahead - 0.004) / k) * (1 - s) + (near + 0.42) * s + (x === "L" ? 0.03 * s : 0));
        reach(limbs[`thigh${x}`], foot, V(d * 0.12, 0.25, 1)); rot[B[`foot_${x}`]].identity();
      }
      // The hands: on the knees, on the wheels, on the stick, then what the words and the gesture ask.
      const chest = (p, d) => { const face = ease((p[1] - 0.06) / 0.14); return V(d * p[0], p[1] + face * lift, p[2] + (p[2] > 0.1 ? out * (1 - face) : 0) + face * reachIn).applyQuaternion(rot[B.chest]).add(place[B.chest]); }, dir = (p, d) => V(d * p[0], p[1], p[2]).applyQuaternion(rot[B.chest]);
      for (const [x, d] of [["L", 1], ["R", -1]]) {
        const l = limbs[`upper_arm${x}`], raise = G?.epaules ? G.epaules * G.w : 0, down = V(d * 0.55, -0.55, -0.6);
        const grip = (to, w, fingers, palm, pole = down) => { if (w <= 0) return; if (w < 1) { joint(l.K); to = place[l.E].clone().lerp(to, w); } const r = turn(HAND[x], V(-d, 0, 0), fingers, palm); reach(l, to, pole, Math.min(1, w * 3)); rot[l.E].slerp(r, w); };
        joint(l.A); joint(l.K); joint(l.E);
        const knee = place[B[`shin_${x}`]], hip = place[B[`thigh_${x}`]];
        if (sit > 0) grip(hip.clone().lerp(knee, 0.62).add(V(d * 0.015, 0.1 + 0.02 * L.corpulence + (L.bas.forme === "pantalon" ? 0 : 0.04) + lap, 0)), s, V(-d * 0.15, -0.3, 1), V(0, -1, 0));
        if (wheels && moving > 0) { const a = (metres / 0.3) * 0.8 + 0.6; grip(V((d * 0.29) / k, (0.62 + 0.03 * Math.cos(a)) / k, (0.0 + 0.2 * Math.sin(a)) / k), moving, V(0, -0.7, 0.7), V(-d, 0, 0)); }
        if (stick && x === "R") {
          const a = (metres / (PACE * k)) * 2 * Math.PI, tip = V(-0.3, 0, ((ahead * (1 - s)) / k) + 0.17 + 0.17 * stride * Math.sin(a) + 0.3 * s), top = V(-0.265, 0.86 - 0.12 * s, tip.z - 0.02 - 0.05 * stride * Math.sin(a));
          grip(top.clone().add(V(0.0, 0.055, -0.07)), 1, V(0, -0.5, 1), V(0.2, -1, 0)); stick.position.copy(top); stick.quaternion.setFromUnitVectors(V(0, -1, 0), tip.clone().sub(top).normalize()); stick.scale.y = 1; stick.children[0].scale.y = top.distanceTo(tip);
          continue;
        }
        if (o.holds && x === "R") { if (s < 1) grip(V(-0.25 / k, 0.79 / k, (0.1 + ahead) / k), 1 - s, V(0, -0.35, 1), V(1, 0, 0)); continue; } // where castAt puts what is carried
        if (talk) { const p = d * 1.9; grip(chest([0.2 + 0.05 * Math.sin(t * 1.9 + p), -0.13 + 0.07 * Math.sin(t * 2.6 + p), 0.27 + 0.04 * Math.sin(t * 1.4 + p)], d), (0.55 + 0.35 * Math.sin(t * 0.8 + d)) * (1 - 0.7 * stride) * talk, dir([0.1, 0.15, 1], d), dir([-0.6, 0.7, 0], d)); }
        const g = G && (x === main ? G.a : G.b);
        if (g) { grip(chest(g.p, d).add(V(0, raise, 0)), G.w, dir(g.d, d), dir(g.n, d)); }
      }
      chainFrom(B.head); if (G?.epaules) for (const x of ["L", "R"]) { const e = G.epaules * G.w; for (const c of ["upper_arm", "forearm", "hand"]) place[B[`${c}_${x}`]].y += c === "upper_arm" ? e : e; }
      bones.forEach((x, i) => { x.position.copy(place[i]); x.quaternion.copy(rot[i]); });
      bones[B.head].scale.setScalar(person ? 1 : 1 + Math.max(0, 1.5 - L.taille) * 0.55); // a child has a larger head
      if (chair) for (const w of chair.wheels) w.rotation.x = metres / 0.3;
    }
    /** The bones are a person's from now on, or the drawn body's again: `next` = { rest: the 16 places, front: how far the chest comes }, or null. */
    function frame(next) {
      if (next === person) return;
      person = next; joints = next?.rest ?? rest; limbs = next ? limbsOf(joints) : LIMB; out = next ? Math.max(0, next.front - FRONT) : 0; lap = next?.lap ?? 0;
      lift = next ? next.mouth.y - joints[B.chest].y - MOUTH[0] : 0; reachIn = next ? next.mouth.z - joints[B.chest].z - MOUTH[1] : 0; // a hand sent to the drawn mouth goes to this one
      joints.forEach((r, i) => skeleton.boneInverses[i].makeTranslation(-r.x, -r.y, -r.z));
    }
    wear(kept, own, n);
    return { group, poseAt, wear, frame, get look() { return L; }, dispose() { mesh.geometry.dispose(); skeleton.dispose(); for (const x of [chair?.g, stick]) x?.traverse((y) => y.geometry?.dispose()); group.removeFromParent(); } };
  }
  return { character, dispose() { for (const m of [skin, steel, dark, wood]) m.dispose(); } };
}
