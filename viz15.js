"use strict";
// armbuild — the real reBot Arm B601-DM in 3-D (course `arm`, content/arm/_outline.md section 4).
//
//   ```viz
//   {"type": "armbuild", "scene": "model", "q": [0, -60, -90, 30, 0, 0], "highlight": ["DM-J4340P"]}
//   ```
//
// Every part is drawn from the official assembly STEP (326 parts) with its real colour family and moves
// with its URDF link: tools/arm/step2web.py wrote web/models/b601/{parts.json, mesh.bin, assembly.json} and
// the bundle models/b601/b601.js, which this file loads the first time an armbuild figure is shown (one
// script tag, so it works from file:// and offline) and parses once for every figure on the page.
// Scenes: model, assembly (this file), wiring, torque (viz15b.js). Fields: CONTENT_SPEC.md "armbuild";
// validated by tools/build.mjs; numbers and their sources: review/arm.widget-armbuild.md.
//
// The kinematics and statics (ArmKin) are pure functions of parts.json, so tools/test-arm.mjs checks them in
// node against tools/arm/torque_ref.json (computed with NumPy from the URDF by tools/arm/torque_check.py).
(() => {
  const root = typeof window !== "undefined" ? window : globalThis;
  const G0 = 9.81;
  // ================================================================== small maths (3x3 as rows)
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]), unit = (a) => { const n = norm(a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
  const mm = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const mv = (A, v) => A.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  const tr = (A) => [0, 1, 2].map((j) => [A[0][j], A[1][j], A[2][j]]);
  const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  function rpy(r, p, y) {
    const cr = Math.cos(r), sr = Math.sin(r), cp = Math.cos(p), sp = Math.sin(p), cy = Math.cos(y), sy = Math.sin(y);
    return [[cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr], [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr], [-sp, cp * sr, cp * cr]];
  }
  function axisAngle(a, t) {
    const [x, y, z] = unit(a), c = Math.cos(t), s = Math.sin(t), C = 1 - c;
    return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]];
  }
  const compose = (A, B) => ({ R: mm(A.R, B.R), p: add(mv(A.R, B.p), A.p) });
  const apply = (T, v) => add(mv(T.R, v), T.p);

  // ================================================================== kinematics and statics (pure)
  // parts: the parsed parts.json. q: six joint angles (rad), grip: finger_left travel (m, 0 … 0.05).
  function ArmKin(parts) {
    const joints = parts.joints, arm = ["joint1", "joint2", "joint3", "joint4", "joint5", "joint6"];
    const jByName = Object.fromEntries(joints.map((j) => [j.name, j]));
    const order = []; { const done = new Set(["base_link"]); let left = joints.slice(); while (left.length) { const n = left.length; left = left.filter((j) => { if (!done.has(j.parent)) return true; order.push(j); done.add(j.child); return false; }); if (left.length === n) break; } }
    const fixed = Object.fromEntries(order.map((j) => [j.name, { R: rpy(...j.rpy), p: j.xyz.slice() }]));
    function fk(q, grip = 0) {
      const val = {}; arm.forEach((n, i) => (val[n] = q[i] || 0)); val.finger_left = grip;
      for (const j of order) if (j.mimic) val[j.name] = j.mimic[1] * (val[j.mimic[0]] || 0) + j.mimic[2];
      const T = { base_link: { R: I3, p: [0, 0, 0] } }, J = {};
      for (const j of order) {
        const Tj = compose(T[j.parent], fixed[j.name]), v = val[j.name] || 0;
        J[j.name] = { p: Tj.p, axis: unit(mv(Tj.R, j.axis.some((x) => x) ? j.axis : [0, 0, 1])), type: j.type };
        T[j.child] = j.type === "revolute" ? { R: mm(Tj.R, axisAngle(j.axis, v)), p: Tj.p } : j.type === "prismatic" ? { R: Tj.R, p: add(Tj.p, mv(Tj.R, scl(j.axis, v))) } : Tj;
      }
      return { T, J };
    }
    // links moved by each arm joint (everything downstream of it)
    const below = {};
    for (const n of arm) { const s = new Set([jByName[n].child]); let grow = true; while (grow) { grow = false; for (const j of order) if (s.has(j.parent) && !s.has(j.child)) { s.add(j.child); grow = true; } } below[n] = s; }
    const inertial = parts.inertial;
    const tcp = (K) => K.T.end_link.p; // the URDF end_link origin, between the fingertips
    // linear Jacobian (3 x 6) of a world point attached to `link`
    function jac(K, point, link) {
      return arm.map((n) => (below[n].has(link) ? cross(K.J[n].axis, sub(point, K.J[n].p)) : [0, 0, 0]));
    }
    // Torque each motor supplies to hold the arm still: tau_i = sum over links k after joint i of
    // (a_i x (c_k - o_i)) . (0, 0, m_k g0); a payload of m kg at the TCP adds the same with c = TCP;
    // a force f (N, base frame) that the gripper APPLIES to the world adds a_i x (TCP - o_i) . f  (= J^T f).
    function torques(q, o = {}) {
      const K = fk(q, o.grip || 0), parts_ = {};
      const tg = arm.map((n) => { let t = 0; for (const lk of below[n]) { const I = inertial[lk]; if (!I || !I.mass) continue; const c = apply(K.T[lk], I.com); t += dot(cross(K.J[n].axis, sub(c, K.J[n].p)), [0, 0, I.mass * G0]); } return t; });
      const x = tcp(K), Jt = jac(K, x, "end_link");
      const tp = Jt.map((c) => c[2] * (o.payload || 0) * G0);
      const f = o.force || [0, 0, 0], tf = Jt.map((c) => dot(c, f));
      parts_.gravity = tg; parts_.payload = tp; parts_.force = tf;
      return { tau: tg.map((t, i) => t + tp[i] + tf[i]), parts: parts_, K, tcp: x, J: Jt };
    }
    function com(K) { let m = 0, c = [0, 0, 0]; for (const [lk, I] of Object.entries(inertial)) { if (!I.mass || !K.T[lk]) continue; m += I.mass; c = add(c, scl(apply(K.T[lk], I.com), I.mass)); } return { m, c: scl(c, 1 / m) }; }
    // damped least squares on the TCP position (joint limits respected)
    function ik(q0, target, o = {}) {
      const q = q0.slice(), lam = o.damping ?? 0.02;
      for (let it = 0; it < (o.iters ?? 40); it++) {
        const K = fk(q, o.grip || 0), e = sub(target, tcp(K));
        if (norm(e) < 1e-5) break;
        const J = jac(K, tcp(K), "end_link"); // 6 columns of 3
        const A = [0, 1, 2].map((r) => [0, 1, 2].map((c) => J.reduce((s, col) => s + col[r] * col[c], 0) + (r === c ? lam * lam : 0)));
        const y = solve3(A, e);
        for (let i = 0; i < 6; i++) { const jn = jByName[arm[i]]; q[i] = Math.min(jn.upper, Math.max(jn.lower, q[i] + dot(J[i], y))); }
      }
      return q;
    }
    const limits = arm.map((n) => ({ lo: jByName[n].lower, hi: jByName[n].upper, effort: jByName[n].effort }));
    return { fk, jac, torques, com, ik, tcp, arm, limits, joints: jByName, below };
  }
  function solve3(A, b) {
    const d = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const D = d(A) || 1e-12;
    return [0, 1, 2].map((k) => d(A.map((r, i) => r.map((x, j) => (j === k ? b[i] : x)))) / D);
  }
  // Motor ratings per joint: DM-J4340P on J1–J3, DM-J4310 on J4–J6 (content/arm/_research.md 4.1: rated 9 / 3 N·m,
  // peak 27 / 7 N·m = the URDF effort limits).
  const MOTORS = [["DM-J4340P", 9, 27], ["DM-J4340P", 9, 27], ["DM-J4340P", 9, 27], ["DM-J4310", 3, 7], ["DM-J4310", 3, 7], ["DM-J4310", 3, 7]];
  root.ArmKin = ArmKin; root.ArmKin.MOTORS = MOTORS;
  if (!root.Viz || !root.Viz.g3 || !root.Viz.util || typeof document === "undefined") return;

  // ================================================================== loading and decoding (once per page)
  const { h, math, shell, slider, btn, clamp } = Viz.util;
  const zh = () => (document.documentElement.lang || "").startsWith("zh");
  const L = (en, cn) => (zh() ? cn : en);
  const DEG = 180 / Math.PI;
  let pending = null, MODEL = null;
  Viz.b601Data = (d) => { root.__B601__ = d; if (pending) pending.res(d); };
  function load() {
    if (MODEL) return Promise.resolve(MODEL);
    if (!pending) {
      let res, rej; const pr = new Promise((a, b) => { res = a; rej = b; });
      pending = { pr, res, rej };
      if (root.__B601__) res(root.__B601__);
      else { const s = document.createElement("script"); s.src = "models/b601/b601.js"; s.async = true; s.onerror = () => rej(new Error(L("the model file models/b601/b601.js could not be loaded", "模型文件 models/b601/b601.js 无法加载"))); document.head.append(s); }
      pending.pr = pr.then((d) => (MODEL ||= decode(d)));
    }
    return pending.pr;
  }
  function b64bytes(s) { const bin = atob(s), n = bin.length, u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u; }
  // Normals with creases: faces meeting at a vertex share a normal only if they differ by less than ~38°.
  function crease(pos, idx, cosT = 0.79) {
    const nv = pos.length / 3, nt = idx.length / 3, fn = new Float32Array(nt * 3), fu = new Float32Array(nt * 3);
    for (let t = 0; t < nt; t++) {
      const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1e-30;
      fn[t * 3] = x; fn[t * 3 + 1] = y; fn[t * 3 + 2] = z; fu[t * 3] = x / l; fu[t * 3 + 1] = y / l; fu[t * 3 + 2] = z / l;
    }
    const start = new Uint32Array(nv + 1);
    for (let k = 0; k < idx.length; k++) start[idx[k] + 1]++;
    for (let v = 0; v < nv; v++) start[v + 1] += start[v];
    const fill = start.slice(0, nv), list = new Uint32Array(idx.length);
    for (let k = 0; k < idx.length; k++) list[fill[idx[k]]++] = k; // corner index
    const P = [], N = [], out = new Uint32Array(idx.length);
    for (let v = 0; v < nv; v++) {
      const cl = []; // [rep face, sx, sy, sz, corners…]
      for (let s = start[v]; s < start[v + 1]; s++) {
        const k = list[s], t = (k / 3) | 0;
        let c = null;
        for (const x of cl) if (fu[x.f * 3] * fu[t * 3] + fu[x.f * 3 + 1] * fu[t * 3 + 1] + fu[x.f * 3 + 2] * fu[t * 3 + 2] > cosT) { c = x; break; }
        if (!c) { c = { f: t, s: [0, 0, 0], k: [] }; cl.push(c); }
        c.s[0] += fn[t * 3]; c.s[1] += fn[t * 3 + 1]; c.s[2] += fn[t * 3 + 2]; c.k.push(k);
      }
      for (const c of cl) {
        const id = P.length / 3, l = Math.hypot(...c.s) || 1;
        P.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); N.push(c.s[0] / l, c.s[1] / l, c.s[2] / l);
        for (const k of c.k) out[k] = id;
      }
    }
    return { pos: new Float32Array(P), nor: new Float32Array(N), idx: out };
  }
  function decode(d) {
    const t0 = performance.now(), parts = d.parts, bytes = b64bytes(d.bin), buf = bytes.buffer;
    const meshes = parts.meshes.map((m, mi) => {
      const chunks = [];
      m.chunks.forEach((c, ci) => {
        const q = new Uint16Array(buf, c.v[0], c.v[1] * 3), I = new Uint16Array(buf, c.i[0], c.i[1] * 3), pos = new Float32Array(q.length);
        for (let i = 0; i < q.length; i += 3) for (let k = 0; k < 3; k++) pos[i + k] = (c.q[k] + q[i + k] * c.q[3 + k]) * 0.001;
        // split so that every piece keeps fewer than 65536 vertices after the creases are cut
        const parts_ = [];
        const run = (a, b) => { const r = crease(pos, I.subarray(a * 3, b * 3)); if (r.pos.length / 3 > 65535 && b - a > 1) { const m_ = (a + b) >> 1; run(a, m_); run(m_, b); } else parts_.push(r); };
        run(0, c.i[1]);
        parts_.forEach((r, k) => {
          const key = `b601:${mi}:${ci}:${k}`;
          // shrink to 16-bit indices for the engine (always < 65536 vertices here)
          const idx = new Uint16Array(r.idx);
          Viz.g3.addMesh(key, { pos: r.pos, nor: r.nor, idx });
          let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
          for (let i = 0; i < r.pos.length; i += 3) for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], r.pos[i + j]); hi[j] = Math.max(hi[j], r.pos[i + j]); }
          chunks.push({ key, color: c.color, pos: r.pos, idx, lo, hi });
        });
      });
      let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const c of chunks) for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], c.lo[j]); hi[j] = Math.max(hi[j], c.hi[j]); }
      const ctr = scl(add(lo, hi), 0.5);
      return { name: m.name, piece: m.piece, chunks, ctr, r: norm(sub(hi, ctr)), lo, hi };
    });
    const inst = parts.instances.map((e) => ({ ...e, pieces: e.pieces.map((pc) => ({ mesh: meshes[pc.mesh], link: pc.link, L: { R: [pc.T.slice(0, 3), pc.T.slice(3, 6), pc.T.slice(6, 9)], p: pc.T.slice(9, 12) } })) }));
    const kin = ArmKin(parts);
    // assembly: where each part goes in (group, step, kind) and its insertion direction in its link frame (q = 0)
    const asm = d.assembly, K0 = kin.fk([0, 0, 0, 0, 0, 0], 0), place = {};
    const GK = ["base", "link1", "link2", "link3", "link4", "link5", "link6", "gripper"];
    if (asm) GK.forEach((gk, gi) => asm.groups[gk].steps.forEach((s, si) => {
      for (const [kind, ids] of [["pin", s.pins], ["part", s.parts], ["screw", s.screws]]) for (const id of ids) {
        const e = inst[id], Rl = K0.T[e.pieces[0].link].R;
        place[id] = { g: gk, gi, n: si + 1, kind, dirW: s.insert[id], dirL: mv(tr(Rl), s.insert[id]) };
      }
    }));
    const groupsOf = {}; for (const e of inst) (groupsOf[e.group.toLowerCase()] ||= []).push(e);
    const counts = {}; for (const e of inst) counts[e.name] = (counts[e.name] || 0) + 1;
    console.info(`armbuild: B601-DM decoded in ${(performance.now() - t0).toFixed(0)} ms (${inst.length} parts)`);
    return { parts, meshes, inst, kin, asm, place, GK, groupsOf, counts, palette: parts.palette };
  }

  // ================================================================== drawing the arm
  // Colours: the URDF colour families. Very dark ones are lifted a little so that black parts keep their shape on screen.
  function shade(hex, dark) {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), lum = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    const floor = dark ? 0.2 : 0.12;
    return lum < floor ? c.map((x) => x + (floor - lum)) : c;
  }
  // world pose of every part piece at link poses T, with optional extra offset per instance
  function piecePose(pc, T, off) { const W = compose(T[pc.link], pc.L); return off ? { R: W.R, p: add(W.p, off) } : W; }
  // draw instances; style(e) -> null (hidden) or {alpha, color, onTop, tint}
  function drawArm(g, M, T, style, offset) {
    const dark = document.documentElement.dataset.theme === "dark";
    const out = [];
    for (const e of M.inst) {
      const st = style ? style(e) : {};
      if (!st) continue;
      const off = offset ? offset(e) : null;
      for (const pc of e.pieces) {
        const W = piecePose(pc, T, off);
        const big = pc.mesh.r > 0.012;
        for (const c of pc.mesh.chunks) g.mesh(c.key, W.R, W.p, st.color || shade(M.palette[c.color], dark), { alpha: st.alpha ?? 1, shadow: (st.alpha ?? 1) > 0.9 && big && st.shadow !== false, onTop: st.onTop });
        if (st.tint) for (const c of pc.mesh.chunks) g.mesh(c.key, W.R, W.p, st.tint, { alpha: st.tintAlpha ?? 0.32, onTop: true, shadow: false });
        out.push({ e, pc, W });
      }
    }
    return out;
  }
  // ray pick over drawn pieces: returns {e, t, p} of the nearest hit
  function pick(drawn, ray) {
    let best = null;
    for (const d of drawn) {
      if (d.skip) continue;
      const Rt = tr(d.W.R), o = mv(Rt, sub(ray.o, d.W.p)), v = mv(Rt, ray.d), m = d.pc.mesh;
      const oc = sub(o, m.ctr), b = dot(oc, v), cc = dot(oc, oc) - m.r * m.r;
      if (b * b - cc < 0) continue;
      for (const ch of m.chunks) {
        const P = ch.pos, I = ch.idx;
        for (let t = 0; t < I.length; t += 3) {
          const a = I[t] * 3, b_ = I[t + 1] * 3, c = I[t + 2] * 3;
          const e1 = [P[b_] - P[a], P[b_ + 1] - P[a + 1], P[b_ + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
          const pv = cross(v, e2), det = dot(e1, pv);
          if (Math.abs(det) < 1e-14) continue;
          const tv = [o[0] - P[a], o[1] - P[a + 1], o[2] - P[a + 2]], u = dot(tv, pv) / det;
          if (u < 0 || u > 1) continue;
          const qv = cross(tv, e1), w = dot(v, qv) / det;
          if (w < 0 || u + w > 1) continue;
          const s = dot(e2, qv) / det;
          if (s > 0 && (!best || s < best.t)) best = { e: d.e, t: s, p: add(ray.o, scl(ray.d, s)) };
        }
      }
    }
    return best;
  }
  // camera that shows the box [lo, hi] (world) from yaw / pitch: the smallest distance at which all eight corners
  // fit the view (vertical field 32°, aspect = width / height), with a small margin
  function fit(lo, hi, yaw, pitch, aspect = 1, pts = null) {
    const c = scl(add(lo, hi), 0.5), cp = Math.cos(pitch), dir = [Math.sin(yaw) * cp, -Math.cos(yaw) * cp, Math.sin(pitch)], fwd = scl(dir, -1);
    const right = unit(cross(fwd, [0, 0, 1])), up = cross(right, fwd), tv = Math.tan((16 * Math.PI) / 180), th = tv * aspect;
    let d = 0.1;
    const P = pts || [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]]);
    for (const p of P) { const v = sub(p, c); d = Math.max(d, Math.abs(dot(right, v)) / th - dot(v, fwd), Math.abs(dot(up, v)) / tv - dot(v, fwd)); }
    return { target: c, dist: d * 1.06, yaw, pitch };
  }
  // box of the drawn pieces (world) and the corners of every piece's own box, for fit()
  function bounds(list) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], pts = [];
    for (const { pc, W } of list) { const a = pc.mesh.lo, b = pc.mesh.hi; for (let k = 0; k < 8; k++) { const c = apply(W, [k & 1 ? b[0] : a[0], k & 2 ? b[1] : a[1], k & 4 ? b[2] : a[2]]); pts.push(c); for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], c[j]); hi[j] = Math.max(hi[j], c[j]); } } }
    return { lo, hi, pts };
  }
  const CLASS = { purchased: ["purchased part", "外购件"], cnc: ["CNC aluminium 5052", "CNC 5052 铝"], printed: ["3-D printed", "3D 打印件"] };
  const JNAME = [["J1 base yaw", "J1 底座偏航"], ["J2 shoulder pitch", "J2 肩部俯仰"], ["J3 elbow pitch", "J3 肘部俯仰"], ["J4 wrist pitch", "J4 腕部俯仰"], ["J5 wrist yaw", "J5 腕部偏航"], ["J6 wrist roll", "J6 腕部滚转"]];
  const linkName = (l) => ({ base_link: L("base (fixed)", "底座（固定）"), link1: "link1 (J1)", link2: "link2 (J2)", link3: "link3 (J3)", link4: "link4 (J4)", link5: "link5 (J5)", link6: "link6 (J6)", end_link: L("gripper body (J6)", "夹爪本体（J6）"), finger_left_link: L("left finger", "左手指"), finger_right_link: L("right finger", "右手指"), gripper_gear: L("pinion (motor 7)", "小齿轮（7 号电机）") })[l] || l;
  function partInfo(M, e) {
    const cls = CLASS[e.class] || [e.class, e.class];
    const where = e.group ? `${e.group}/${e.sub.replace(/_/g, " ")}` : "—";
    const lines = [
      `<b>${esc(e.name)}</b> · ${L("STEP group", "STEP 组")} ${esc(where)} · ${L("in this arm", "本机数量")} ×${M.counts[e.name]}`,
      `${L(cls[0], cls[1])}${e.material ? " · " + esc(e.material) : ""}`,
      `${L("BOM", "物料清单")}: ${esc(e.bom)}${e.bom_qty && e.bom_qty !== "—" ? ` (${L("readme qty", "readme 数量")} ${esc(e.bom_qty)})` : ""}`,
      `${L("moves with", "随之运动")}: ${linkName(e.link)}${e.joint ? ` · ${L("drives", "驱动")} ${e.joint === "gripper" ? L("the gripper", "夹爪") : "J" + e.joint.slice(-1)}` : ""}${e.note ? " · " + esc(e.note) : ""}`,
    ];
    const pl = M.place[e.id];
    if (pl) lines.push(`${L("assembly", "装配")}: ${pl.g} ${L("step", "第")} ${pl.n}${L("", " 步")}`);
    return lines.join("<br>");
  }
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

  // ================================================================== shared UI scaffold
  let styled = false;
  function css() {
    if (styled) return; styled = true;
    const st = document.createElement("style");
    st.textContent = `.ab-info{font-size:13.5px;line-height:1.5;margin:6px 0 2px;padding:6px 10px;border-radius:10px;background:var(--bg-2);color:var(--fg)}.ab-info b{color:var(--fg)}
.ab-msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:14px;color:var(--fg-2);pointer-events:none}
.ab-sel{font:inherit;font-size:14px;padding:4px 8px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--fg)}
.ab-steps{font-size:14px;font-weight:650;min-width:4.5em;text-align:center;align-self:center}
.ab-bars{display:grid;grid-template-columns:auto 1fr auto;gap:3px 8px;align-items:center;font-size:13px;margin:6px 0;font-variant-numeric:tabular-nums}
.ab-bar{position:relative;height:14px;border-radius:4px;background:var(--bg-2)}.ab-bar>i{position:absolute;left:0;top:0;bottom:0;border-radius:4px}
.ab-bar>u{position:absolute;top:-2px;bottom:-2px;width:2px}.ab-bus{width:100%;height:auto;display:block;margin:6px 0}`;
    document.head.append(st);
  }
  function makeUI(root_, cfg) {
    css();
    const { stage, ctrls, foot } = shell(root_, cfg);
    const P = Viz.g3.palette();
    const status = h("div", { class: "r3-status" }), info = h("div", { class: "ab-info" }), read = h("div", { class: "r3-read" }), lg = h("div", { class: "viz-legend" }), cap = h("div", { class: "viz-caption" });
    info.style.display = "none";
    foot.append(info, read, lg, cap);
    const ui = {
      P, cfg, stage, ctrls, foot,
      view(o) { const v = Viz.g3.view(stage, { groundSize: 0.7, grid: 0.1, ...o, ...(cfg.view || {}), height: cfg.height || o.height || 420 }); v.wrap.append(status); ui.v = v; root_._abView = v; return v; },
      status(text, kind = "info") { const key = kind + text; if (status._t !== key) { math(status, text || ""); status.className = "r3-status " + kind; status._t = key; } status.style.display = text ? "" : "none"; },
      say(lines) { lines = lines.filter(Boolean); const key = lines.join("\n"); if (read._t === key) return; read._t = key; read.replaceChildren(...lines.map((t) => math(h("div", {}), t))); },
      info(html) { if (!html) { info.style.display = "none"; return; } info.innerHTML = html; info.style.display = ""; },
      caption(t) { math(cap, cfg.caption || t); },
      legend(items) { lg.replaceChildren(...items.map(([col, label]) => h("span", {}, h("i", { style: `background:${col};border-color:${col}` }), math(h("span", { class: "viz-lg" }), label)))); },
      slider(label, o, cb) { const s = slider(label, o, cb); ctrls.append(s); return s; },
      btn(label, cb, cls) { const b = btn(label, cb, cls); ctrls.append(b); return b; },
      toggle(label, on, cb) { const b = btn(label, () => { on = !on; b.classList.toggle("on", on); cb(on); }, "r3-toggle" + (on ? " on" : "")); ctrls.append(b); return b; },
      select(options, value, cb) { const s = h("select", { class: "ab-sel" }, ...options.map(([k, l]) => h("option", { value: k, ...(k === value ? { selected: "" } : {}) }, l))); s.addEventListener("change", () => cb(s.value)); ctrls.append(s); return s; },
    };
    return ui;
  }
  // tap (or mouse hover) on the 3-D view: cb(ray, kind)
  function onPick(view, cb) {
    const cv = view.wrap.querySelector("canvas");
    let down = null, raf = 0;
    const xy = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
    cv.addEventListener("pointerup", (e) => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) cb(view.ray(...xy(e)), "tap"); down = null; });
    cv.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse" || e.buttons) return;
      const p = xy(e); if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; cb(view.ray(...p), "hover"); });
    });
    cv.addEventListener("pointerleave", () => cb(null, "leave"));
  }
  const SCENES = {};
  const ArmBuild = { SCENES, load, drawArm, pick, fit, bounds, makeUI, onPick, partInfo, shade, L, zh, kin: ArmKin, MOTORS, JNAME, linkName, esc, math: { add, sub, scl, dot, cross, norm, unit, mm, mv, tr, compose, apply, axisAngle } };
  Viz.armbuild = ArmBuild;

  Viz.register("armbuild", (el, cfg) => {
    if (!Viz.g3.ok) { const { stage } = shell(el, cfg); stage.append(h("div", { class: "viz-caption" }, L("This 3-D figure needs WebGL, which is not available on this device.", "这个 3D 图需要 WebGL，这台设备不支持。"))); return; }
    const fn = SCENES[cfg.scene];
    if (!fn) throw new Error(`unknown scene "${cfg.scene}"`);
    const ui = makeUI(el, cfg);
    const wait = h("div", { class: "ab-msg" }, L("loading the B601-DM model …", "正在加载 B601-DM 模型 …"));
    ui.stage.style.position = "relative"; ui.stage.style.minHeight = (cfg.height || 420) + "px"; ui.stage.append(wait);
    load().then((M) => { wait.remove(); ui.stage.style.minHeight = ""; fn(ui, cfg, M); }).catch((e) => { wait.textContent = "⚠ " + e.message; console.error(e); });
  });

  // common pieces of the joint read-outs
  ArmBuild.aspect = (ui, cfg) => Math.max(0.6, (ui.stage.clientWidth || 600) / (cfg.height || 420));
  const qDeg = (cfg, K) => { const q = Array.isArray(cfg.q) && cfg.q.length === 6 ? cfg.q.map((x) => +x || 0) : [0, 0, 0, 0, 0, 0]; return q.map((x, i) => clamp(x / DEG, K.limits[i].lo, K.limits[i].hi)); };
  ArmBuild.qDeg = qDeg;
  // joint sliders J1…J6 (degrees, the URDF limits)
  ArmBuild.jointSliders = (ui, K, q, cb) => K.limits.map((lim, i) => ui.slider(`J${i + 1} (°)`, { min: Math.round(lim.lo * DEG), max: Math.round(lim.hi * DEG), step: 1, value: Math.round(q[i] * DEG) }, (v) => { q[i] = v / DEG; cb(i); }));
  // joint axes with names and the positive sense of rotation
  ArmBuild.drawJoints = (g, K, Kq, o = {}) => {
    const col = o.color || "#0056d2";
    K.arm.forEach((n, i) => {
      const J = Kq.J[n], a = J.axis, half = i < 3 ? 0.055 : 0.042;
      g.line(sub(J.p, scl(a, half)), add(J.p, scl(a, half)), col, { w: 2.5, onTop: true });
      g.arrow(add(J.p, scl(a, half * 0.6)), add(J.p, scl(a, half * 1.25)), col, { w: 4, onTop: true });
      g.turn(add(J.p, scl(a, half * 0.9)), a, i < 3 ? 0.026 : 0.02, 1, col, { w: 2, onTop: true, sweep: 1.3 * Math.PI });
      g.label(add(J.p, scl(a, half * 1.3)), o.long ? L(JNAME[i][0], JNAME[i][1]) : `J${i + 1}`, { color: col, small: true, bg: true });
    });
  };

  // ================================================================== scene: model
  // The whole arm at pose q: every part from the CAD in its colour; joint axes, link frames, an exploded view,
  // one group at a time, parts highlighted by STEP name. Tap (or hover) a part for its name, BOM line, material.
  SCENES.model = (ui, cfg, M) => {
    const K = M.kin, P = ui.P, q = qDeg(cfg, K);
    const S = { q, grip: clamp((+cfg.grip || 0) / 1000, 0, 0.05), explode: clamp(+cfg.explode || 0, 0, 1), group: M.GK.includes(cfg.group) ? cfg.group : "all", joints: cfg.joints == null ? true : !!cfg.joints, frames: !!cfg.frames, hi: new Set(Array.isArray(cfg.highlight) ? cfg.highlight : cfg.highlight ? [cfg.highlight] : []), sel: null, hover: null };
    const HI = "#d6336c";
    const isHi = (e) => S.hi.size && (S.hi.has(e.name) || S.hi.has("#" + e.id)) && (S.group === "all" || e.group.toLowerCase() === S.group);
    const inGroup = (e) => S.group === "all" || e.group.toLowerCase() === S.group;
    let drawn = [];
    const style = (e) => {
      const sel = S.sel === e || S.hover === e;
      if (S.hi.size) return isHi(e) ? { tint: sel ? HI : null } : { alpha: 0.16, color: P.ghost, shadow: false, tint: sel ? HI : null };
      if (!inGroup(e)) return { alpha: 0.16, color: P.ghost, shadow: false, tint: sel ? HI : null };
      return { tint: sel ? HI : null };
    };
    // exploded view: every part backs out along its own insertion direction (assembly.json), later steps farther
    const offset = (e) => {
      if (S.explode <= 0) return null;
      const pl = M.place[e.id]; if (!pl) return null;
      const T = cur.T[e.pieces[0].link], d = mv(T.R, pl.dirL), fast = pl.kind !== "part";
      return scl(d, -S.explode * (fast ? 0.035 : 0.05 + 0.012 * pl.n + 0.03 * pl.gi));
    };
    let cur = K.fk(S.q, S.grip);
    const first = drawArm({ mesh() {} }, M, cur.T, (e) => (inGroup(e) ? {} : null), offset); // frame the exploded parts too
    const bb = bounds(first);
    const cam0 = fit(bb.lo, bb.hi, cfg.view?.yaw ?? 0.62, cfg.view?.pitch ?? 0.36, ArmBuild.aspect(ui, cfg), bb.pts);
    const view = ui.view({ height: 420, ...cam0, draw(g) {
      cur = K.fk(S.q, S.grip);
      drawn = drawArm(g, M, cur.T, style, offset);
      for (const d of drawn) d.skip = (S.hi.size && !isHi(d.e)) || (!S.hi.size && !inGroup(d.e));
      if (S.joints) ArmBuild.drawJoints(g, K, cur);
      if (S.frames) for (const [ln, T] of Object.entries(cur.T)) if (/^(base_link|link\d|end_link)$/.test(ln)) g.frame(T.p, T.R, 0.035, { w: 2, onTop: true, name: ln === "end_link" ? "end" : ln.replace("_link", "") });
      // names of the highlighted parts, one label per distinct name
      if (S.hi.size) { const seen = new Set(); for (const d of drawn) if (isHi(d.e) && !seen.has(d.e.joint ? d.e.id : d.e.name + d.e.group)) { seen.add(d.e.joint ? d.e.id : d.e.name + d.e.group); g.label(apply(d.W, d.pc.mesh.ctr), d.e.name + (d.e.joint && d.e.joint !== "gripper" ? ` (J${d.e.joint.slice(-1)})` : d.e.joint ? L(" (gripper)", "（夹爪）") : ""), { color: HI, small: true, bg: true, dy: -14 }); } }
      const pickd = S.sel || S.hover;
      if (pickd && !S.hi.size) { const d = drawn.find((x) => x.e === pickd); if (d) g.label(apply(d.W, d.pc.mesh.ctr), pickd.name, { color: HI, small: true, bg: true, dy: -14 }); }
      readout();
    } });
    onPick(view, (ray, kind) => {
      if (kind === "leave") { if (S.hover) { S.hover = null; view.redraw(); } return; }
      const hit = pick(drawn, ray), e = hit ? hit.e : null;
      if (kind === "hover") { if (S.hover !== e) { S.hover = e; view.redraw(); } }
      else { S.sel = e === S.sel ? null : e; view.redraw(); }
      const show = S.sel || S.hover;
      ui.info(show ? partInfo(M, show) : null);
    });
    function readout() {
      const t = K.tcp(cur), nHi = M.inst.filter(isHi), names = [...new Set(nHi.map((e) => e.name))];
      if (S.hi.size) ui.status(names.length ? L(`highlighted: ${names.map((n) => `${n} ×${nHi.filter((e) => e.name === n).length}`).join(", ")}`, `高亮：${names.map((n) => `${n} ×${nHi.filter((e) => e.name === n).length}`).join("，")}`) : L("no part with that name in this group", "这个组里没有这个名字的零件"), names.length ? "ok" : "warn");
      else if (S.group !== "all") ui.status(L(`STEP group ${M.asm.groups[S.group].name}: ${M.groupsOf[S.group].length} parts`, `STEP 组 ${M.asm.groups[S.group].name}：${M.groupsOf[S.group].length} 个零件`), "info");
      else ui.status(L("the B601-DM from its official CAD: 326 parts, 7 motors — tap a part", "按官方 CAD 绘制的 B601-DM：326 个零件、7 个电机——点一个零件看名字"), "info");
      const motors = nHi.filter((e) => e.joint).map((e) => (e.joint === "gripper" ? L("gripper", "夹爪") : "J" + e.joint.slice(-1)));
      ui.say([
        L(`pose: ${S.q.map((x, i) => `$q_${i + 1} = ${Math.round(x * DEG)}°$`).join(", ")}${S.grip ? `, each finger ${(S.grip * 1000).toFixed(0)} mm open` : ""} (URDF zero = all 0°, the folded pose of the CAD)`, `姿态：${S.q.map((x, i) => `$q_${i + 1} = ${Math.round(x * DEG)}°$`).join("，")}${S.grip ? `，每根手指张开 ${(S.grip * 1000).toFixed(0)} mm` : ""}（URDF 零位 = 全 0°，即 CAD 中的折叠姿态）`),
        L(`gripper point (URDF end_link): $x = (${t.map((v) => v.toFixed(3)).join(", ")})$ m from the base`, `夹爪点（URDF end_link）：距底座 $x = (${t.map((v) => v.toFixed(3)).join(", ")})$ m`),
        motors.length ? L(`highlighted motors drive: ${motors.join(", ")}`, `高亮的电机驱动：${motors.join("，")}`) : null,
      ]);
    }
    const sl = ArmBuild.jointSliders(ui, K, S.q, () => view.redraw());
    ui.slider(L("finger travel (mm)", "手指行程 (mm)"), { min: 0, max: 50, step: 1, value: S.grip * 1000 }, (v) => { S.grip = v / 1000; view.redraw(); });
    ui.slider(L("explode", "爆炸视图"), { min: 0, max: 1, step: 0.05, value: S.explode }, (v) => { S.explode = v; view.redraw(); });
    ui.select([["all", L("all groups", "全部组")], ...M.GK.map((k) => [k, M.asm.groups[k].name])], S.group, (v) => { S.group = v; S.sel = null; ui.info(null); const b2 = bounds(drawArm({ mesh() {} }, M, K.fk(S.q, S.grip).T, (e) => (inGroup(e) ? {} : null))); view.setView(fit(b2.lo, b2.hi, view.cam.yaw, view.cam.pitch, ArmBuild.aspect(ui, cfg), b2.pts)); });
    ui.toggle(L("joint axes", "关节轴"), S.joints, (on) => { S.joints = on; view.redraw(); });
    ui.toggle(L("link frames", "连杆坐标系"), S.frames, (on) => { S.frames = on; view.redraw(); });
    ui.btn(L("zero pose", "零位"), () => { S.q.fill(0); sl.forEach((s) => s.set(0)); view.redraw(); });
    const dark = document.documentElement.dataset.theme === "dark", sw = (k) => `rgb(${shade(M.palette[k], dark).map((x) => Math.round(255 * x))})`;
    ui.legend([[sw("seeed_yellow"), L("Seeed green: printed PLA covers", "Seeed 绿：PLA 打印盖板")], [sw("anodized_grey"), L("anodised 5052 aluminium (CNC)", "阳极氧化 5052 铝（CNC）")], [sw("matte_black"), L("black: motors, ABS prints", "黑色：电机、ABS 打印件")], [sw("hardware_black"), L("screws and pins", "螺丝和销")], ...(S.joints ? [["#0056d2", L("joint axis, arrow = positive turn", "关节轴，箭头 = 正方向")]] : []), ...(S.hi.size ? [[HI, L("highlighted / tapped", "高亮 / 选中")]] : [])]);
    ui.caption(L("Do: drag to orbit, move the joint sliders, tap a part (hover with a mouse) to read its STEP name, quantity, material and BOM line. Notice: each motor sits on one joint axis and its output flange turns with the next link; colours are the colour families of the official URDF meshes.",
      "操作：拖动旋转视角，拖关节滑块，点一个零件（用鼠标可悬停）查看 STEP 名称、数量、材料和物料清单。观察：每个电机都正好坐在一根关节轴上，输出法兰随下一节连杆转动；颜色取自官方 URDF 网格的颜色分组。"));
  };

  // ================================================================== scene: assembly
  // One STEP group, step by step (web/models/b601/assembly.json): the parts of the step fly in along their
  // insertion direction, pins first and screws last; parts already mounted are solid, earlier groups faint,
  // later steps hidden. The order is derived (no official text exists) and says so.
  SCENES.assembly = (ui, cfg, M) => {
    const K = M.kin, P = ui.P, A = M.asm;
    const S = { g: M.GK.includes(cfg.group) ? cfg.group : "base", n: 1, t: 1, play: false, sel: null };
    const steps = () => A.groups[S.g].steps;
    S.n = clamp(Math.round(+cfg.step || 1), 1, steps().length);
    const T0 = K.fk([0, 0, 0, 0, 0, 0], 0).T, HI = P.target;
    const order = (pl) => pl.gi * 100 + pl.n;
    const cur = () => order({ gi: M.GK.indexOf(S.g), n: S.n });
    const ease = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
    // timing inside a step: pins 0–0.35, parts 0.25–0.75, screws 0.6–1
    const win = { pin: [0, 0.35], part: [0.25, 0.75], screw: [0.6, 1] };
    const style = (e) => {
      const pl = M.place[e.id]; if (!pl) return null;
      const o = order(pl), c = cur();
      if (o > c) return null;
      if (o === c) return { tint: S.sel === e ? HI : null };
      if (pl.g !== S.g) return { alpha: 0.2, color: P.ghost, shadow: false };
      return { tint: S.sel === e ? HI : null };
    };
    const D = { part: 0.09, pin: 0.05, screw: 0.045 };
    const along = (e) => { const pl = M.place[e.id]; if (!pl || order(pl) !== cur()) return 0; const w = win[pl.kind]; return D[pl.kind] * (1 - ease((S.t - w[0]) / (w[1] - w[0]))); };
    const offset = (e) => { const a = along(e); if (!a) return null; return scl(M.place[e.id].dirW, -a); };
    let drawn = [];
    const frameGroup = () => { const lst = drawArm({ mesh() {} }, M, T0, (e) => { const pl = M.place[e.id]; return pl && pl.g === S.g ? {} : null; }); const b = bounds(lst); return fit(b.lo, b.hi, view ? view.cam.yaw : (cfg.view?.yaw ?? 0.62), view ? view.cam.pitch : (cfg.view?.pitch ?? 0.42), ArmBuild.aspect(ui, cfg), b.pts); };
    let view = null;
    view = ui.view({ height: 440, ...frameGroup(), draw(g, dt) {
      if (S.t < 1) { S.t = Math.min(1, S.t + dt / 2.2); if (S.t >= 1 && S.play) { if (S.n < steps().length) { S.n++; S.t = 0; } else S.play = false; } }
      if (S.t >= 1 && !S.play) view.animate(false);
      drawn = drawArm(g, M, T0, style, offset);
      for (const d of drawn) d.skip = M.place[d.e.id].g !== S.g;
      // insertion paths of this step's parts (dashed) and their names
      const st = steps()[S.n - 1], seen = new Set();
      for (const d of drawn) {
        const pl = M.place[d.e.id]; if (order(pl) !== cur()) continue;
        const c = apply(d.W, d.pc.mesh.ctr), a = along(d.e);
        if (a > 0.002) g.line(c, add(c, scl(pl.dirW, a)), HI, { w: 1.5, dash: 0.006, onTop: true });
        // after landing: a short arrow shows the direction it went in (parts and pins; one per screw size)
        else if (pl.kind !== "screw" || !seen.has("s:" + d.e.name)) { if (pl.kind === "screw") seen.add("s:" + d.e.name); const L0 = pl.kind === "part" ? 0.05 : 0.025; g.arrow(sub(c, scl(pl.dirW, L0 + 0.012)), sub(c, scl(pl.dirW, 0.012)), HI, { r: pl.kind === "part" ? 0.0014 : 0.0009, onTop: true }); }
        // one label per part name (two racks: "02_Rack ×2")
        if (pl.kind === "part" && !seen.has("n:" + d.e.name)) { seen.add("n:" + d.e.name); const k = st.parts.filter((id) => M.inst[id].name === d.e.name).length; g.label(c, d.e.name + (k > 1 ? ` ×${k}` : ""), { color: HI, small: true, bg: true, dy: -14 }); }
      }
      if (!st.parts.length && st.screws.length) { const d = drawn.find((x) => x.e.id === st.screws[0]); if (d) g.label(apply(d.W, d.pc.mesh.ctr), `${d.e.name} ×${st.screws.length}`, { color: HI, small: true, bg: true, dy: -14 }); }
      readout();
    } });
    onPick(view, (ray, kind) => {
      if (kind !== "tap") return;
      const hit = pick(drawn.filter((d) => !d.skip), ray); S.sel = hit && hit.e !== S.sel ? hit.e : null;
      ui.info(S.sel ? partInfo(M, S.sel) : null); view.redraw();
    });
    const go = (n, anim = true) => { S.n = clamp(n, 1, steps().length); S.t = anim ? 0 : 1; S.sel = null; ui.info(null); count.textContent = `${S.n} / ${steps().length}`; if (anim) view.animate(true); else view.redraw(); };
    function readout() {
      const st = steps()[S.n - 1];
      ui.status(`${A.groups[S.g].name} · ${L("step", "第")} ${S.n}${L("", " 步")} / ${steps().length}: ${L(st.title.en, st.title.zh)}`, "info");
      const cnt = new Map(); for (const id of st.parts) { const e = M.inst[id], k = e.name + "|" + e.group; cnt.set(k, (cnt.get(k) || 0) + 1); }
      const partNames = [...cnt].map(([k, n]) => { const [name, grp] = k.split("|"); return name + (n > 1 ? ` ×${n}` : "") + (grp.toLowerCase() !== S.g ? L(` (group ${grp})`, `（${grp} 组）`) : ""); });
      const fast = st.fasteners.map((f) => `${f.name} ×${f.count}${f.groups.length === 1 && f.groups[0].toLowerCase() !== S.g ? L(` (group ${f.groups[0]})`, `（${f.groups[0]} 组）`) : ""}`);
      ui.say([
        partNames.length ? L(`parts: ${partNames.join(", ")}`, `零件：${partNames.join("，")}`) : L("parts: none (screws only)", "零件：无（只拧螺丝）"),
        fast.length ? L(`pins and screws: ${fast.join(", ")}`, `销和螺丝：${fast.join("，")}`) : L("pins and screws: none in this step", "销和螺丝：这一步没有"),
        L(st.tip.en, st.tip.zh),
        L("order derived from the CAD (the official procedure is a video, no step list); insertion directions computed from the geometry", "顺序由 CAD 推导（官方只有视频，没有文字步骤）；装入方向由几何计算"),
      ]);
    }
    ui.select(M.GK.map((k) => [k, `${A.groups[k].name} (${A.groups[k].steps.length} ${L("steps", "步")})`]), S.g, (v) => { S.g = v; S.play = false; view.setView(frameGroup(), true); go(1); });
    ui.btn("◀", () => { S.play = false; go(S.n - 1); });
    const count = h("span", { class: "ab-steps" }, `${S.n} / ${steps().length}`); ui.ctrls.append(count);
    ui.btn("▶", () => { S.play = false; go(S.n + 1); });
    ui.btn(L("▶ play group", "▶ 播放本组"), () => { S.play = true; go(1); }, "primary");
    ui.btn(L("replay step", "重放本步"), () => { S.play = false; go(S.n); });
    ui.legend([[HI, L("this step: flies in along its insertion path (dashed)", "本步：沿装入路径（虚线）飞入")], [P.ghost, L("earlier groups (faint)", "之前的组（淡）")], ["#888", L("mounted in earlier steps (solid)", "之前步骤已装（实体）")]]);
    ui.caption(L("Do: pick a group, step with ◀ ▶ or play the group; tap a part to read its name. Notice: pins go in before the part they align, screws last; the parts of later steps are not drawn yet. The rules from the official guide: IDs and zero on the bench first, lowest screwdriver torque, thread-lock every joint.",
      "操作：选一个组，用 ◀ ▶ 逐步看或播放整组；点零件看名字。观察：定位销先于它对准的零件装入，螺丝最后；后面步骤的零件还没画出来。官方指南的规则：先在台面上写 ID、设零位，电动螺丝刀用最低扭矩，每个关节的螺丝都要防松。"));
    go(S.n, !!cfg.autoplay);
  };
})();
