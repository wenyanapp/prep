"use strict";
// Course `arm` (PLAN R20) figures, part 1: `canbus` (the CAN bus of the reBot Arm B601-DM in 2-D)
// and `impedance` (MIT-mode joint impedance, Cartesian impedance, admittance, teleoperation as live
// 2-D physics). The 3-D joint motor (`motor`) is in viz16b.js. Fields: CONTENT_SPEC.md "motor,
// canbus, impedance"; validated by tools/build.mjs; numbers and their sources:
// review/arm.widget-motor-canbus-impedance.md.
//
// The physics and the protocol arithmetic sit in ArmPhys (pure functions, no DOM), so that
// tools/test-arm16.mjs can check them in node against the Python protocol code and the
// analytic stability limits. Everything drawn comes out of these functions; nothing is faked.
(() => {
  // ================================================================== pure physics and protocol
  const ArmPhys = (() => {
    const G0 = 9.81;
    // ---------------------------------------------------------- Damiao MIT protocol
    // sources/arm/DM_Control_Python/DM_CAN.py: Limit_Param (PMAX, VMAX, TMAX) per motor type,
    // controlMIT (kp 0–500, kd 0–5, 16/12/12/12/12 bits), __process_packet (feedback).
    const LIMITS = { "4310": { pmax: 12.5, vmax: 30, tmax: 10 }, "4340P": { pmax: 12.5, vmax: 8, tmax: 28 } };
    const KP_MAX = 500, KD_MAX = 5;
    // float_to_uint: (x − min)/(max − min)·(2^bits − 1), truncated toward zero like np.uint16().
    // The Python LIMIT_MIN_MAX does not clamp (it rebinds a local); we clamp so a value outside
    // the range cannot wrap around. Inside the range both give the same integer.
    const floatToUint = (x, lo, hi, bits) => Math.trunc(((Math.min(hi, Math.max(lo, x)) - lo) / (hi - lo)) * ((1 << bits) - 1));
    // uint_to_float: u/(2^bits − 1)·(max − min) + min, returned as float32 like np.float32()
    const uintToFloat = (u, lo, hi, bits) => Math.fround((u / ((1 << bits) - 1)) * (hi - lo) + lo);
    function packMIT(model, c) {
      const L = LIMITS[model];
      const u = { q: floatToUint(c.q, -L.pmax, L.pmax, 16), dq: floatToUint(c.dq, -L.vmax, L.vmax, 12), kp: floatToUint(c.kp, 0, KP_MAX, 12), kd: floatToUint(c.kd, 0, KD_MAX, 12), tau: floatToUint(c.tau, -L.tmax, L.tmax, 12) };
      const b = [(u.q >> 8) & 0xff, u.q & 0xff, u.dq >> 4, ((u.dq & 0xf) << 4) | ((u.kp >> 8) & 0xf), u.kp & 0xff, u.kd >> 4, ((u.kd & 0xf) << 4) | ((u.tau >> 8) & 0xf), u.tau & 0xff];
      return { u, bytes: b };
    }
    // what the driver reads back out of the 8 bytes (the inverse mapping)
    function unpackMIT(model, b) {
      const L = LIMITS[model];
      const u = { q: (b[0] << 8) | b[1], dq: (b[2] << 4) | (b[3] >> 4), kp: ((b[3] & 0xf) << 8) | b[4], kd: (b[5] << 4) | (b[6] >> 4), tau: ((b[6] & 0xf) << 8) | b[7] };
      return { u, q: uintToFloat(u.q, -L.pmax, L.pmax, 16), dq: uintToFloat(u.dq, -L.vmax, L.vmax, 12), kp: uintToFloat(u.kp, 0, KP_MAX, 12), kd: uintToFloat(u.kd, 0, KD_MAX, 12), tau: uintToFloat(u.tau, -L.tmax, L.tmax, 12) };
    }
    // feedback frame (manual: D0 = ID | ERR<<4, POS 16, VEL 12, T 12, T_MOS, T_Rotor)
    function packFeedback(model, f) {
      const L = LIMITS[model];
      const q = floatToUint(f.q, -L.pmax, L.pmax, 16), dq = floatToUint(f.dq, -L.vmax, L.vmax, 12), t = floatToUint(f.tau, -L.tmax, L.tmax, 12);
      return [((f.err & 0xf) << 4) | (f.id & 0xf), (q >> 8) & 0xff, q & 0xff, dq >> 4, ((dq & 0xf) << 4) | ((t >> 8) & 0xf), t & 0xff, f.tmos & 0xff, f.trot & 0xff];
    }
    function unpackFeedback(model, b) {
      const L = LIMITS[model];
      const q = (b[1] << 8) | b[2], dq = (b[3] << 4) | (b[4] >> 4), t = ((b[4] & 0xf) << 8) | b[5];
      return { id: b[0] & 0xf, err: b[0] >> 4, u: { q, dq, tau: t }, q: uintToFloat(q, -L.pmax, L.pmax, 16), dq: uintToFloat(dq, -L.vmax, L.vmax, 12), tau: uintToFloat(t, -L.tmax, L.tmax, 12), tmos: b[6], trot: b[7] };
    }
    // ---------------------------------------------------------- classic CAN 2.0A data frame
    // CRC-15/CAN, polynomial x^15+x^14+x^10+x^8+x^7+x^4+x^3+1 (0x4599), over SOF … data.
    function crc15(bits) { let crc = 0; for (const b of bits) { const nx = b ^ ((crc >> 14) & 1); crc = (crc << 1) & 0x7fff; if (nx) crc ^= 0x4599; } return crc; }
    // the frame as transmitted, before bit stuffing: [{b, f}] with f the field name
    function frameBits(id, data) {
      const out = [], push = (v, n, f) => { for (let i = n - 1; i >= 0; i--) out.push({ b: (v >> i) & 1, f }); };
      push(0, 1, "SOF"); push(id, 11, "ID"); push(0, 1, "RTR"); push(0, 1, "IDE"); push(0, 1, "r0"); push(data.length, 4, "DLC");
      data.forEach((d, i) => push(d, 8, "D" + i));
      push(crc15(out.map((x) => x.b)), 15, "CRC");
      push(1, 1, "CRC del"); push(0, 1, "ACK"); push(1, 1, "ACK del"); push(0x7f, 7, "EOF"); // ACK: dominant, written by the receivers
      return out;
    }
    const STUFFED = (f) => f !== "CRC del" && f !== "ACK" && f !== "ACK del" && f !== "EOF";
    // bit stuffing: after five equal bits (SOF … CRC) the sender inserts one opposite bit
    function stuff(bits) {
      const out = [];
      let last = -1, run = 0;
      for (const x of bits) {
        out.push(x);
        if (!STUFFED(x.f)) continue;
        if (x.b === last) run++; else { last = x.b; run = 1; }
        if (run === 5) { out.push({ b: 1 - x.b, f: x.f, stuff: true }); last = 1 - x.b; run = 1; }
      }
      return out;
    }
    // bits on the wire for a base frame with n data bytes, plus the 3-bit interframe space:
    // nominal 44 + 8n + 3; worst-case stuffing adds ⌊(34 + 8n − 1)/4⌋ (Davis et al. 2007)
    const frameBitsNominal = (n = 8) => 44 + 8 * n + 3;
    const frameBitsWorst = (n = 8) => frameBitsNominal(n) + Math.floor((34 + 8 * n - 1) / 4);
    // one command and one reply per motor per cycle
    function busLoad(motors, rateHz, bitrate, n = 8) {
      const frames = 2 * motors, nom = frames * frameBitsNominal(n), worst = frames * frameBitsWorst(n);
      return { frames, bitsNom: nom, bitsWorst: worst, loadNom: (nom * rateHz) / bitrate, loadWorst: (worst * rateHz) / bitrate, period: 1 / rateHz, busyNom: nom / bitrate, busyWorst: worst / bitrate };
    }
    // ---------------------------------------------------------- the B601 links (URDF)
    // sources/arm/reBot-DevArm/Rebot_Arm_description/DM/urdf/ReBot_Arm_DM.urdf, composed with
    // the wrist joints at zero (computation in the review log):
    //  · J3 load = link3 … gripper: m 2.6046 kg, COM 0.2881 m from the J3 axis, I about J3 0.26152 kg·m²
    //  · link2 (upper arm): m 1.3266 kg, COM 0.1323 m from J2, I_c 0.012814 kg·m², J2→J3 0.264 m
    //  · link3 (forearm): m 0.8353 kg, COM 0.1324 m from J3 (0.1298 m along J3→J4), I_c 0.006482 kg·m²,
    //    J3→J4 0.2485 m in the plane of motion (URDF offset 0.2426 m along, 0.054 m across)
    //  · wrist + gripper (link4 … fingers) 1.769 kg
    const B601 = { j3: { m: 2.6046, lc: 0.2881, I: 0.26152, reach: 0.507 }, l1: 0.264, l2: 0.2485, m1: 1.3266, lc1: 0.1323, I1: 0.012814, m2: 0.8353, lc2: 0.1298, I2: 0.006482, mw: 1.769 };
    // DM-J4340P (manual + Damiao table, research §4.1): 40:1, rotor inertia 2.0e-5 kg·m², peak 27 N·m
    const J4340P = { N: 40, Jr: 2.0e-5, peak: 27, rated: 9 };
    const jointInertia = () => B601.j3.I + J4340P.N * J4340P.N * J4340P.Jr; // link + reflected rotor
    // ---------------------------------------------------------- one joint under the MIT law
    // q from the horizontal (up +), gravity torque −m g l_c cos q. The law is evaluated every T
    // seconds from the sampled state (optionally `delay` samples old) and held (zero-order hold);
    // the plant is integrated with RK4 at a step h ≤ 0.25 ms that divides T.
    function makeJoint(p) {
      const S = { q: p.q0 ?? 0, dq: 0, t: 0, tau: 0, k: 0, tNext: 0, hist: [], clipped: false, tauRaw: 0 };
      const J = p.J ?? jointInertia(), mgl = (p.m ?? B601.j3.m) * G0 * (p.lc ?? B601.j3.lc);
      const grav = (q) => (p.gravity === false ? 0 : -mgl * Math.cos(q));
      S.J = J; S.mgl = mgl; S.grav = grav;
      function control() {
        const T = 1 / p.rate, d = Math.max(0, Math.round(p.delaySteps || 0));
        S.hist.push([p.qStep ? Math.round(S.q / p.qStep) * p.qStep : S.q, S.dq]); // optional encoder quantisation
        if (S.hist.length > d + 1) S.hist.shift();
        const [qm, dqm] = S.hist[0];
        const tff = (p.tff || 0) + (p.gravComp ? mgl * Math.cos(qm) : 0);
        const raw = p.kp * (p.qd - qm) + p.kd * ((p.dqd || 0) - dqm) + tff;
        S.tauRaw = raw;
        S.tau = Math.max(-p.tauMax, Math.min(p.tauMax, raw));
        S.clipped = S.tau !== raw;
        S.tNext += T;
      }
      const f = (q, dq, ext) => (S.tau + ext + grav(q) - (p.b || 0) * dq) / J;
      function step(dt, ext = 0) {
        const T = 1 / p.rate, h = T / Math.ceil(T / (p.hMax || 2.5e-4));
        let left = dt;
        while (left > 1e-12) {
          if (S.t >= S.tNext - 1e-12) control();
          const hh = Math.min(h, left, S.tNext - S.t);
          const { q, dq } = S;
          const k1q = dq, k1v = f(q, dq, ext);
          const k2q = dq + 0.5 * hh * k1v, k2v = f(q + 0.5 * hh * k1q, k2q, ext);
          const k3q = dq + 0.5 * hh * k2v, k3v = f(q + 0.5 * hh * k2q, k3q, ext);
          const k4q = dq + hh * k3v, k4v = f(q + hh * k3q, k4q, ext);
          S.q += (hh / 6) * (k1q + 2 * k2q + 2 * k3q + k4q);
          S.dq += (hh / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
          S.t += hh; left -= hh;
        }
      }
      S.step = step; S.p = p;
      return S;
    }
    // ---------------------------------------------------------- discrete-time stability of the sampled PD
    // Double integrator J q̈ = τ, τ_k = −K_p q_{k−m} − K_d q̇_{k−m} held for T: characteristic polynomial
    // z^m (z − 1)² + a (z + 1) + b (z − 1), a = K_p T²/(2J), b = K_d T/J. With m = 0 it is stable iff
    // K_p T/2 < K_d < 2J/T.
    function polyRoots(c) { // c[0] z^n + … + c[n], Durand–Kerner
      const n = c.length - 1, a = c.map((x) => x / c[0]);
      let r = Array.from({ length: n }, (_, k) => [0.4 * Math.cos(0.9 + (2 * Math.PI * k) / n) + 0.05, 0.9 * Math.sin(0.9 + (2 * Math.PI * k) / n)]);
      const mul = (x, y) => [x[0] * y[0] - x[1] * y[1], x[0] * y[1] + x[1] * y[0]];
      const div = (x, y) => { const d = y[0] * y[0] + y[1] * y[1] || 1e-300; return [(x[0] * y[0] + x[1] * y[1]) / d, (x[1] * y[0] - x[0] * y[1]) / d]; };
      for (let it = 0; it < 500; it++) {
        let moved = 0;
        r = r.map((z, i) => {
          let p = [1, 0];
          for (let k = 1; k <= n; k++) p = [p[0] * z[0] - p[1] * z[1] + a[k], p[0] * z[1] + p[1] * z[0]];
          let den = [1, 0];
          r.forEach((w, j) => { if (j !== i) den = mul(den, [z[0] - w[0], z[1] - w[1]]); });
          const dz = div(p, den);
          moved = Math.max(moved, Math.hypot(dz[0], dz[1]));
          return [z[0] - dz[0], z[1] - dz[1]];
        });
        if (moved < 1e-13) break;
      }
      return r;
    }
    function sampledPDRadius(J, kp, kd, T, m = 0) {
      const a = (kp * T * T) / (2 * J), b = (kd * T) / J;
      const c = new Array(m + 3).fill(0); // z^m (z² − 2z + 1) + (a + b) z + (a − b)
      c[0] = 1; c[1] = -2; c[2] = 1;
      c[m + 1] += a + b; c[m + 2] += a - b;
      return Math.max(...polyRoots(c).map((z) => Math.hypot(z[0], z[1])));
    }
    // largest K_d with all roots inside the unit circle (bisection); m = 0 gives 2J/T
    function kdLimit(J, kp, T, m = 0) {
      const top = (2 * J) / T;
      if (m === 0) return top;
      // scan up from 0 for the stable band, then bisect its upper edge
      let last = NaN;
      for (let i = 1; i <= 400; i++) { const kd = (top * i) / 400; if (sampledPDRadius(J, kp, kd, T, m) < 1) last = kd; else if (Number.isFinite(last)) break; }
      if (!Number.isFinite(last)) return NaN;
      let lo = last, hi = Math.min(top, last + top / 400);
      for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (sampledPDRadius(J, kp, mid, T, m) < 1) lo = mid; else hi = mid; }
      return lo;
    }
    // ---------------------------------------------------------- 2-link planar arm (J2, J3 of the B601)
    // q1 from the horizontal, q2 relative; x forward, y up. Links 4–6 and the gripper are lumped
    // into a point mass at the wrist J4 (the hand of this model).
    function arm2() {
      const P = B601, g = G0;
      const fk = (q) => { const c1 = Math.cos(q[0]), s1 = Math.sin(q[0]), c12 = Math.cos(q[0] + q[1]), s12 = Math.sin(q[0] + q[1]); return { elbow: [P.l1 * c1, P.l1 * s1], hand: [P.l1 * c1 + P.l2 * c12, P.l1 * s1 + P.l2 * s12] }; };
      const jac = (q) => { const s1 = Math.sin(q[0]), c1 = Math.cos(q[0]), s12 = Math.sin(q[0] + q[1]), c12 = Math.cos(q[0] + q[1]); return [[-P.l1 * s1 - P.l2 * s12, -P.l2 * s12], [P.l1 * c1 + P.l2 * c12, P.l2 * c12]]; };
      const A2 = P.m2 * P.lc2 + P.mw * P.l2; // first moment of the distal link about J3
      const mass = (q) => {
        const c2 = Math.cos(q[1]);
        const m22 = P.I2 + P.m2 * P.lc2 * P.lc2 + P.mw * P.l2 * P.l2;
        const m12 = m22 + P.l1 * A2 * c2;
        const m11 = P.I1 + P.m1 * P.lc1 * P.lc1 + (P.m2 + P.mw) * P.l1 * P.l1 + m22 + 2 * P.l1 * A2 * c2;
        return [[m11, m12], [m12, m22]];
      };
      const bias = (q, dq) => { const H = P.l1 * A2 * Math.sin(q[1]); return [-H * (2 * dq[0] * dq[1] + dq[1] * dq[1]), H * dq[0] * dq[0]]; };
      const gravity = (q) => { const c1 = Math.cos(q[0]), c12 = Math.cos(q[0] + q[1]); const g2 = A2 * g * c12; return [(P.m1 * P.lc1 + (P.m2 + P.mw) * P.l1) * g * c1 + g2, g2]; };
      // inverse kinematics of the hand, elbow up (the B601's elbow sits above the line shoulder–wrist)
      const ik = (x, prev) => {
        const r2 = x[0] * x[0] + x[1] * x[1], c2 = Math.max(-1, Math.min(1, (r2 - P.l1 * P.l1 - P.l2 * P.l2) / (2 * P.l1 * P.l2)));
        const q2 = -Math.acos(c2), q1 = Math.atan2(x[1], x[0]) - Math.atan2(P.l2 * Math.sin(q2), P.l1 + P.l2 * Math.cos(q2));
        return [q1, q2];
      };
      return { fk, jac, mass, bias, gravity, ik, P };
    }
    const inv2 = (M) => { const d = M[0][0] * M[1][1] - M[0][1] * M[1][0]; return [[M[1][1] / d, -M[0][1] / d], [-M[1][0] / d, M[0][0] / d]]; };
    const mv2 = (M, v) => [M[0][0] * v[0] + M[0][1] * v[1], M[1][0] * v[0] + M[1][1] * v[1]];
    const mm2 = (A, B) => [[A[0][0] * B[0][0] + A[0][1] * B[1][0], A[0][0] * B[0][1] + A[0][1] * B[1][1]], [A[1][0] * B[0][0] + A[1][1] * B[1][0], A[1][0] * B[0][1] + A[1][1] * B[1][1]]];
    const tr2 = (A) => [[A[0][0], A[1][0]], [A[0][1], A[1][1]]];
    // symmetric 2×2 eigen-decomposition: values (descending) and unit vectors
    function eig2(S) {
      const a = S[0][0], b = (S[0][1] + S[1][0]) / 2, d = S[1][1], m = (a + d) / 2, r = Math.hypot((a - d) / 2, b);
      const l1 = m + r, l2 = m - r, ang = 0.5 * Math.atan2(2 * b, a - d);
      return { vals: [l1, l2], vecs: [[Math.cos(ang), Math.sin(ang)], [-Math.sin(ang), Math.cos(ang)]] };
    }
    // Cartesian / joint impedance on the 2-link arm, with a vertical wall at x = wall (unilateral
    // penalty contact) and joint torque limits; the law is sampled at `rate` like makeJoint.
    function makeArm(p) {
      const A = arm2();
      const S = { q: p.q0.slice(), dq: [0, 0], t: 0, tNext: 0, tau: [0, 0], f: [0, 0], clipped: false, A };
      const contact = (q, dq) => {
        if (p.wall == null) return [0, 0];
        const x = A.fk(q).hand, pen = x[0] - p.wall;
        if (pen <= 0) return [0, 0];
        const v = mv2(A.jac(q), dq);
        return [-Math.max(0, p.kw * pen + p.cw * v[0]), 0];
      };
      function control() {
        const q = S.q, dq = S.dq, J = A.jac(q), x = A.fk(q).hand, v = mv2(J, dq), g = p.gComp === false ? [0, 0] : A.gravity(q);
        let tau;
        if (p.law === "joint") {
          const qd = A.ik(p.target), kq = p.kq;
          tau = [kq[0] * (qd[0] - q[0]) - p.dq[0] * dq[0] + g[0], kq[1] * (qd[1] - q[1]) - p.dq[1] * dq[1] + g[1]];
        } else {
          const F = [p.K[0] * (p.target[0] - x[0]) - p.D * v[0], p.K[1] * (p.target[1] - x[1]) - p.D * v[1]];
          tau = [J[0][0] * F[0] + J[1][0] * F[1] + g[0], J[0][1] * F[0] + J[1][1] * F[1] + g[1]];
        }
        const c = tau.map((t) => Math.max(-p.tauMax, Math.min(p.tauMax, t)));
        S.clipped = c[0] !== tau[0] || c[1] !== tau[1];
        S.tau = c; S.tNext += 1 / p.rate;
      }
      const acc = (q, dq, ext) => {
        const J = A.jac(q), fc = contact(q, dq), fe = [fc[0] + ext[0], fc[1] + ext[1]];
        const te = [J[0][0] * fe[0] + J[1][0] * fe[1], J[0][1] * fe[0] + J[1][1] * fe[1]];
        const g = A.gravity(q), b = A.bias(q, dq);
        const rhs = [S.tau[0] + te[0] - g[0] - b[0] - p.b * dq[0], S.tau[1] + te[1] - g[1] - b[1] - p.b * dq[1]];
        return mv2(inv2(A.mass(q)), rhs);
      };
      function step(dt, ext = [0, 0]) {
        const T = 1 / p.rate, h = T / Math.ceil(T / 2e-4);
        let left = dt;
        while (left > 1e-12) {
          if (S.t >= S.tNext - 1e-12) control();
          const hh = Math.min(h, left, S.tNext - S.t);
          const q = S.q, dq = S.dq, ad = (a, b, k) => [a[0] + k * b[0], a[1] + k * b[1]];
          const k1q = dq, k1v = acc(q, dq, ext);
          const k2q = ad(dq, k1v, hh / 2), k2v = acc(ad(q, k1q, hh / 2), k2q, ext);
          const k3q = ad(dq, k2v, hh / 2), k3v = acc(ad(q, k2q, hh / 2), k3q, ext);
          const k4q = ad(dq, k3v, hh), k4v = acc(ad(q, k3q, hh), k4q, ext);
          for (let i = 0; i < 2; i++) { S.q[i] += (hh / 6) * (k1q[i] + 2 * k2q[i] + 2 * k3q[i] + k4q[i]); S.dq[i] += (hh / 6) * (k1v[i] + 2 * k2v[i] + 2 * k3v[i] + k4v[i]); }
          S.t += hh; left -= hh;
        }
        S.f = contact(S.q, S.dq);
      }
      // stiffness the hand feels: K (Cartesian law) or J^{-T} K_q J^{-1} (joint law)
      S.stiffness = () => { if (p.law !== "joint") return [[p.K[0], 0], [0, p.K[1]]]; const Ji = inv2(A.jac(S.q)); return mm2(tr2(Ji), mm2([[p.kq[0], 0], [0, p.kq[1]]], Ji)); };
      // apparent mass at the hand Λ = (J M⁻¹ Jᵀ)⁻¹
      S.lambda = () => { const J = A.jac(S.q); return inv2(mm2(J, mm2(inv2(A.mass(S.q)), tr2(J)))); };
      S.step = step; S.p = p;
      return S;
    }
    // ---------------------------------------------------------- 1-D hand: impedance vs admittance
    // m ẍ = u + f_ext − b ẋ − f_c sgn(ẋ) (Coulomb friction that sticks at rest), f_ext = human + wall.
    // impedance: u = K (x0 − x) − D ẋ. admittance: M_v ẍ_r + D_v ẋ_r + K (x_r − x0) = f_meas (the force
    // sensor reads f_ext), then a stiff inner position loop u = K_in (x_r − x) + D_in (ẋ_r − ẋ).
    function makeHand(p) {
      const S = { x: 0, v: 0, xr: 0, vr: 0, u: 0, t: 0, tNext: 0, fext: 0, fwall: 0 };
      const wallF = (x, v) => (p.wall == null || x <= p.wall ? 0 : -Math.max(0, p.kw * (x - p.wall) + p.cw * v));
      function control(fh) {
        const T = 1 / p.rate, fm = fh + wallF(S.x, S.v);
        if (p.kind === "admittance") {
          const a = (fm - p.D * S.vr - p.K * S.xr) / p.Mv; // semi-implicit Euler at the controller rate
          S.vr += a * T; S.xr += S.vr * T;
          S.u = p.Kin * (S.xr - S.x) + p.Din * (S.vr - S.v);
        } else S.u = -p.K * S.x - p.D * S.v;
        S.u = Math.max(-p.uMax, Math.min(p.uMax, S.u));
        S.tNext += T;
      }
      function step(dt, fh = 0) {
        const T = 1 / p.rate, h = T / Math.ceil(T / 1e-4);
        let left = dt;
        while (left > 1e-12) {
          if (S.t >= S.tNext - 1e-12) control(fh);
          const hh = Math.min(h, left, S.tNext - S.t);
          // Coulomb friction with sticking: at rest the hand stays put while |net force| ≤ f_c
          const fw = wallF(S.x, S.v), Fn = S.u + fh + fw - p.b * S.v;
          let acc;
          if (S.v === 0 && Math.abs(Fn) <= p.fc) acc = 0;
          else acc = (Fn - p.fc * (S.v !== 0 ? Math.sign(S.v) : Math.sign(Fn))) / p.m;
          const vNew = S.v + acc * hh; // semi-implicit Euler, h ≤ 0.1 ms
          S.v = S.v !== 0 && Math.sign(vNew) !== Math.sign(S.v) ? 0 : vNew;
          S.x += S.v * hh; S.t += hh; left -= hh;
          S.fwall = fw;
        }
        S.fext = fh + S.fwall;
      }
      S.step = step; S.p = p;
      return S;
    }
    // ---------------------------------------------------------- leader–follower joints
    // Both joints are the B601 elbow (J3 load, gravity compensated). The human holds the leader
    // through a spring–damper to a hand angle; the follower meets a block at q_obs. Signals cross
    // the link with a one-way delay of `delay` controller periods.
    function makeTeleop(p) {
      const Jx = jointInertia(), mgl = B601.j3.m * G0 * B601.j3.lc;
      const S = { qL: p.q0 ?? 0, dqL: 0, qF: p.q0 ?? 0, dqF: 0, tauL: 0, tauF: 0, t: 0, tNext: 0, bufL: [], bufF: [], tauObs: 0, tauHand: 0, pdF: 0 };
      const grav = (q) => -mgl * Math.cos(q);
      const obs = (q, dq) => (q <= p.qObs ? 0 : -Math.max(0, p.kObs * (q - p.qObs) + p.cObs * dq));
      function control() {
        const d = Math.max(0, Math.round(p.delay || 0));
        S.bufL.push([S.qL, S.dqL]); S.bufF.push([S.qF, S.dqF, S.pdF]);
        while (S.bufL.length > d + 1) S.bufL.shift();
        while (S.bufF.length > d + 1) S.bufF.shift();
        const [qLd, dqLd] = S.bufL[0], [qFd, dqFd, pdFd] = S.bufF[0];
        const pdF = p.kp * (qLd - S.qF) + p.kd * (dqLd - S.dqF);
        S.pdF = Math.max(-p.tauMax, Math.min(p.tauMax, pdF - grav(S.qF))) + grav(S.qF);
        S.tauF = S.pdF - grav(S.qF); // motor torque = PD + gravity compensation
        let fb = 0;
        if (p.scheme === "pp") fb = p.scale * (p.kp * (qFd - S.qL) + p.kd * (dqFd - S.dqL));
        else if (p.scheme === "pf") fb = -p.scale * pdFd; // the follower's PD torque ≈ its external torque, estimated from current
        S.fb = Math.max(-p.tauMax, Math.min(p.tauMax, fb));
        S.tauL = Math.max(-p.tauMax, Math.min(p.tauMax, S.fb - grav(S.qL)));
        S.tNext += 1 / p.rate;
      }
      function step(dt, qHand) {
        const T = 1 / p.rate, h = T / Math.ceil(T / 2.5e-4);
        let left = dt;
        while (left > 1e-12) {
          if (S.t >= S.tNext - 1e-12) control();
          const hh = Math.min(h, left, S.tNext - S.t);
          const th = qHand == null ? 0 : p.kh * (qHand - S.qL) - p.ch * S.dqL;
          const to = obs(S.qF, S.dqF);
          const aL = (S.tauL + th + grav(S.qL) - p.b * S.dqL) / Jx, aF = (S.tauF + to + grav(S.qF) - p.b * S.dqF) / Jx;
          S.dqL += aL * hh; S.qL += S.dqL * hh; S.dqF += aF * hh; S.qF += S.dqF * hh; // semi-implicit Euler, h ≤ 0.25 ms
          S.t += hh; left -= hh; S.tauHand = th; S.tauObs = to;
        }
      }
      S.step = step; S.p = p; S.J = Jx;
      return S;
    }
    return { G0, LIMITS, KP_MAX, KD_MAX, floatToUint, uintToFloat, packMIT, unpackMIT, packFeedback, unpackFeedback, crc15, frameBits, stuff, frameBitsNominal, frameBitsWorst, busLoad, B601, J4340P, jointInertia, makeJoint, polyRoots, sampledPDRadius, kdLimit, arm2, makeArm, eig2, inv2, mv2, mm2, tr2, makeHand, makeTeleop };
  })();
  if (typeof window !== "undefined") window.ArmPhys = ArmPhys;
  if (typeof window === "undefined" || !window.Viz) return;

  // ================================================================== shared 2-D scaffold
  const { h, s, shell, slider, btn, seg, cssv, mathNodes, math, clamp, arrowPath } = Viz.util;
  const zh = () => (document.documentElement.lang || "").startsWith("zh");
  const L = (en, cn) => (zh() ? cn : en);
  const nz = (t) => (/^-0(\.0*)?$/.test(t) ? t.slice(1) : t);
  const fx = (v, d = 2) => nz((+v).toFixed(d)).replace(/^-/, "−");
  const fp = (v, d = 2) => { const t = fx(v, d); return t.startsWith("−") ? `(${t})` : t; }; // a factor inside a product
  const pal = () => {
    const g = Viz.g3 ? Viz.g3.palette() : {};
    return { fg: cssv("--fg"), fg2: cssv("--fg-2"), muted: cssv("--muted"), faint: cssv("--faint"), border: cssv("--border-2"), surface: cssv("--surface"), surface2: cssv("--surface-2"), blue: cssv("--v1"), green: cssv("--v2"), orange: cssv("--v3"), red: cssv("--v4"), violet: cssv("--v5"), teal: cssv("--v6"), torque: g.torque || "#b8860b", target: g.target || "#d6336c", force: g.force || "#d93025", gravity: g.gravity || "#7b3ff2", com: g.com || "#e8710a", velocity: g.velocity || "#0a8f8f" };
  };
  const txt = (x, y, str, o = {}) => s("text", { x, y, "font-size": o.size || 12.5, fill: o.fill, "font-weight": o.weight ?? 600, "text-anchor": o.anchor || "start", ...(o.attrs || {}) }, str);
  const ln = (x1, y1, x2, y2, stroke, w = 1.5, extra = {}) => s("line", { x1, y1, x2, y2, stroke, "stroke-width": w, ...extra });
  const arrow = (x1, y1, x2, y2, color, w = 2.4, size = 8, extra = {}) => s("path", { d: arrowPath(x1, y1, x2, y2, size), stroke: color, "stroke-width": w, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round", ...extra });
  const rect = (x, y, w, hh, o = {}) => s("rect", { x, y, width: Math.max(0, w), height: Math.max(0, hh), rx: o.rx ?? 4, fill: o.fill ?? "none", stroke: o.stroke, "stroke-width": o.sw ?? 1.2, "stroke-dasharray": o.dash, opacity: o.opacity });
  const circ = (cx, cy, r, o = {}) => s("circle", { cx, cy, r, fill: o.fill ?? "none", stroke: o.stroke, "stroke-width": o.sw ?? 1.5, opacity: o.opacity });
  const path = (d, o = {}) => s("path", { d, fill: o.fill ?? "none", stroke: o.stroke, "stroke-width": o.sw ?? 2, "stroke-dasharray": o.dash, "stroke-linejoin": "round", "stroke-linecap": "round", opacity: o.opacity });
  // a paragraph of SVG text wrapped to maxW; returns [element, height]
  const para = (x, y, str, maxW, o = {}) => { const px = o.size || 12.5, wl = Viz.util.wrapText(str, maxW, px, o.weight ?? 600, o.lines || 3); return [Viz.util.svgLines({ x, y, fill: o.fill, "font-size": px, "font-weight": o.weight ?? 600 }, wl, px + 3), wl.length * (px + 3)]; };
  const poly = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");

  // title / status chip / picture / controls / read-out / legend / caption — the same order as robot3d
  function ui2d(root, cfg) {
    const { stage, ctrls, foot } = shell(root, cfg);
    stage.style.display = "block";
    const status = h("div", { class: "r3-status", style: "position:static;display:inline-block;max-width:100%;margin:0 0 6px" });
    const box = h("div", { style: "position:relative;width:100%;touch-action:pan-y" });
    stage.append(status, box);
    const read = h("div", { class: "r3-read" }), lg = h("div", { class: "viz-legend" }), cap = h("div", { class: "viz-caption" });
    foot.append(read, lg, cap);
    const ui = {
      box, ctrls, foot,
      width() { return clamp(Math.round(box.clientWidth || stage.clientWidth || root.clientWidth || 640), 300, 860); },
      status(text, kind = "ok") { const key = kind + text; if (status._t !== key) { math(status, text || ""); status.className = "r3-status " + kind; status._t = key; } status.style.display = text ? "inline-block" : "none"; },
      say(lines) { lines = lines.filter(Boolean); const key = lines.join("\n"); if (read._t === key) return; read._t = key; read.replaceChildren(...lines.map((t) => math(h("div", {}), t))); },
      legend(items) { const key = JSON.stringify(items); if (lg._t === key) return; lg._t = key; lg.replaceChildren(...items.map(([col, label, dash]) => h("span", {}, h("i", { style: `background:${dash ? "transparent" : col};border-color:${col};${dash ? "border-style:dashed" : ""}` }), h("span", { class: "viz-lg" }, ...mathNodes(label))))); },
      caption(t) { math(cap, cfg.caption || t); },
      slider(label, o, cb, log) { const r = slider(label, o, cb, log); ctrls.append(r); return r; },
      seg(options, value, cb) { const r = seg(options, value, cb); ctrls.append(r); return r; },
      btn(label, cb, cls) { const b = btn(label, cb, cls); ctrls.append(b); return b; },
      toggle(label, on, cb) { const b = btn(label, () => { on = !on; b.classList.toggle("on", on); cb(on); }, "r3-toggle" + (on ? " on" : "")); ctrls.append(b); b.set = (v) => { on = v; b.classList.toggle("on", v); }; return b; },
      onResize(fn) { let lastW = 0; if ("ResizeObserver" in window) new ResizeObserver(() => { const w = ui.width(); if (root.isConnected && Math.abs(w - lastW) > 4) { lastW = w; fn(); } }).observe(box); },
    };
    return ui;
  }
  // a loop that runs while the figure is on screen and something is moving
  function runner(root, tick) {
    let raf = 0, on = false, last = 0, visible = true;
    const loop = (t) => {
      raf = 0;
      if (!root.isConnected) { on = false; return; }
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 1 / 60;
      last = t;
      if (visible && tick(dt) === false) { on = false; return; }
      if (on) raf = requestAnimationFrame(loop);
    };
    const r = { start() { if (on) return; on = true; last = 0; if (!raf) raf = requestAnimationFrame(loop); }, stop() { on = false; }, get on() { return on; } };
    if ("IntersectionObserver" in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; }).observe(root);
    return r;
  }
  const toSvg = (svg, ev) => { const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal; return [((ev.clientX - r.left) / r.width) * vb.width, ((ev.clientY - r.top) / r.height) * vb.height]; };
  const MODEL_NAME = { "4310": "DM-J4310", "4340P": "DM-J4340P" };

  // ================================================================== canbus
  // mode "signal": CAN_H / CAN_L of the real first bits of an MIT command frame, differential vs single-wire
  //   reading under common-mode noise, termination and swapped-pair faults;
  // mode "frame": one MIT command packed bit by bit and one feedback frame unpacked (DM_CAN.py);
  // mode "bus": the daisy chain, termination, arbitration by ID and bus load at `rate_hz`.
  // cfg: mode, bitrate (default 1e6), motors (7), rate_hz (500), fault, model ("4340P"), cmd ({q, dq, kp, kd, tau}), height.
  const FAULTS = ["none", "no-termination", "loose-connector", "swapped-pair", "undervoltage", "duplicate-id"];
  Viz.register("canbus", (root, cfg) => {
    const ui = ui2d(root, cfg), P = pal();
    let mode = ["signal", "frame", "bus"].includes(cfg.mode) ? cfg.mode : "signal";
    const st = {
      bitrate: [125e3, 250e3, 500e3, 1e6].includes(+cfg.bitrate) ? +cfg.bitrate : 1e6,
      motors: clamp(Math.round(cfg.motors ?? 7), 1, 8), rate: clamp(+(cfg.rate_hz ?? 500), 10, 2000),
      fault: FAULTS.includes(cfg.fault) ? cfg.fault : "none", model: cfg.model === "4310" ? "4310" : "4340P",
      noise: 1.2, terms: 2, term: [true, true], cmd: null, packK: 64, packF: 64, arb: 12, arbF: 12, faultAt: 4,
    };
    if (st.fault === "no-termination") { st.terms = 0; st.term = [true, false]; }
    // cmd (frame mode): start values of the five sliders, clamped to the model's ranges
    {
      const Lm = ArmPhys.LIMITS[st.model], c = cfg.cmd && typeof cfg.cmd === "object" ? cfg.cmd : {};
      const v = (k, d, lo, hi) => clamp(Number.isFinite(+c[k]) ? +c[k] : d, lo, hi);
      st.cmd = { q: v("q", 1.0, -Lm.pmax, Lm.pmax), dq: v("dq", 0, -Lm.vmax, Lm.vmax), kp: v("kp", 20, 0, ArmPhys.KP_MAX), kd: v("kd", 1, 0, ArmPhys.KD_MAX), tau: v("tau", 2.0, -Lm.tmax, Lm.tmax) };
    }
    const svg = s("svg", { class: "viz-svg" });
    ui.box.append(svg);
    const run = runner(root, (dt) => tick(dt));
    let tick = () => false;
    // ---------------------------------------------------------- controls (rebuilt per mode)
    function controls() {
      ui.ctrls.replaceChildren();
      ui.seg([["signal", L("signal", "信号")], ["frame", L("MIT frame", "MIT 帧")], ["bus", L("bus", "总线")]], mode, (m) => { mode = m; run.stop(); controls(); draw(); });
      if (mode === "signal") {
        ui.slider(L("common-mode noise amplitude (V)", "共模噪声幅值（V）"), { min: 0, max: 4, value: st.noise, step: 0.1 }, (v) => { st.noise = v; draw(); });
        ui.seg([[2, L("120 Ω at both ends", "两端 120 Ω")], [1, L("one end", "仅一端")], [0, L("none", "没有")]], st.terms, (v) => { st.terms = v; draw(); });
        ui.toggle(L("CAN_H / CAN_L swapped at this node", "本节点 CAN_H / CAN_L 接反"), st.fault === "swapped-pair", (on) => { st.fault = on ? "swapped-pair" : "none"; draw(); });
        ui.seg([[125e3, "125k"], [250e3, "250k"], [500e3, "500k"], [1e6, "1M"]], st.bitrate, (v) => { st.bitrate = v; draw(); });
      } else if (mode === "frame") {
        ui.seg([["4310", "DM-J4310"], ["4340P", "DM-J4340P"]], st.model, (v) => { st.model = v; const Lm = ArmPhys.LIMITS[v]; st.cmd.dq = clamp(st.cmd.dq, -Lm.vmax, Lm.vmax); st.cmd.tau = clamp(st.cmd.tau, -Lm.tmax, Lm.tmax); controls(); draw(); });
        const Lm = ArmPhys.LIMITS[st.model];
        ui.btn("▶ " + L("pack bit by bit", "逐位打包"), () => { st.packK = st.packF = 0; run.start(); }, "primary");
        ui.slider(L("position $q^*$ (rad)", "位置 $q^*$（rad）"), { min: -Lm.pmax, max: Lm.pmax, value: st.cmd.q, step: 0.01 }, (v) => { st.cmd.q = v; draw(); });
        ui.slider(L("velocity $\\dot q^*$ (rad/s)", "速度 $\\dot q^*$（rad/s）"), { min: -Lm.vmax, max: Lm.vmax, value: st.cmd.dq, step: 0.01 }, (v) => { st.cmd.dq = v; draw(); });
        ui.slider("$K_p$ (N·m/rad)", { min: 0, max: 500, value: st.cmd.kp, step: 0.5 }, (v) => { st.cmd.kp = v; draw(); });
        ui.slider("$K_d$ (N·m·s/rad)", { min: 0, max: 5, value: st.cmd.kd, step: 0.01 }, (v) => { st.cmd.kd = v; draw(); });
        ui.slider(L("feed-forward $\\tau_{ff}$ (N·m)", "前馈 $\\tau_{ff}$（N·m）"), { min: -Lm.tmax, max: Lm.tmax, value: st.cmd.tau, step: 0.01 }, (v) => { st.cmd.tau = v; draw(); });
      } else {
        ui.btn("▶ " + L("arbitration", "仲裁"), () => { st.arb = st.arbF = 0; run.start(); }, "primary");
        ui.slider(L("motors on the bus", "总线上的电机数"), { min: 1, max: 8, value: st.motors, step: 1 }, (v) => { st.motors = Math.round(v); draw(); });
        ui.slider(L("control rate per motor (Hz)", "每个电机的控制频率（Hz）"), { min: 10, max: 2000, value: st.rate, step: 10 }, (v) => { st.rate = v; draw(); });
        ui.seg([[125e3, "125k"], [250e3, "250k"], [500e3, "500k"], [1e6, "1M"]], st.bitrate, (v) => { st.bitrate = v; draw(); });
        const fl = h("label", { class: "viz-slider", style: "flex:1 1 220px" }, h("span", { class: "viz-lbl" }, L("fault", "故障")));
        const sel = h("select", { style: "font:inherit;font-size:14px;padding:4px 6px;border-radius:6px;border:1px solid var(--border-2);background:var(--surface);color:var(--fg)" }, FAULTS.map((f) => h("option", { value: f }, FAULT_NAME[f]())));
        sel.value = st.fault;
        sel.addEventListener("change", () => { st.fault = sel.value; st.term = [true, st.fault !== "no-termination"]; draw(); });
        fl.append(sel); ui.ctrls.append(fl);
      }
    }
    const FAULT_NAME = { none: () => L("none", "无"), "no-termination": () => L("a terminator missing", "少一个终端电阻"), "loose-connector": () => L("loose connector", "接头松动"), "swapped-pair": () => L("CAN_H/CAN_L swapped", "CAN_H/CAN_L 接反"), undervoltage: () => L("supply under-voltage", "电源欠压"), "duplicate-id": () => L("two motors with one ID", "两个电机同一 ID") };

    // ---------------------------------------------------------- signal
    // the first stuffed bits of the MIT command frame for J1 (ID 0x01) with the current command
    function signalBits() {
      const { bytes } = ArmPhys.packMIT(st.model, st.cmd);
      return ArmPhys.stuff(ArmPhys.frameBits(0x001, bytes));
    }
    // termination → resistance between CAN_H and CAN_L, and the time constant of a dominant→recessive edge.
    // Illustrative bus: 2 m of twisted pair at 50 pF/m + 8 nodes × 20 pF = 260 pF; a transceiver input
    // ≈ 20 kΩ differential, 8 in parallel ≈ 2.5 kΩ (ISO 11898-2 allows 10–100 kΩ per node).
    const busR = (n) => (n >= 2 ? 60 : n === 1 ? 120 : 2500);
    const C_BUS = 260e-12;
    function drawSignal() {
      const W = ui.width(), narrow = W < 560;
      const bits = signalBits(), nb = narrow ? 14 : 22, Tb = 1 / st.bitrate, tau = busR(st.terms) * C_BUS;
      const shown = bits.slice(0, nb);
      const padL = 46, padR = 12, x0 = padL, x1 = W - padR, bw = (x1 - x0) / nb;
      const X = (t) => x0 + (t / Tb) * bw;
      // waveforms: V_diff(t) = 2 V while dominant, decays 2·e^{−t/τ} after a dominant→recessive edge
      const NS = 24, sampleAt = 0.75, swapped = st.fault === "swapped-pair";
      const cm = (t) => st.noise * (0.62 * Math.sin(2 * Math.PI * 180e3 * t + 0.7) + 0.38 * Math.sin(2 * Math.PI * 610e3 * t + 2.1));
      let v = 0;
      const pts = [];
      for (let k = 0; k < nb; k++) for (let i = 0; i <= NS; i++) {
        if (k > 0 && i === 0) continue;
        const t = (k + i / NS) * Tb, dom = shown[k].b === 0;
        // the bit starts from where the previous one ended
        if (i === 0) v = dom ? 2 : 0;
        else { const dtt = Tb / NS; v = dom ? 2 : v * Math.exp(-dtt / tau); }
        pts.push([t, v]);
      }
      const H1 = narrow ? 120 : 132, H2 = 86, top = 58;
      const yr1 = [Math.min(0, 1.5 - st.noise - 0.4), Math.max(5, 3.5 + st.noise + 0.4)];
      const Y1 = (vv) => top + H1 - ((vv - yr1[0]) / (yr1[1] - yr1[0])) * H1;
      const y2 = top + H1 + 40, Y2 = (vv) => y2 + H2 - ((vv + 0.8) / 3.3) * H2;
      const y3 = y2 + H2 + 30, Hh = y3 + 62;
      svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`);
      svg.replaceChildren();
      // field bands and bit values on top
      let prevF = null;
      shown.forEach((b, k) => {
        const fx0 = X(k * Tb);
        svg.append(rect(fx0 + 0.5, 18, bw - 1, 16, { fill: b.stuff ? P.orange : b.b ? P.surface2 : P.blue, rx: 2, opacity: b.stuff ? 0.9 : 1 }));
        svg.append(txt(fx0 + bw / 2, 30, b.stuff ? "S" : String(b.b), { anchor: "middle", fill: b.b && !b.stuff ? P.fg : "#fff", size: 11.5 }));
        if (b.f !== prevF && !b.stuff) { svg.append(txt(fx0 + 1, 12, b.f, { fill: P.muted, size: 11 })); svg.append(ln(fx0, 14, fx0, Hh - 40, P.border, 1, { "stroke-dasharray": "2 3" })); prevF = b.f; }
      });
      svg.append(txt(4, 30, L("sent", "发送"), { fill: P.muted, size: 11 }));
      // panel 1: the two wires
      svg.append(rect(x0, top, x1 - x0, H1, { stroke: P.border }));
      for (const vv of [0, 1.5, 2.5, 3.5, 5]) if (vv >= yr1[0] && vv <= yr1[1]) { svg.append(ln(x0, Y1(vv), x1, Y1(vv), P.border, 0.8, { "stroke-dasharray": "2 4" })); svg.append(txt(x0 - 5, Y1(vv) + 4, fx(vv, 1), { anchor: "end", fill: P.muted, size: 11, weight: 400 })); }
      svg.append(txt(x0, top - 6, L("wire voltages (V)", "两根线的电压（V）"), { fill: P.muted, size: 11 }));
      svg.append(ln(x1 - 150, top - 10, x1 - 128, top - 10, P.red, 1.2, { "stroke-dasharray": "5 3" }), txt(x1, top - 6, L("single-wire threshold 3 V", "单线阈值 3 V"), { anchor: "end", fill: P.red, size: 11 }));
      const hPts = pts.map(([t, vdd]) => [X(t), Y1(2.5 + (swapped ? -vdd : vdd) / 2 + cm(t))]);
      const lPts = pts.map(([t, vdd]) => [X(t), Y1(2.5 - (swapped ? -vdd : vdd) / 2 + cm(t))]);
      svg.append(path(poly(hPts), { stroke: P.blue, sw: 2 }), path(poly(lPts), { stroke: P.orange, sw: 2 }));
      // single-wire threshold
      svg.append(ln(x0, Y1(3.0), x1, Y1(3.0), P.red, 1, { "stroke-dasharray": "6 4" }));
      // panel 2: the difference
      svg.append(rect(x0, y2, x1 - x0, H2, { stroke: P.border }));
      for (const vv of [0, 2]) { svg.append(ln(x0, Y2(vv), x1, Y2(vv), P.border, 0.8, { "stroke-dasharray": "2 4" })); svg.append(txt(x0 - 5, Y2(vv) + 4, fx(vv, 0), { anchor: "end", fill: P.muted, size: 11, weight: 400 })); }
      svg.append(s("rect", { x: x0, y: Y2(0.9), width: x1 - x0, height: Y2(0.5) - Y2(0.9), fill: P.faint, opacity: 0.25 }));
      if (!narrow) svg.append(txt(x1, y2 - 6, L("grey band 0.5–0.9 V: dominant above, recessive below", "灰带 0.5–0.9 V：以上为显性，以下为隐性"), { anchor: "end", fill: P.muted, size: 11 }));
      const dPts = pts.map(([t, vdd]) => [X(t), Y2((swapped ? -vdd : vdd) + 0.03 * cm(t))]);
      svg.append(path(poly(dPts), { stroke: P.green, sw: 2.2 }));
      svg.append(txt(x0, y2 - 6, L("difference $V_H - V_L$ (V)", "差值 $V_H - V_L$（V）"), { fill: P.green, size: 11.5 }));
      // decode at the sample point
      let errD = 0, errS = 0;
      const vdAt = (k) => { const t = (k + sampleAt) * Tb; let best = pts[0]; for (const p of pts) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p; return best; };
      const rowD = y3 + 14, rowS = y3 + 40;
      svg.append(txt(x0 - 5, rowD + 4, L("diff.", "差分"), { anchor: "end", fill: P.green, size: 11 }));
      svg.append(txt(x0 - 5, rowS + 4, L("1 wire", "单线"), { anchor: "end", fill: P.red, size: 11 }));
      shown.forEach((b, k) => {
        const [t, vdd] = vdAt(k), vds = swapped ? -vdd : vdd, n = cm(t);
        const rd = vds + 0.03 * n > 0.9 ? 0 : vds + 0.03 * n < 0.5 ? 1 : -1; // −1: undefined zone
        const vh = 2.5 + vds / 2 + n, rs = vh > 3.0 ? 0 : 1;
        const okD = rd === b.b, okS = rs === b.b;
        if (!okD) errD++; if (!okS) errS++;
        const cx = X((k + 0.5) * Tb);
        svg.append(circ(X((k + sampleAt) * Tb), Y2(vds + 0.03 * n), 2.6, { fill: P.fg, stroke: "none" }));
        svg.append(txt(cx, rowD + 4, rd < 0 ? "?" : String(rd), { anchor: "middle", fill: okD ? P.green : P.red, size: 12 }));
        svg.append(txt(cx, rowS + 4, String(rs), { anchor: "middle", fill: okS ? P.fg2 : P.red, size: 12 }));
        if (!okS) svg.append(rect(cx - bw / 2 + 1, rowS - 9, bw - 2, 18, { stroke: P.red, rx: 3 }));
        if (!okD) svg.append(rect(cx - bw / 2 + 1, rowD - 9, bw - 2, 18, { stroke: P.red, rx: 3 }));
      });
      svg.append(txt(x0, Hh - 4, L(`time → (one bit = ${fx(Tb * 1e6, Tb * 1e6 >= 2 ? 0 : 1)} µs; dot = sample point at 75 %)`, `时间 →（一位 = ${fx(Tb * 1e6, Tb * 1e6 >= 2 ? 0 : 1)} µs；黑点 = 75 % 处的采样点）`), { fill: P.muted, size: 11, weight: 400 }));
      ui.legend([[P.blue, "CAN_H"], [P.orange, "CAN_L"], [P.green, L("difference $V_H - V_L$ (what the receiver reads)", "差值 $V_H - V_L$（接收器读的就是它）")], [P.red, L("single wire: CAN_H against 3 V", "单线：CAN_H 与 3 V 比较"), true], [P.blue, L("bit cell: dominant 0", "位格：显性 0")], [P.orange, L("stuff bit S", "填充位 S")], [P.faint, L("grey band: receiver thresholds 0.5–0.9 V", "灰带：接收器阈值 0.5–0.9 V")]]);
      const tauNs = tau * 1e9, R = busR(st.terms);
      ui.say([
        L(`recessive: both wires ≈ 2.5 V, $V_H - V_L \\approx 0$; dominant: $V_H \\approx 3.5$ V, $V_L \\approx 1.5$ V, $V_H - V_L \\approx 2$ V`, `隐性：两根线都 ≈ 2.5 V，$V_H - V_L \\approx 0$；显性：$V_H \\approx 3.5$ V，$V_L \\approx 1.5$ V，$V_H - V_L \\approx 2$ V`),
        L(`noise on both wires ±${fx(st.noise, 1)} V cancels in the difference: differential ${errD} / ${nb} bits wrong, single wire ${errS} / ${nb}`, `两根线上同样的噪声 ±${fx(st.noise, 1)} V 在差值里抵消：差分读错 ${errD} / ${nb} 位，单线读错 ${errS} / ${nb} 位`),
        L(`termination: ${st.terms === 2 ? "two 120 Ω in parallel" : st.terms === 1 ? "one 120 Ω" : "none (only the receivers' inputs, ≈ 2.5 kΩ)"} → $R_{HL}$ = ${R >= 1000 ? fx(R / 1000, 1) + " kΩ" : R + " Ω"}; a dominant→recessive edge decays with $\\tau = R_{HL} C_{bus}$ = ${fx(tauNs, 0)} ns (bit time ${fx(Tb * 1e9, 0)} ns)`, `终端：${st.terms === 2 ? "两个 120 Ω 并联" : st.terms === 1 ? "只有一个 120 Ω" : "没有（只剩接收器输入，≈ 2.5 kΩ）"} → $R_{HL}$ = ${R >= 1000 ? fx(R / 1000, 1) + " kΩ" : R + " Ω"}；显性→隐性的边沿按 $\\tau = R_{HL} C_{bus}$ = ${fx(tauNs, 0)} ns 衰减（一位 ${fx(Tb * 1e9, 0)} ns）`),
        L(`$C_{bus}$ = 260 pF is illustrative (2 m × 50 pF/m + 8 nodes × 20 pF); the levels and thresholds are ISO 11898-2 typical values`, `$C_{bus}$ = 260 pF 为示意值（2 m × 50 pF/m + 8 个节点 × 20 pF）；电平和阈值是 ISO 11898-2 的典型值`),
      ]);
      if (swapped) ui.status(L("CAN_H and CAN_L swapped: this node reads every dominant bit as recessive — it cannot receive", "CAN_H 和 CAN_L 接反：本节点把每个显性位都读成隐性——收不到任何帧"), "bad");
      else if (errD) ui.status(L(`differential reading fails: ${errD} bit(s) wrong — the edges are too slow without termination`, `差分读法也出错：${errD} 位读错——没有终端时边沿太慢`), "bad");
      else if (errS) ui.status(L(`differential: 0 errors · a single wire would get ${errS} bits wrong`, `差分：0 个错误 · 单线会读错 ${errS} 位`), "ok");
      else ui.status(L("differential and single wire both read every bit — raise the noise", "差分和单线都读对了——把噪声调大试试"), "info");
      ui.caption(L("Do: raise the noise, then remove the terminators. Notice: the same noise rides on both wires, so $V_H - V_L$ stays clean while a single wire misreads; without termination the edges decay too slowly for 1 Mbit/s. The bits are the real start of an MIT command to motor 0x01 (blue = dominant 0, orange S = stuff bit).",
        "操作：把噪声调大，再去掉终端电阻。注意：同样的噪声同时加在两根线上，所以 $V_H - V_L$ 依然干净，单线读法却会读错；没有终端时边沿衰减太慢，跟不上 1 Mbit/s。这些位是发给 0x01 号电机的一条真实 MIT 指令的开头（蓝 = 显性 0，橙色 S = 填充位）。"));
    }

    // ---------------------------------------------------------- frame
    const FIELD_COL = () => ({ q: P.blue, dq: P.green, kp: P.orange, kd: P.violet, tau: P.red });
    function drawFrame() {
      const W = ui.width(), narrow = W < 600, FC = FIELD_COL(), Lm = ArmPhys.LIMITS[st.model];
      const c = st.cmd, { u, bytes } = ArmPhys.packMIT(st.model, c), back = ArmPhys.unpackMIT(st.model, bytes);
      // bit owners of the 64 data bits, MSB first (DM_CAN.py controlMIT)
      const owner = [];
      const put = (f, val, nbits) => { for (let i = nbits - 1; i >= 0; i--) owner.push({ f, b: (val >> i) & 1, i }); };
      put("q", u.q, 16); put("dq", u.dq, 12); put("kp", u.kp, 12); put("kd", u.kd, 12); put("tau", u.tau, 12);
      const rows = [
        ["q", "$q^*$", c.q, -Lm.pmax, Lm.pmax, 16, "rad", back.q],
        ["dq", "$\\dot q^*$", c.dq, -Lm.vmax, Lm.vmax, 12, "rad/s", back.dq],
        ["kp", "$K_p$", c.kp, 0, 500, 12, "N·m/rad", back.kp],
        ["kd", "$K_d$", c.kd, 0, 5, 12, "N·m·s/rad", back.kd],
        ["tau", "$\\tau_{ff}$", c.tau, -Lm.tmax, Lm.tmax, 12, "N·m", back.tau],
      ];
      // layout: table of the five mappings, then the 8 bytes as 64 bit cells, then the feedback frame
      const perRow = W >= 560 ? 32 : 16, rowH = narrow ? 40 : 24, t0 = 26, cellW = Math.min(24, Math.floor((W - 24) / perRow));
      const bitsTop = t0 + rows.length * rowH + 30, nRows = 64 / perRow;
      const bx0 = Math.round((W - perRow * cellW) / 2);
      const fbTop = bitsTop + nRows * (cellW + 34) + 28, Hh = fbTop + 5 * 22 + 34;
      svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`);
      svg.replaceChildren();
      const colX = narrow ? [8, 50, 120, 0, 26] : [8, 60, 150, 250, 380];
      svg.append(txt(colX[0], 14, L("field", "字段"), { fill: P.muted, size: 11 }), txt(colX[1], 14, L("value", "数值"), { fill: P.muted, size: 11 }), txt(colX[2], 14, L("range → bits", "范围 → 位数"), { fill: P.muted, size: 11 }));
      if (!narrow) svg.append(txt(colX[3], 14, L("integer $u$", "整数 $u$"), { fill: P.muted, size: 11 }));
      if (!narrow) svg.append(txt(colX[4], 14, L("the driver decodes", "驱动解码得到"), { fill: P.muted, size: 11 }));
      rows.forEach(([f, name, val, lo, hi, nb, unit, dec], i) => {
        const y = t0 + i * rowH + 12;
        svg.append(rect(colX[0], y - 13, 6, 18, { fill: FC[f], rx: 2 }));
        svg.append(txt(colX[0] + 10, y, name, { fill: FC[f], size: 13 }));
        svg.append(txt(colX[1], y, `${fx(val, f === "kp" ? 1 : 2)}`, { fill: P.fg, size: 12.5 }));
        svg.append(txt(colX[2], y, `[${fx(lo, lo % 1 ? 1 : 0)}, ${fx(hi, hi % 1 ? 1 : 0)}] → ${nb}`, { fill: P.fg2, size: 12, weight: 500 }));
        if (!narrow) svg.append(txt(colX[3], y, `u = ${u[f]} = 0x${u[f].toString(16).toUpperCase().padStart(nb / 4, "0")}`, { fill: P.fg, size: 12.5 }));
        svg.append(txt(colX[4], narrow ? y + 17 : y, narrow ? L(`u = ${u[f]} → the driver reads ${fx(dec, 4)}`, `u = ${u[f]} → 驱动读到 ${fx(dec, 4)}`) : `${fx(dec, 4)} ${unit}  (${L("step", "步长")} ${fx((hi - lo) / ((1 << nb) - 1), nb === 16 ? 5 : 4)})`, { fill: P.fg2, size: 12, weight: 500 }));
      });
      // the 64 bits
      svg.append(txt(narrow ? 8 : 8, bitsTop - 8, L(`CAN ID 0x001 (motor J1) · DLC 8 · data:`, `CAN ID 0x001（J1 电机）· DLC 8 · 数据：`), { fill: P.fg, size: 12.5 }));
      owner.forEach((o, k) => {
        const r = Math.floor(k / perRow), cI = k % perRow, byte = Math.floor(k / 8);
        const x = bx0 + cI * cellW, y = bitsTop + r * (cellW + 34);
        const on = k < st.packK;
        svg.append(rect(x, y, cellW - 1, cellW - 1, { fill: on ? FC[o.f] : P.surface2, stroke: k === st.packK ? P.fg : "none", rx: 2, opacity: on ? (o.b ? 1 : 0.35) : 1 }));
        if (cellW >= 13 && on) svg.append(txt(x + (cellW - 1) / 2, y + cellW / 2 + 3, String(o.b), { anchor: "middle", fill: o.b ? "#fff" : P.fg, size: 10.5 }));
        if (k % 8 === 0) {
          svg.append(txt(x + 4 * cellW, y + cellW + 13, `D${byte}`, { anchor: "middle", fill: P.muted, size: 11 }));
          const show = k + 8 <= st.packK;
          svg.append(txt(x + 4 * cellW, y + cellW + 27, show ? "0x" + bytes[byte].toString(16).toUpperCase().padStart(2, "0") : "··", { anchor: "middle", fill: P.fg, size: 12.5 }));
          svg.append(ln(x - 1, y - 3, x - 1, y + cellW + 2, P.fg2, 1));
        }
      });
      // feedback frame: the motor's answer (example state)
      const fbState = { id: 1, err: 1, q: c.q - 0.012, dq: 0, tau: 0, tmos: 34, trot: 38 };
      fbState.tau = clamp(c.kp * (c.q - fbState.q) + c.kd * (c.dq - fbState.dq) + c.tau, -Lm.tmax, Lm.tmax);
      const fb = ArmPhys.packFeedback(st.model, fbState), dec = ArmPhys.unpackFeedback(st.model, fb);
      const hex = (a) => a.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");
      { const [el] = para(8, fbTop - (narrow ? 14 : 0), L(`feedback: CAN ID 0x011 (master ID) · data ${hex(fb)}`, `反馈：CAN ID 0x011（主机 ID）· 数据 ${hex(fb)}`), W - 16, { fill: P.fg, size: narrow ? 11.5 : 12.5, lines: 2 }); svg.append(el); }
      const fbl = [
        [`D0 = 0x${hex([fb[0]])}`, L(`ID ${dec.id} | ERR ${dec.err} (1 = enabled)`, `ID ${dec.id} | ERR ${dec.err}（1 = 使能）`)],
        [`D1 D2 = ${dec.u.q}`, `$q$ = ${fx(dec.q, 4)} rad`],
        [`D3 D4↑ = ${dec.u.dq}`, `$\\dot q$ = ${fx(dec.dq, 3)} rad/s`],
        [`D4↓ D5 = ${dec.u.tau}`, `$\\tau$ = ${fx(dec.tau, 3)} N·m`],
        [`D6 D7`, `T_MOS ${dec.tmos} °C · T_Rotor ${dec.trot} °C`],
      ];
      fbl.forEach(([a, b], i) => { svg.append(txt(narrow ? 8 : 20, fbTop + 22 + i * 21, a, { fill: P.fg2, size: 12, weight: 500 })); svg.append(txt(narrow ? 130 : 180, fbTop + 22 + i * 21, b, { fill: P.fg, size: 12.5 })); });
      ui.legend([[FC.q, L("position $q^*$ (16 bits)", "位置 $q^*$（16 位）")], [FC.dq, L("velocity $\\dot q^*$ (12)", "速度 $\\dot q^*$（12）")], [FC.kp, "$K_p$ (12)"], [FC.kd, "$K_d$ (12)"], [FC.tau, "$\\tau_{ff}$ (12)"]]);
      const pkt = hex(bytes);
      ui.say([
        L(`command: ${pkt} — 16 + 12 + 12 + 12 + 12 = 64 bits = 8 bytes`, `指令：${pkt} —— 16 + 12 + 12 + 12 + 12 = 64 位 = 8 字节`),
        L(`the driver applies $\\tau = K_p (q^* - q) + K_d (\\dot q^* - \\dot q) + \\tau_{ff}$ with the decoded values; feedback example: $q$ ${fx(fbState.q, 3)} rad → $\\tau$ = ${fx(fbState.tau, 2)} N·m`, `驱动用解码后的数值计算 $\\tau = K_p (q^* - q) + K_d (\\dot q^* - \\dot q) + \\tau_{ff}$；反馈示例：$q$ = ${fx(fbState.q, 3)} rad → $\\tau$ = ${fx(fbState.tau, 2)} N·m`),
        L(`ranges of ${MODEL_NAME[st.model]}: PMAX ${Lm.pmax} rad, VMAX ${Lm.vmax} rad/s, TMAX ${Lm.tmax} N·m (DM_CAN.py Limit_Param; they must match the motor's registers 21–23)`, `${MODEL_NAME[st.model]} 的量程：PMAX ${Lm.pmax} rad，VMAX ${Lm.vmax} rad/s，TMAX ${Lm.tmax} N·m（DM_CAN.py 的 Limit_Param；必须与电机寄存器 21–23 一致）`),
      ]);
      ui.status(st.packK < 64 ? L(`packing bit ${st.packK + 1} of 64`, `正在打包第 ${st.packK + 1} / 64 位`) : L(`five numbers → five integers → 64 bits → 8 bytes`, `五个数 → 五个整数 → 64 位 → 8 字节`), "info");
      ui.caption(L("Do: move a slider and watch its integer and its bits change, or press “pack bit by bit”. Notice: each number is mapped linearly onto 0 … 2ⁿ − 1 and truncated, so the driver gets back the value to within one step; $\\dot q^*$, $K_p$ and $K_d$ share byte D3 and $K_d$, $\\tau_{ff}$ share D6. The feedback state (T_MOS, T_Rotor, a 12 mrad lag) is an example.",
        "操作：拖一个滑块，看它对应的整数和各个位怎么变，或按“逐位打包”。注意：每个数都线性映射到 0 … 2ⁿ − 1 再截断，驱动解码回来的值与原值相差不到一个步长；$\\dot q^*$ 和 $K_p$ 共用字节 D3，$K_d$ 和 $\\tau_{ff}$ 共用 D6。反馈中的状态（T_MOS、T_Rotor、落后 12 mrad）是示例。"));
    }

    // ---------------------------------------------------------- bus
    // the real command and reply frames of this arm at rest: J1–J3 DM-J4340P, J4–J6 and the gripper DM-J4310,
    // MIT gains of rebotarm_dm.yaml (K_d capped at the MIT range 5), q = q̇ = τ = 0; replies with ERR 1, 30 °C
    function realFrames(n) {
      const kp = [120, 120, 120, 18, 18, 18, 8], kd = [8, 8, 8, 2, 2, 2, 1], out = [];
      for (let k = 0; k < n; k++) {
        const model = k < 3 ? "4340P" : "4310", id = k + 1;
        const c = ArmPhys.packMIT(model, { q: 0, dq: 0, kp: kp[k] ?? 8, kd: Math.min(ArmPhys.KD_MAX, kd[k] ?? 1), tau: 0 }).bytes;
        const r = ArmPhys.packFeedback(model, { id, err: 1, q: 0, dq: 0, tau: 0, tmos: 30, trot: 30 });
        out.push({ cmd: true, bits: ArmPhys.stuff(ArmPhys.frameBits(id, c)).length + 3 }, { cmd: false, bits: ArmPhys.stuff(ArmPhys.frameBits(0x10 + id, r)).length + 3 });
      }
      return out;
    }
    function drawBus() {
      const CMD = P.violet, REP = P.teal;
      const W = ui.width(), narrow = W < 600, n = st.motors;
      const names = Array.from({ length: n }, (_, i) => (i < 6 ? "J" + (i + 1) : i === 6 ? L("grip", "夹爪") : "M" + (i + 1)));
      const ids = names.map((_, i) => i + 1);
      const fault = st.fault, cut = fault === "loose-connector" ? clamp(st.faultAt, 1, n - 1) : n; // nodes ≥ cut lose power and CAN
      const dupl = fault === "duplicate-id" && n >= 5 ? [3, 4] : fault === "duplicate-id" ? [n - 2, n - 1] : null;
      // geometry: the adapter at the left, motors along a daisy chain (two rows on a phone)
      const perRow = narrow ? Math.ceil((n + 1) / 2) : n + 1, nodeW = Math.min(76, (W - 70) / perRow - 8), nodeH = 46, gap = (W - 60 - perRow * nodeW) / Math.max(1, perRow - 1);
      const rowsN = Math.ceil((n + 1) / perRow), top = 14, rowStep = nodeH + 70, SEP = 8;
      const pos = (k) => { const r = Math.floor(k / perRow), c0 = k % perRow, c = r % 2 ? perRow - 1 - c0 : c0; return [30 + c * (nodeW + gap), top + r * rowStep]; };
      const busY = (k) => pos(k)[1] + nodeH + 24;
      const loadTop = top + rowsN * rowStep + 14;
      let arbTop = loadTop + 118, Hh = arbTop + 160;
      svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`);
      svg.replaceChildren();
      // the twisted pair through all nodes (CAN_H above, CAN_L below), a stub down from every node
      const chain = [];
      for (let k = 0; k <= n; k++) { const [x] = pos(k); chain.push([x + nodeW / 2, busY(k)]); }
      for (let k = 0; k < n; k++) {
        const [xa, ya] = chain[k], [xb, yb] = chain[k + 1], broken = k === cut && fault === "loose-connector";
        const o = { sw: 2.2, dash: broken ? "5 5" : null, opacity: broken ? 0.45 : 1 };
        const mk = (dy, col) => (ya === yb ? path(`M${xa},${ya + dy}L${xb},${yb + dy}`, { ...o, stroke: col }) : path(`M${xa},${ya + dy}C${xa + (xa > W / 2 ? 70 : -70)},${ya + dy} ${xb + (xb > W / 2 ? 70 : -70)},${yb + dy} ${xb},${yb + dy}`, { ...o, stroke: col }));
        svg.append(mk(-SEP, P.blue), mk(SEP, P.orange));
        if (broken) { const mx = (xa + xb) / 2, my = (ya + yb) / 2; svg.append(txt(mx, my + 5, "✕", { anchor: "middle", fill: P.red, size: 18 }), txt(mx, my + 26, L("loose XT30 2+2", "XT30 2+2 松了"), { anchor: "middle", fill: P.red, size: 11 })); }
      }
      for (let k = 0; k <= n; k++) { const [x, y] = pos(k), cx = x + nodeW / 2, by = busY(k), dead = k > cut; svg.append(ln(cx - 4, y + nodeH, cx - 4, by - SEP, P.blue, 1.6, { opacity: dead ? 0.4 : 1 }), ln(cx + 4, y + nodeH, cx + 4, by + SEP, P.orange, 1.6, { opacity: dead ? 0.4 : 1 })); }
      // terminators at both ends (where they physically are on this arm is not documented); tap to remove
      const termAt = [0, n], termOn = (j) => st.term[j], nTerm = st.term.filter(Boolean).length;
      termAt.forEach((k, j) => {
        const [cx, cy] = chain[k], r = Math.floor(k / perRow), dx = j === 0 ? -1 : r % 2 ? -1 : 1, x = cx + dx * (nodeW / 2 + 14), on = termOn(j);
        const g = s("g", { style: "cursor:pointer" });
        g.append(path(`M${cx},${cy - SEP}L${x},${cy - SEP}L${x},${cy - 9}`, { stroke: P.blue, sw: 1.6 }), path(`M${cx},${cy + SEP}L${x},${cy + SEP}L${x},${cy + 9}`, { stroke: P.orange, sw: 1.6 }));
        if (on) g.append(rect(x - 5, cy - 9, 10, 18, { stroke: P.fg, fill: P.surface2, sw: 1.6, rx: 1 }));
        else g.append(txt(x, cy + 5, "✕", { anchor: "middle", fill: P.red, size: 13 }));
        g.append(txt(x, cy + 26, on ? "120 Ω" : L("none", "无"), { anchor: "middle", fill: on ? P.fg2 : P.red, size: 11 }));
        g.append(rect(x - 18, cy - 20, 36, 52, { fill: "transparent", stroke: "none" }));
        g.addEventListener("click", (ev) => { ev.stopPropagation(); st.term[j] = !st.term[j]; const all = st.term[0] && st.term[1]; if (!all) st.fault = "no-termination"; else if (st.fault === "no-termination") st.fault = "none"; controls(); draw(); });
        svg.append(g);
      });
      // nodes
      for (let k = 0; k <= n; k++) {
        const [x, y] = pos(k), dead = k > cut, bad = fault === "swapped-pair" && k === 3 || fault === "undervoltage" && k > 0 || (dupl && dupl.includes(k));
        const col = k === 0 ? P.fg2 : dead ? P.faint : bad ? P.red : P.green;
        svg.append(rect(x, y, nodeW, nodeH, { stroke: col, fill: P.surface, sw: 1.6, rx: 7 }));
        if (k === 0) { svg.append(txt(x + nodeW / 2, y + 18, "CAN-USB", { anchor: "middle", fill: P.fg, size: 11.5 })); svg.append(txt(x + nodeW / 2, y + 34, L("→ PC", "→ 电脑"), { anchor: "middle", fill: P.muted, size: 11 })); continue; }
        const id = dupl && k === dupl[1] ? ids[dupl[0] - 1] : ids[k - 1];
        svg.append(txt(x + nodeW / 2, y + 18, names[k - 1], { anchor: "middle", fill: dead ? P.faint : P.fg, size: 12.5 }));
        svg.append(txt(x + nodeW / 2, y + 34, `0x${id.toString(16).padStart(2, "0")}/0x${(0x10 + id).toString(16)}`, { anchor: "middle", fill: dead ? P.faint : bad ? P.red : P.muted, size: 10.5, weight: 500 }));
        svg.append(circ(x + nodeW - 8, y + 8, 4, { fill: dead ? P.faint : bad ? P.red : P.green, stroke: "none" }));
      }
      // click between two nodes moves the break
      svg.onclick = (ev) => {
        if (st.fault !== "loose-connector") return;
        const [mx, my] = toSvg(svg, ev);
        let best = null, bd = 40;
        for (let k = 1; k < n; k++) { const a = chain[k], b = chain[k + 1], c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d = Math.hypot(c[0] - mx, c[1] - my); if (d < bd) { bd = d; best = k; } }
        if (best) { st.faultAt = best; draw(); }
      };
      // ---- bus load. Frame length: 108 bits (base frame, 8 data bytes) + 3-bit interframe space = 111 without
      // stuff bits; the frames actually drawn are the real ones of this arm at rest (q = q̇ = τ = 0, official
      // gains of rebotarm_dm.yaml with K_d capped at the MIT range 5), each with its own stuff bits; worst case 135.
      const bl = ArmPhys.busLoad(n, st.rate, st.bitrate), T = bl.period;
      const frames = realFrames(n), bitsReal = frames.reduce((acc, f) => acc + f.bits, 0), loadReal = (bitsReal * st.rate) / st.bitrate, avgReal = bitsReal / frames.length;
      const busyReal = bitsReal / st.bitrate;
      const bx0 = 12, bx1 = W - 12, bw = bx1 - bx0, span = Math.max(T, bl.busyWorst, busyReal) * 1.04, X = (t) => bx0 + (t / span) * bw;
      const [pEl, pH] = para(bx0, loadTop, L(`one control period at ${st.rate} Hz = ${fx(T * 1e3, 2)} ms: ${n} commands + ${n} replies on the bus`, `${st.rate} Hz 下的一个控制周期 = ${fx(T * 1e3, 2)} ms：总线上 ${n} 条指令 + ${n} 条反馈`), W - 24, { fill: P.fg, size: narrow ? 11.5 : 12.5 });
      svg.append(pEl);
      const by = loadTop + pH - 2, bh = 24;
      svg.append(rect(X(0), by, X(T) - X(0), bh, { stroke: P.fg2, fill: P.surface2 }));
      let t0 = 0;
      for (const f of frames) {
        const d = f.bits / st.bitrate;
        svg.append(rect(X(t0) + 0.5, by + 3, Math.max(1, X(d) - X(0) - 1), bh - 6, { fill: f.cmd ? CMD : REP, stroke: "none", rx: 2, opacity: t0 + d > T + 1e-12 ? 0.4 : 1 }));
        t0 += d;
      }
      svg.append(ln(X(bl.busyWorst), by - 4, X(bl.busyWorst), by + bh + 4, P.red, 1.6, { "stroke-dasharray": "4 3" }));
      svg.append(ln(X(T), by - 6, X(T), by + bh + 6, P.fg, 2));
      svg.append(txt(X(T), by + bh + 18, fx(T * 1e3, 2) + " ms", { anchor: X(T) > W - 60 ? "end" : "middle", fill: P.fg, size: 11.5 }));
      const overR = loadReal > 1, overW = bl.loadWorst > 1;
      const lines = [
        [L(`load: ${fx(100 * bl.loadNom, 1)} % with 111-bit frames (no stuff bits) · ${fx(100 * loadReal, 1)} % with these frames (${fx(avgReal, 1)} bits on average) · ${fx(100 * bl.loadWorst, 1)} % worst case, 135 bits (red dashed line)`, `负载：按 111 位的帧（不计填充位）${fx(100 * bl.loadNom, 1)} % · 按这些实际帧（平均 ${fx(avgReal, 1)} 位）${fx(100 * loadReal, 1)} % · 最坏 135 位 ${fx(100 * bl.loadWorst, 1)} %（红色虚线）`), overR ? P.red : overW ? P.orange : P.fg2, 500],
        [L(`a frame = 108 bits (11-bit ID, 8 data bytes, CRC) + 3-bit gap = 111, plus one stuff bit after every 5 equal bits; the frames drawn are this arm's at rest (q = q̇ = τ = 0, official gains); the zero fields code as 0x7FFF / 0x7FF, long runs of ones, so they stuff more than random data (≈ 115 bits)`, `一帧 = 108 位（11 位 ID、8 字节数据、CRC）+ 3 位间隔 = 111 位，每 5 个相同位后再加 1 个填充位；图中画的是这台手臂静止时的实际帧（q = q̇ = τ = 0，官方增益）；零值编码成 0x7FFF / 0x7FF，是一长串 1，所以比随机数据（约 115 位）填充得多`), P.muted, 400],
      ];
      let ly = by + bh + 34;
      for (const [t, col, wgt] of lines) { const wl = Viz.util.wrapText(t, W - 24, narrow ? 10.5 : 11.5, wgt, narrow ? 7 : 4); svg.append(Viz.util.svgLines({ x: bx0, y: ly, fill: col, "font-size": narrow ? 10.5 : 11.5, "font-weight": wgt }, wl, 14)); ly += wl.length * 14 + 4; }
      // ---- arbitration: the host's command to J3 (0x003) and J1's reply (0x011) start in the same bit
      arbTop = ly + 16; Hh = arbTop + 162; svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`);
      const A = { id: 0x003, name: L("host → J3 command 0x003", "主机 → J3 指令 0x003") }, B = { id: 0x011, name: L("J1 reply 0x011", "J1 反馈 0x011") };
      const abits = [0, ...Array.from({ length: 11 }, (_, i) => (A.id >> (10 - i)) & 1)], bbits = [0, ...Array.from({ length: 11 }, (_, i) => (B.id >> (10 - i)) & 1)];
      let lost = -1;
      for (let i = 0; i < 12; i++) if (abits[i] !== bbits[i]) { lost = i; break; }
      const kShow = Math.min(12, st.arb);
      const cw = Math.min(26, (W - (narrow ? 104 : 158)) / 12), ax0 = narrow ? 96 : 150;
      { const [el, hh] = para(8, arbTop, L("arbitration: two nodes start a frame in the same bit; the bus is a wired AND (dominant 0 wins)", "仲裁：两个节点在同一位开始发帧；总线是“线与”，显性 0 获胜"), W - 16, { fill: P.fg, size: narrow ? 11.5 : 12.5 }); svg.append(el); arbTop += hh - 15; Hh = arbTop + 162; svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`); }
      svg.append(txt(ax0 + (cw - 2) / 2, arbTop + 18, "SOF", { anchor: "middle", fill: P.muted, size: 10 }), txt(ax0 + cw + (11 * cw) / 2, arbTop + 18, L("11-bit ID, most significant bit first", "11 位 ID，高位在前"), { anchor: "middle", fill: P.muted, size: 10.5 }));
      [[A, abits, 34], [B, bbits, 60], [{ name: L("bus", "总线") }, abits.map((b, i) => Math.min(b, bbits[i])), 86]].forEach(([who, bb, dy], r) => {
        svg.append(txt(ax0 - 6, arbTop + dy + 4, narrow ? (r === 0 ? "0x003" : r === 1 ? "0x011" : L("bus", "总线")) : who.name, { anchor: "end", fill: r === 2 ? P.fg : P.fg2, size: 11.5 }));
        for (let i = 0; i < kShow; i++) {
          const backedOff = r === 1 && lost >= 0 && i > lost;
          const x = ax0 + i * cw;
          svg.append(rect(x, arbTop + dy - 9, cw - 2, 18, { fill: backedOff ? "none" : bb[i] ? P.surface2 : P.blue, stroke: backedOff ? P.faint : "none", dash: backedOff ? "2 2" : null, rx: 2 }));
          svg.append(txt(x + (cw - 2) / 2, arbTop + dy + 4, backedOff ? "–" : String(bb[i]), { anchor: "middle", fill: backedOff ? P.faint : bb[i] ? P.fg : "#fff", size: 11.5 }));
        }
      });
      if (kShow > lost && lost >= 0) {
        const x = ax0 + lost * cw + cw / 2;
        svg.append(arrow(x, arbTop + 116, x, arbTop + 97, P.red, 1.8, 6));
        const msg = L(`ID bit ${lost} of 11: 0x011 sends 1 but reads 0 → it stops and retries after this frame`, `第 ${lost}/11 个 ID 位：0x011 发 1 却读到 0 → 停发，等这一帧结束再重发`), px = narrow ? 10.5 : 11.5;
        const wl = Viz.util.wrapText(msg, W - 16, px, 600, 2), tw = Math.max(...wl.map((l) => Viz.util.textWidth(l, px, 600)));
        svg.append(Viz.util.svgLines({ x: clamp(x - 30, 8, W - 8 - tw), y: arbTop + 130, fill: P.red, "font-size": px, "font-weight": 600 }, wl, 14));
      }
      // ---- status and read-out
      const nSeen = fault === "loose-connector" ? +st.term[0] : nTerm, R = nSeen >= 2 ? 60 : nSeen === 1 ? 120 : null; // as measured at the CAN-USB end
      const FAULT_SAY = {
        none: () => [L("all motors answer within the period; bus healthy", "所有电机都在周期内反馈；总线正常"), "ok", L("no fault: every command gets its reply within the period", "没有故障：每条指令都在周期内得到反馈")],
        "no-termination": () => [nTerm === 1 ? L("one terminator missing: $R_{HL}$ = 120 Ω instead of 60 Ω — may work on a short bench bus, edges ring and errors appear on the full arm", "少一个终端：$R_{HL}$ = 120 Ω 而不是 60 Ω——短的台架总线也许能用，整臂上边沿振铃、出现错误帧") : L("no terminator: edges decay through kΩ — frames fail at 1 Mbit/s", "没有终端：边沿经 kΩ 级电阻衰减——1 Mbit/s 下帧会出错"), nTerm === 1 ? "warn" : "bad", L("what you see: intermittent missing replies, error counters rising; with power off measure CAN_H–CAN_L: 60 Ω good, 120 Ω one missing, open = none", "现象：偶尔收不到反馈、错误计数上升；断电后量 CAN_H–CAN_L：60 Ω 正常，120 Ω 少一个，开路 = 一个都没有")],
        "loose-connector": () => [L(`connector after ${names[cut - 1]} loose: ${names.slice(cut).join(", ")} lose power and CAN together (XT30 2+2 carries both)`, `${names[cut - 1]} 之后的接头松了：${names.slice(cut).join("、")} 同时失去电源和 CAN（XT30 2+2 两者都走）`), "bad", L(`what you see: no feedback from ${names.slice(cut).join(", ")} (timeouts), their LEDs off; the part still connected keeps only one terminator (tap between two motors to move the break)`, `现象：${names.slice(cut).join("、")} 没有反馈（超时），指示灯熄灭；仍连着的那一段只剩一个终端电阻（点两个电机之间可移动断点）`)],
        "swapped-pair": () => [L(`CAN_H/CAN_L swapped at ${names[2]}: it reads inverted bits and its error frames disturb everyone`, `${names[2]} 处 CAN_H/CAN_L 接反：它读到的位是反的，它发的错误帧干扰所有节点`), "bad", L("what you see: error frames, other motors drop out at random, the swapped node goes bus-off; check the harness against the pin drawing (VCC, GND, CAN_L, CAN_H)", "现象：错误帧，其他电机随机掉线，接反的节点进入 bus-off；按引脚图（VCC、GND、CAN_L、CAN_H）检查线束")],
        undervoltage: () => [L("supply below the under-voltage threshold: every motor leaves enabled mode", "电源低于欠压阈值：所有电机退出使能"), "bad", L("what you see: feedback still arrives but D0 reads ERR = 9 (under-voltage), LEDs blink red, the arm goes limp; the manuals recommend ≥ 15 V (rated 24 V)", "现象：仍有反馈，但 D0 中 ERR = 9（欠压），指示灯红色闪烁，机械臂变软；手册建议电源不低于 15 V（额定 24 V）")],
        "duplicate-id": () => [L(`${names[dupl[0] - 1]} and ${names[dupl[1] - 1]} both have ID 0x0${ids[dupl[0] - 1]}: both obey one command and both reply`, `${names[dupl[0] - 1]} 和 ${names[dupl[1] - 1]} 都是 ID 0x0${ids[dupl[0] - 1]}：两个都执行同一条指令，又同时反馈`), "bad", L("what you see: the two replies start in the same bit with the same ID, collide in the data field → bit errors, or the feedback jumps between two motors; set IDs one motor at a time on the bench", "现象：两条反馈同一 ID 同时开始，在数据段冲突 → 位错误，或反馈在两个电机之间来回跳；在台架上逐个电机设置 ID")],
      }[fault]();
      const healthy = fault === "none";
      if (overR) ui.status(L(`bus overloaded: ${fx(100 * loadReal, 0)} % — ${n} motors at ${st.rate} Hz do not fit in ${st.bitrate / 1e3} kbit/s`, `总线超载：${fx(100 * loadReal, 0)} %——${n} 个电机 ${st.rate} Hz 在 ${st.bitrate / 1e3} kbit/s 下放不下`), "bad");
      else if (overW && healthy) ui.status(L(`fits (${fx(100 * loadReal, 0)} %) but with no margin: worst-case frames would need ${fx(100 * bl.loadWorst, 0)} %`, `放得下（${fx(100 * loadReal, 0)} %），但没有余量：最坏情况的帧需要 ${fx(100 * bl.loadWorst, 0)} %`), "warn");
      else ui.status(FAULT_SAY[0], FAULT_SAY[1]);
      const overSay = L(`what you see: the ${2 * n} frames of one period need ${fx(busyReal * 1e3, 2)} ms but the period is ${fx(T * 1e3, 2)} ms, so replies arrive late or are dropped and the loop really runs slower than ${st.rate} Hz — lower the rate, use fewer motors per bus, or split them over two buses`, `现象：一个周期的 ${2 * n} 帧需要 ${fx(busyReal * 1e3, 2)} ms，而周期只有 ${fx(T * 1e3, 2)} ms，所以反馈迟到或丢失，回路实际跑不到 ${st.rate} Hz——降低频率、每条总线少挂电机，或分成两条总线`);
      ui.say([
        L(`bus load = frames × bits × rate / bitrate = ${bl.frames} × ${fx(avgReal, 1)} × ${st.rate} / ${st.bitrate.toLocaleString("en")} = ${fx(100 * loadReal, 1)} % (111-bit frames ${fx(100 * bl.loadNom, 1)} %, worst case ${fx(100 * bl.loadWorst, 1)} %)`, `总线负载 = 帧数 × 位数 × 频率 / 波特率 = ${bl.frames} × ${fx(avgReal, 1)} × ${st.rate} / ${st.bitrate.toLocaleString("en")} = ${fx(100 * loadReal, 1)} %（111 位的帧 ${fx(100 * bl.loadNom, 1)} %，最坏 ${fx(100 * bl.loadWorst, 1)} %）`),
        R ? L(`resistance CAN_H–CAN_L at the CAN-USB end, power off: ${R} Ω (${R === 60 ? "two 120 Ω in parallel — correct" : "only one terminator reached"})`, `断电时在 CAN-USB 端量 CAN_H–CAN_L：${R} Ω（${R === 60 ? "两个 120 Ω 并联——正确" : "只连着一个终端"}）`) : L("resistance CAN_H–CAN_L with power off: open (kΩ) — no terminator", "断电时 CAN_H–CAN_L 间电阻：开路（kΩ 级）——没有终端"),
        L("where the 120 Ω sit on this arm is not documented (Seeed FAQ: a DIP switch on the CAN module) — check your hardware, then measure", "这台机械臂的 120 Ω 装在哪里，官方资料没有写（Seeed FAQ：CAN 模块上有拨码开关）——检查你的硬件，再用万用表量"),
        overR ? overSay : null,
        overR && healthy ? null : FAULT_SAY[2],
      ]);
      ui.legend([[P.blue, "CAN_H"], [P.orange, "CAN_L"], [CMD, L("command frame (ID = motor ID 0x01 …)", "指令帧（ID = 电机 ID 0x01 …）")], [REP, L("reply frame (ID = master ID 0x11 …)", "反馈帧（ID = 主机 ID 0x11 …）")], [P.fg, L("120 Ω terminator (tap to remove)", "120 Ω 终端（点击可去掉）")], [P.blue, L("bit cell: dominant 0", "位格：显性 0")]]);
      ui.caption(L("Do: change the motors and the rate, tap a terminator, pick a fault, press “arbitration”. Notice: 7 motors × 2 frames at 500 Hz already fill 78–84 % of 1 Mbit/s (111 bits without stuff bits, about 121 with the stuff bits of these frames), so 1 kHz on one bus is impossible; the lower ID wins arbitration, so commands (0x001…) beat replies (0x011…). IDs follow rebotarm_dm.yaml.",
        "操作：改电机数和频率，点一下终端电阻，选一个故障，按“仲裁”。注意：7 个电机 × 2 帧在 500 Hz 下已占 1 Mbit/s 的 78–84 %（不计填充位每帧 111 位，算上这些帧的填充位约 121 位），所以一条总线上跑 1 kHz 不可能；ID 小的赢得仲裁，所以指令（0x001…）优先于反馈（0x011…）。ID 取自 rebotarm_dm.yaml。"));
    }
    function draw() { if (mode === "signal") drawSignal(); else if (mode === "frame") drawFrame(); else drawBus(); }
    tick = (dt) => {
      if (mode === "frame" && st.packF < 64) { st.packF = Math.min(64, st.packF + dt * 18); st.packK = Math.floor(st.packF); draw(); return st.packF < 64; }
      if (mode === "bus" && st.arbF < 12) { st.arbF = Math.min(12, st.arbF + dt * 3); st.arb = Math.floor(st.arbF); draw(); return st.arbF < 12; }
      return false;
    };
    controls();
    draw();
    ui.onResize(draw);
  });
  // ================================================================== impedance
  // Live 2-D physics, integrated at ≤ 0.25 ms with the controller sampled at `rate_hz` (ArmPhys).
  // mode "joint": the B601 elbow (J3) carrying forearm, wrist and gripper under the MIT law; push it,
  //   toggle gravity compensation, lower the rate or raise K_d until the sampled loop goes unstable;
  // mode "cartesian": J2–J3 as a planar arm with τ = Jᵀ(K(x* − x) − D ẋ) + ĝ, a target, a wall, the
  //   contact force and the stiffness ellipse (or the MIT joint law for comparison);
  // mode "admittance": one hand direction, impedance and admittance side by side, pushed against a wall;
  // mode "teleop": leader and follower elbows, unilateral / position–position / position–force.
  // cfg: mode, kp, kd, rate_hz, delay_ms, gravity_comp, scale, height.
  Viz.register("impedance", (root, cfg) => {
    const ui = ui2d(root, cfg), P = pal(), A = ArmPhys, DEG = Math.PI / 180;
    const mode = ["joint", "cartesian", "admittance", "teleop"].includes(cfg.mode) ? cfg.mode : "joint";
    const svg = s("svg", { class: "viz-svg", style: "touch-action:none;user-select:none;-webkit-user-select:none" });
    ui.box.append(svg);
    const num = (v, d) => (Number.isFinite(+v) ? +v : d);
    let M = null; // the mode: { step(dt), draw(), down(p), move(p), up() }
    const run = runner(root, (dt) => { M.step(dt); M.draw(); return true; });
    let dragging = false;
    svg.addEventListener("pointerdown", (ev) => { const p = toSvg(svg, ev); if (M.down && M.down(p)) { dragging = true; try { svg.setPointerCapture(ev.pointerId); } catch {} ev.preventDefault(); } });
    svg.addEventListener("pointermove", (ev) => { if (dragging && M.move) M.move(toSvg(svg, ev)); });
    const up = () => { if (dragging && M.up) M.up(); dragging = false; };
    svg.addEventListener("pointerup", up); svg.addEventListener("pointercancel", up);
    // strip chart: series [{ data: [[t, v]…], color, dash }] over the last `span` s, y range yr, zero line, limit lines
    function strip(x, y, w, hh, series, yr, o = {}) {
      const g = s("g", {});
      g.append(rect(x, y, w, hh, { stroke: P.border, fill: "none", rx: 3 }));
      const tEnd = o.tEnd, span = o.span || 4, X = (t) => x + w - ((tEnd - t) / span) * w, Y = (v) => y + hh - ((clamp(v, yr[0], yr[1]) - yr[0]) / (yr[1] - yr[0])) * hh;
      if (yr[0] < 0 && yr[1] > 0) g.append(ln(x, Y(0), x + w, Y(0), P.border, 1));
      for (const lim of o.lines || []) g.append(ln(x, Y(lim), x + w, Y(lim), P.red, 1, { "stroke-dasharray": "4 3", opacity: 0.7 }));
      for (const se of series) { const pts = se.data.filter((d) => d[0] >= tEnd - span).map((d) => [X(d[0]), Y(d[1])]); if (pts.length > 1) g.append(path(poly(pts), { stroke: se.color, sw: se.w || 1.8, dash: se.dash })); }
      if (o.label) g.append(txt(x, y - 5, o.label, { fill: P.muted, size: 11 }));
      if (o.ticks) for (const v of o.ticks) g.append(txt(x - 4, Y(v) + 4, fx(v, 0), { anchor: "end", fill: P.muted, size: 10.5, weight: 400 }));
      svg.append(g);
    }
    const pushHist = (arr, item, tEnd, span = 4.2) => { arr.push(item); while (arr.length && arr[0][0] < tEnd - span) arr.shift(); };
    // a link drawn as a rounded bar
    const bar = (x1, y1, x2, y2, w, fill, stroke) => { const a = Math.atan2(y2 - y1, x2 - x1), nx = -Math.sin(a) * w / 2, ny = Math.cos(a) * w / 2; return s("path", { d: `M${x1 + nx},${y1 + ny}L${x2 + nx},${y2 + ny}A${w / 2},${w / 2} 0 0 0 ${x2 - nx},${y2 - ny}L${x1 - nx},${y1 - ny}A${w / 2},${w / 2} 0 0 0 ${x1 + nx},${y1 + ny}Z`, fill, stroke, "stroke-width": 1.4 }); };
    const motorDisc = (x, y, r) => [circ(x, y, r, { fill: P.surface2, stroke: P.fg2, sw: 2 }), circ(x, y, r * 0.3, { fill: P.fg2, stroke: "none" })];
    // curved torque arrow around (x, y) for a torque τ (+ counter-clockwise on screen = up); radius r
    function torqueArc(x, y, r, tau, tmax, color) {
      if (Math.abs(tau) < 1e-3) return null;
      const sweep = clamp(Math.abs(tau) / tmax, 0.08, 1) * 1.6 * Math.PI, a0 = -0.4 * Math.PI, sg = Math.sign(tau);
      const pts = []; for (let i = 0; i <= 24; i++) { const a = a0 + sg * (i / 24) * sweep; pts.push([x + r * Math.cos(a), y - r * Math.sin(a)]); }
      const g = s("g", {}); g.append(path(poly(pts), { stroke: color, sw: 3 }));
      const [ex, ey] = pts[24], [px, py] = pts[22];
      g.append(s("path", { d: arrowPath(px, py, ex, ey, 9), stroke: color, "stroke-width": 3, fill: "none", "stroke-linecap": "round" }));
      return g;
    }
    const hatchWall = (x, y0, y1, dir = 1) => { const g = s("g", {}); g.append(ln(x, y0, x, y1, P.fg2, 2.5)); for (let y = y0 + 6; y < y1; y += 11) g.append(ln(x, y, x + dir * 9, y - 8, P.fg2, 1.1)); return g; };

    // ---------------------------------------------------------- joint
    function jointMode() {
      const J = A.jointInertia(), j3 = A.B601.j3, rate0 = clamp(num(cfg.rate_hz, 500), 10, 1000);
      // the controller sees q from the 14-bit output encoder (step 2π/16384): the small excitation a real sensor has
      const p = { kp: clamp(num(cfg.kp, 120), 0, 300), kd: clamp(num(cfg.kd, 8), 0, 40), rate: rate0, gravComp: !!cfg.gravity_comp, tauMax: A.J4340P.peak, qd: 0, dqd: 0, delaySteps: 0, b: 0, qStep: (2 * Math.PI) / 16384 };
      const hasDelay = cfg.delay_ms != null && Number.isFinite(+cfg.delay_ms);
      let delayMs = hasDelay ? clamp(+cfg.delay_ms, 0, 100) : 0;
      const setDelay = () => { p.delaySteps = Math.round((delayMs / 1000) * p.rate); };
      setDelay();
      let S = A.makeJoint(p), hist = [], push = null, pushT = 0, extTau = 0, extF = null;
      const reset = () => { S = A.makeJoint(p); S.q = p.qd - (p.gravComp ? 0 : S.mgl / Math.max(p.kp, 1)); hist = []; };
      reset();
      const geo = () => { const W = ui.width(), narrow = W < 600, Hp = narrow ? 280 : 330; const cx = narrow ? W * 0.3 : Math.min(W * 0.2, 170), cy = Hp * 0.5, Lpx = Math.min(narrow ? W * 0.6 : W * 0.4, Hp * 0.6) / j3.reach; return { W, narrow, Hp, cx, cy, Lpx, H: Hp + (narrow ? 170 : 0) }; };
      let G = geo();
      const tipOf = (q, r) => [G.cx + r * G.Lpx * Math.cos(q), G.cy - r * G.Lpx * Math.sin(q)];
      function step(dt) {
        let ext = 0;
        if (push) { const r = push.r, tip = tipOf(S.q, r), F = [(push.x - tip[0]) / G.Lpx * 300, -(push.y - tip[1]) / G.Lpx * 300]; extF = { r, F }; ext = r * (-Math.sin(S.q) * F[0] + Math.cos(S.q) * F[1]); }
        else if (pushT > 0) { pushT -= dt; extF = { r: j3.reach, F: [0, -10] }; ext = j3.reach * -10 * Math.cos(S.q); }
        else extF = null;
        extTau = ext;
        const n = Math.max(1, Math.round(dt / (1 / 240)));
        for (let i = 0; i < n; i++) S.step(dt / n, ext);
        pushHist(hist, [S.t, S.q / DEG, S.tau], S.t);
      }
      for (let i = 0; i < 240; i++) step(1 / 60); // open settled, with 4 s of history
      function draw() {
        G = geo();
        const { W, narrow, Hp, cx, cy, Lpx } = G;
        svg.setAttribute("viewBox", `0 0 ${W} ${G.H}`);
        svg.replaceChildren();
        // target ghost, link, COM, weight, torque
        const qd = p.qd, q = S.q;
        const [gx, gy] = tipOf(qd, j3.reach);
        svg.append(ln(cx, cy, gx, gy, P.target, 2, { "stroke-dasharray": "7 5" }));
        svg.append(txt(gx + 8, gy + 4, L("target $q^*$", "目标 $q^*$"), { fill: P.target, size: 12 }));
        const [ex, ey] = tipOf(q, A.B601.l2), [tx, ty] = tipOf(q, j3.reach);
        svg.append(bar(cx, cy, ex, ey, 22, P.surface2, P.fg2), bar(ex, ey, tx, ty, 14, P.surface2, P.fg2));
        svg.append(circ(ex, ey, 6, { fill: P.surface, stroke: P.fg2, sw: 1.6 }));
        // gripper fingers
        const a = q, fxv = Math.cos(a), fyv = -Math.sin(a), nx = -fyv, ny = fxv;
        svg.append(ln(tx + nx * 7, ty + ny * 7, tx + nx * 7 + fxv * 16, ty + ny * 7 + fyv * 16, P.fg2, 3), ln(tx - nx * 7, ty - ny * 7, tx - nx * 7 + fxv * 16, ty - ny * 7 + fyv * 16, P.fg2, 3));
        svg.append(...motorDisc(cx, cy, 17));
        const [mx, my] = tipOf(q, j3.lc), wlen = 42;
        svg.append(arrow(mx, my, mx, my + wlen, P.gravity, 2.6, 8), txt(mx + 6, my + wlen - 2, L(`$m g$ = ${fx(j3.m * A.G0, 1)} N`, `$m g$ = ${fx(j3.m * A.G0, 1)} N`), { fill: P.gravity, size: 11.5 }));
        svg.append(circ(mx, my, 6, { fill: P.com, stroke: "#fff", sw: 1.5 }));
        const arc = torqueArc(cx, cy, 30, S.tau, p.tauMax, P.torque);
        if (arc) svg.append(arc);
        svg.append(txt(cx - 34, cy + 52, `$\\tau$ = ${fx(S.tau, 1)} N·m`, { fill: P.torque, size: 12.5, anchor: "middle" }));
        if (extF) { const [px, py] = tipOf(q, extF.r), k = 3.2; svg.append(arrow(px, py, px + extF.F[0] * k, py - extF.F[1] * k, P.force, 2.8, 9)); svg.append(txt(px + extF.F[0] * k + 6, py - extF.F[1] * k + 4, `${fx(Math.hypot(...extF.F), 1)} N`, { fill: P.force, size: 12 })); }
        svg.append(txt(cx, cy + 74, L(`angle from horizontal $q$ = ${fx(q / DEG, 1)}°`, `与水平夹角 $q$ = ${fx(q / DEG, 1)}°`), { fill: P.fg2, size: 12, anchor: "middle" }));
        // strip charts
        const sx = narrow ? 44 : Math.max(cx + j3.reach * Lpx + 60, W * 0.58), sw = W - sx - 10, sh = narrow ? 56 : (Hp - 70) / 2;
        const sy1 = narrow ? Hp + 20 : 22, sy2 = sy1 + sh + 30;
        const qs = hist.map((d) => [d[0], d[1]]), ts = hist.map((d) => [d[0], d[2]]);
        const qr = [Math.min(-10, ...qs.map((d) => d[1])) - 2, Math.max(10, ...qs.map((d) => d[1])) + 2];
        strip(sx, sy1, sw, sh, [{ data: qs, color: P.blue }, { data: hist.map((d) => [d[0], p.qd / DEG]), color: P.target, dash: "5 4", w: 1.4 }], qr, { tEnd: S.t, label: L("angle $q$ (°), last 4 s", "角度 $q$（°），最近 4 s"), ticks: Viz.util.niceTicks(qr[0], qr[1], 3) });
        strip(sx, sy2, sw, sh, [{ data: ts, color: P.torque }], [-p.tauMax * 1.1, p.tauMax * 1.1], { tEnd: S.t, lines: [p.tauMax, -p.tauMax], label: L(`torque $\\tau$ (N·m), limit ±${p.tauMax}`, `力矩 $\\tau$（N·m），限幅 ±${p.tauMax}`), ticks: [p.tauMax, 0, -p.tauMax] });
        // stability: the analytic radius of the sampled loop (double integrator, delay m samples)
        const T = 1 / p.rate, kdMax = A.kdLimit(J, p.kp, T, p.delaySteps), rho = A.sampledPDRadius(J, p.kp, p.kd, T, p.delaySteps);
        const recent = hist.filter((d) => d[0] > S.t - 1), swing = recent.length ? Math.max(...recent.map((d) => d[1])) - Math.min(...recent.map((d) => d[1])) : 0, sat = recent.filter((d) => Math.abs(d[2]) >= p.tauMax - 1e-6).length > recent.length * 0.3;
        if (rho > 1) ui.status(L(`unstable: the sampled loop amplifies every swing ($|z|$ = ${fx(rho, 2)} > 1) — ${p.kd > kdMax ? `$K_d$ = ${fx(p.kd, 1)} > ${fx(kdMax, 1)}` : `$K_d$ < $K_p T/2$`}${sat ? L(", the motor buzzes at its torque limit", "，电机在力矩限幅处来回抖") : ""}`, `不稳定：采样回路每摆一次都放大（$|z|$ = ${fx(rho, 2)} > 1）——${p.kd > kdMax ? `$K_d$ = ${fx(p.kd, 1)} > ${fx(kdMax, 1)}` : `$K_d$ < $K_p T/2$`}${sat ? "，电机在力矩限幅处来回抖" : ""}`), "bad");
        else if (S.clipped) ui.status(L("torque limit reached: the motor gives its peak 27 N·m and no more", "达到力矩上限：电机只能给出峰值 27 N·m"), "warn");
        else if (extF) ui.status(L(`you push ${fx(Math.hypot(...extF.F), 1)} N; the spring answers with $K_p \\Delta q$ = ${fx(p.kp * (p.qd - S.q), 1)} N·m`, `你推了 ${fx(Math.hypot(...extF.F), 1)} N；弹簧回以 $K_p \\Delta q$ = ${fx(p.kp * (p.qd - S.q), 1)} N·m`), "info");
        else if (!p.gravComp && Math.abs(p.qd - S.q) > 0.5 * DEG) ui.status(L(`sags ${fx((p.qd - S.q) / DEG, 1)}° below the target: the spring must hold the weight ($\\Delta q = g/K_p$)`, `比目标低 ${fx((p.qd - S.q) / DEG, 1)}°：弹簧要扛住重力（$\\Delta q = g/K_p$）`), "warn");
        else ui.status(swing > 2 ? L("settling", "正在稳定下来") : L("holds the target: drag the link to feel the spring", "停在目标上：拖动连杆感受弹簧"), "ok");
        const gq = S.mgl * Math.cos(S.q);
        ui.say([
          `$\\tau = K_p (q^* - q) + K_d (\\dot q^* - \\dot q) + \\tau_{ff}$ = ${fx(p.kp, 0)} × ${fp(p.qd - S.q, 3)} + ${fx(p.kd, 1)} × ${fp(-S.dq, 3)} + ${fp(p.gravComp ? gq : 0, 2)} = ${fx(S.tauRaw, 2)} N·m${S.clipped ? L(" → clipped to ", " → 限幅为 ") + fx(S.tau, 1) : ""}`,
          L(`gravity torque $m g l_c \\cos q$ = ${fx(j3.m, 3)} × 9.81 × ${fx(j3.lc, 3)} × cos(${fx(S.q / DEG, 1)}°) = ${fx(gq, 2)} N·m${p.gravComp ? " — sent as $\\tau_{ff}$" : " — not compensated"}`, `重力力矩 $m g l_c \\cos q$ = ${fx(j3.m, 3)} × 9.81 × ${fx(j3.lc, 3)} × cos(${fx(S.q / DEG, 1)}°) = ${fx(gq, 2)} N·m${p.gravComp ? "——作为 $\\tau_{ff}$ 发送" : "——没有补偿"}`),
          L(`$J$ = ${fx(j3.I, 3)} (links, URDF) + $40^2$ × 2.0e-5 (rotor) = ${fx(J, 3)} kg·m²; $T$ = 1/${fx(p.rate, 0)} Hz = ${fx(T * 1e3, 1)} ms; stable while $K_p T/2 < K_d < 2J/T$ = ${fx(2 * J / T, 1)}${p.delaySteps ? L(`, with ${p.delaySteps} sample(s) delay $K_d$ < ${Number.isFinite(kdMax) ? fx(kdMax, 1) : "—"}`, `，延迟 ${p.delaySteps} 个采样时 $K_d$ < ${Number.isFinite(kdMax) ? fx(kdMax, 1) : "—"}`) : ""}`, `$J$ = ${fx(j3.I, 3)}（连杆，URDF）+ $40^2$ × 2.0e-5（转子）= ${fx(J, 3)} kg·m²；$T$ = 1/${fx(p.rate, 0)} Hz = ${fx(T * 1e3, 1)} ms；稳定条件 $K_p T/2 < K_d < 2J/T$ = ${fx(2 * J / T, 1)}${p.delaySteps ? `，延迟 ${p.delaySteps} 个采样时 $K_d$ < ${Number.isFinite(kdMax) ? fx(kdMax, 1) : "—"}` : ""}`),
          p.kd > ArmPhys.KD_MAX && L(`$K_d$ = ${fx(p.kd, 1)} is above the 0–5 range of an MIT frame (DM_CAN.py); rebotarm_dm.yaml sets 8 for J1–J3, and how its driver (motorbridge, not in the sources) sends that is not known`, `$K_d$ = ${fx(p.kd, 1)} 超出 MIT 帧的 0–5 范围（DM_CAN.py）；rebotarm_dm.yaml 给 J1–J3 设的是 8，它的驱动（motorbridge，源码里没有）如何发送未知`),
          L(`stiffness felt at the gripper ≈ $K_p / r^2$ = ${fx(p.kp / (j3.reach * j3.reach), 0)} N/m (r = ${j3.reach} m): 10 N there moves it ${fx(1000 * 10 / Math.max(1e-9, p.kp / (j3.reach * j3.reach)), 0)} mm`, `夹爪处感到的刚度 ≈ $K_p / r^2$ = ${fx(p.kp / (j3.reach * j3.reach), 0)} N/m（r = ${j3.reach} m）：在那里推 10 N，它移动 ${fx(1000 * 10 / Math.max(1e-9, p.kp / (j3.reach * j3.reach)), 0)} mm`),
        ]);
        ui.legend([[P.blue, L("angle $q$", "角度 $q$")], [P.target, L("target $q^*$", "目标 $q^*$"), true], [P.torque, L("motor torque $\\tau$", "电机力矩 $\\tau$")], [P.com, L("centre of mass (forearm + wrist + gripper)", "质心（小臂 + 手腕 + 夹爪）")], [P.gravity, L("weight", "重力")], [P.force, L("your push", "你的推力")]]);
        ui.caption(L("Do: drag the link (or press “push 10 N”) and let go; switch gravity compensation; then lower the loop rate or raise $K_d$. Notice: $K_p$ acts like a spring and $K_d$ like a damper, without $\\tau_{ff} = g(q)$ the arm sags by $g/K_p$, and above $K_d = 2J/T$ the sampled law over-corrects each sample and the joint buzzes. In MIT mode the driver evaluates this law itself, much faster than the CAN rate; the limit matters when you close the loop on the PC.",
          "操作：拖动连杆（或按“推 10 N”）再松手；切换重力补偿；再把控制频率调低或把 $K_d$ 调大。注意：$K_p$ 像弹簧、$K_d$ 像阻尼器；没有 $\\tau_{ff} = g(q)$ 时手臂会下垂 $g/K_p$；$K_d$ 超过 $2J/T$ 后，采样控制律每一拍都过度修正，关节开始抖动。MIT 模式下这条控制律由驱动器自己算，比 CAN 的频率快得多；当你在电脑上闭环时，这个上限才起作用。"));
      }
      function down(pt) {
        const q = S.q, [cx, cy] = [G.cx, G.cy];
        const r = ((pt[0] - cx) * Math.cos(q) - (pt[1] - cy) * Math.sin(q)) / G.Lpx, off = Math.abs((pt[0] - cx) * Math.sin(q) + (pt[1] - cy) * Math.cos(q));
        if (r < 0.05 || r > j3.reach + 0.06 || off > 30) return false;
        push = { r: Math.min(r, j3.reach), x: pt[0], y: pt[1] }; run.start(); return true;
      }
      const move = (pt) => { if (push) { push.x = pt[0]; push.y = pt[1]; } };
      const upf = () => { push = null; };
      ui.ctrls.replaceChildren();
      ui.btn(L("push 10 N", "推 10 N"), () => { pushT = 0.6; run.start(); });
      ui.toggle(L("gravity compensation $\\tau_{ff} = g(q)$", "重力补偿 $\\tau_{ff} = g(q)$"), p.gravComp, (on) => { p.gravComp = on; run.start(); });
      ui.btn(L("reset", "重置"), () => { reset(); draw(); });
      ui.slider("$K_p$ (N·m/rad)", { min: 0, max: 300, value: p.kp, step: 1 }, (v) => { p.kp = v; run.start(); });
      ui.slider("$K_d$ (N·m·s/rad)", { min: 0, max: 40, value: p.kd, step: 0.1 }, (v) => { p.kd = v; S.q += 0.002; run.start(); });
      ui.slider(L("loop rate $f_s$ (Hz)", "控制频率 $f_s$（Hz）"), { min: 10, max: 1000, value: p.rate }, (v) => { p.rate = Math.round(v); setDelay(); S.q += 0.002; run.start(); }, true);
      ui.slider(L("target $q^*$ (°)", "目标 $q^*$（°）"), { min: -60, max: 60, value: 0, step: 1 }, (v) => { p.qd = v * DEG; run.start(); });
      if (hasDelay) ui.slider(L("measurement delay (ms)", "测量延迟（ms）"), { min: 0, max: 100, value: delayMs, step: 1 }, (v) => { delayMs = v; setDelay(); run.start(); });
      return { step, draw, down, move, up: upf };
    }

    // ---------------------------------------------------------- cartesian
    function cartMode() {
      const arm = A.arm2(), P6 = A.B601;
      let K = clamp(num(cfg.kp, 400), 0, 1500), D = clamp(num(cfg.kd, 30), 0, 120), rate = clamp(num(cfg.rate_hz, 500), 10, 1000), law = "cartesian", gComp = cfg.gravity_comp !== false, wallOn = true;
      const wall = 0.36, target = [0.42, 0.12];
      const kqOf = () => [K * 0.25 * 0.25, K * 0.25 * 0.25];
      // b = 0.1 N·m·s/rad joint friction (illustrative); wall 20 kN/m, 60 N·s/m (illustrative)
      const params = () => ({ q0: S ? S.q : arm.ik([0.33, 0.12]), law, target, K: [K, K], D, kq: kqOf(), dq: [D * 0.0625, D * 0.0625], rate, tauMax: 27, b: 0.1, wall: wallOn ? wall : null, kw: 2e4, cw: 60, gComp });
      let S = null;
      S = A.makeArm(params());
      const rebuild = () => { const o = S; S = A.makeArm(params()); S.q = o.q.slice(); S.dq = o.dq.slice(); S.t = o.t; S.tNext = o.tNext; };
      let hist = [], drag = null, pushP = null;
      const geo = () => { const W = ui.width(), narrow = W < 560, H = narrow ? 300 : 340, sc = Math.min((W - (narrow ? 20 : 260)) / 0.62, (H - 50) / 0.62); return { W, narrow, H, sc, ox: narrow ? 40 : 60, oy: H * 0.62 }; };
      let G = geo();
      const toPx = (x) => [G.ox + x[0] * G.sc, G.oy - x[1] * G.sc], toM = (pt) => [(pt[0] - G.ox) / G.sc, (G.oy - pt[1]) / G.sc];
      function step(dt) {
        let e = [0, 0];
        if (pushP) { const hand = arm.fk(S.q).hand; e = [(pushP[0] - hand[0]) * 400, (pushP[1] - hand[1]) * 400]; }
        const n = Math.max(1, Math.round(dt * 240));
        for (let i = 0; i < n; i++) S.step(dt / n, e);
        const hand = arm.fk(S.q).hand;
        pushHist(hist, [S.t, -S.f[0], hand[0]], S.t);
      }
      for (let i = 0; i < 240; i++) step(1 / 60); // open settled against the wall, with 4 s of history
      function draw() {
        G = geo();
        const { W, narrow, H, sc } = G;
        svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
        svg.replaceChildren();
        const { elbow, hand } = arm.fk(S.q), sh = toPx([0, 0]), el = toPx(elbow), hd = toPx(hand), tg = toPx(target);
        // floor and pedestal
        svg.append(ln(10, G.oy + 0.14 * sc, W - 10, G.oy + 0.14 * sc, P.border, 1.5));
        svg.append(rect(sh[0] - 18, sh[1], 36, 0.14 * sc, { fill: P.surface2, stroke: P.fg2, rx: 3 }));
        if (wallOn) { const wx = toPx([wall, 0])[0]; svg.append(hatchWall(wx, 14, G.oy + 0.14 * sc, 1)); svg.append(txt(wx + 12, 26, L("wall", "墙"), { fill: P.fg2, size: 12 })); }
        // stiffness ellipse at the hand: semi-axes ∝ eigenvalues (N/m)
        const Kx = S.stiffness(), ev = A.eig2(Kx), kscale = 40 / 600;
        const r1 = clamp(ev.vals[0] * kscale, 2, 140), r2 = clamp(ev.vals[1] * kscale, 2, 140), ang = Math.atan2(-ev.vecs[0][1], ev.vecs[0][0]) / DEG;
        svg.append(s("ellipse", { cx: hd[0], cy: hd[1], rx: r1, ry: r2, transform: `rotate(${ang} ${hd[0]} ${hd[1]})`, fill: P.teal, "fill-opacity": 0.12, stroke: P.teal, "stroke-width": 1.6 }));
        // spring hand → target
        const zig = []; const nz2 = 10; for (let i = 0; i <= nz2; i++) { const t = i / nz2, x = hd[0] + (tg[0] - hd[0]) * t, y = hd[1] + (tg[1] - hd[1]) * t, dx = tg[0] - hd[0], dy = tg[1] - hd[1], l = Math.hypot(dx, dy) || 1, o = i === 0 || i === nz2 ? 0 : (i % 2 ? 5 : -5); zig.push([x - (dy / l) * o, y + (dx / l) * o]); }
        svg.append(path(poly(zig), { stroke: P.target, sw: 1.6, opacity: 0.8 }));
        svg.append(bar(sh[0], sh[1], el[0], el[1], 20, P.surface2, P.fg2), bar(el[0], el[1], hd[0], hd[1], 16, P.surface2, P.fg2));
        svg.append(...motorDisc(sh[0], sh[1], 14), ...motorDisc(el[0], el[1], 12));
        svg.append(circ(hd[0], hd[1], 7, { fill: P.fg2, stroke: P.surface, sw: 2 }));
        svg.append(txt(sh[0] - 4, sh[1] + 32, "J2", { fill: P.muted, size: 11, anchor: "end" }), txt(el[0], el[1] - 18, "J3", { fill: P.muted, size: 11, anchor: "middle" }));
        // target handle
        svg.append(circ(tg[0], tg[1], 16, { fill: P.target, stroke: "none", opacity: 0.18 }), circ(tg[0], tg[1], 7, { fill: P.target, stroke: "#fff", sw: 1.5 }));
        svg.append(txt(tg[0] + 12, tg[1] - 12, L("target $x^*$ (drag)", "目标 $x^*$（拖动）"), { fill: P.target, size: 12 }));
        // contact force on the hand
        const fc = -S.f[0];
        if (fc > 0.05) { const k = 2.2; svg.append(arrow(hd[0], hd[1], hd[0] - fc * k, hd[1], P.force, 3, 9), txt(hd[0] - fc * k - 6, hd[1] - 10, `${fx(fc, 1)} N`, { anchor: "end", fill: P.force, size: 12.5 })); }
        if (pushP) { const pp = toPx(pushP); svg.append(arrow(hd[0], hd[1], pp[0], pp[1], P.force, 2, 8, { opacity: 0.6 })); }
        // strip: contact force
        if (!narrow) {
          const sx = W - 230, sy = 40;
          strip(sx, sy, 216, 90, [{ data: hist.map((d) => [d[0], d[1]]), color: P.force }], [0, Math.max(10, ...hist.map((d) => d[1])) * 1.15], { tEnd: S.t, label: L("contact force (N), last 4 s", "接触力（N），最近 4 s") });
        }
        const v = A.mv2(arm.jac(S.q), S.dq), pen = hand[0] - wall, Lam = S.lambda(), lmin = A.eig2(Lam).vals[1];
        const Fspring = [K * (target[0] - hand[0]), K * (target[1] - hand[1])];
        const inContact = wallOn && pen > -0.001;
        if (S.clipped) ui.status(L("a joint is at its 27 N·m limit: the hand cannot give more force", "有关节达到 27 N·m 上限：手不能再加力"), "warn");
        else if (inContact && law === "joint") ui.status(L(`touching the wall: $f$ = ${fx(fc, 1)} N, not $K \\Delta x$ = ${fx(K * (target[0] - hand[0]), 1)} N — the joint spring is an ellipse, so the hand also slid ${fx(100 * Math.abs(hand[1] - target[1]), 1)} cm along the wall`, `顶在墙上：$f$ = ${fx(fc, 1)} N，不等于 $K \\Delta x$ = ${fx(K * (target[0] - hand[0]), 1)} N——关节弹簧是椭圆，手还沿墙滑开了 ${fx(100 * Math.abs(hand[1] - target[1]), 1)} cm`), "ok");
        else if (inContact) ui.status(L(`touching the wall: $f$ = ${fx(fc, 1)} N ≈ $K \\Delta x$ = ${fx(K, 0)} × ${fx(100 * (target[0] - hand[0]), 1)} cm`, `顶在墙上：$f$ = ${fx(fc, 1)} N ≈ $K \\Delta x$ = ${fx(K, 0)} × ${fx(100 * (target[0] - hand[0]), 1)} cm`), "ok");
        else ui.status(L("free motion: the hand is pulled towards the target like a spring — drag the target into the wall", "自由运动：手像被弹簧拉着靠向目标——把目标拖进墙里"), "info");
        const tau = S.tau;
        ui.say([
          law === "joint" ? L(`joint law (MIT on J2, J3): $\\tau = K_q (q^* - q) - D_q \\dot q + \\hat g$, $K_q$ = $K$·(0.25 m)² = ${fx(kqOf()[0], 1)} N·m/rad, $q^*$ from IK of $x^*$`, `关节律（J2、J3 用 MIT）：$\\tau = K_q (q^* - q) - D_q \\dot q + \\hat g$，$K_q$ = $K$·(0.25 m)² = ${fx(kqOf()[0], 1)} N·m/rad，$q^*$ 由 $x^*$ 逆解`) : `$\\tau = J^\\top (K (x^* - x) - D \\dot x) + \\hat g(q)$: $K (x^* - x)$ = (${fx(Fspring[0], 1)}, ${fx(Fspring[1], 1)}) N → $\\tau$ = (${fx(tau[0], 2)}, ${fx(tau[1], 2)}) N·m`,
          L(`hand $x$ = (${fx(hand[0], 3)}, ${fx(hand[1], 3)}) m, target (${fx(target[0], 3)}, ${fx(target[1], 3)}) m${wallOn ? `, wall at ${wall} m` : ""}; contact force ${fx(fc, 1)} N`, `手 $x$ = (${fx(hand[0], 3)}, ${fx(hand[1], 3)}) m，目标 (${fx(target[0], 3)}, ${fx(target[1], 3)}) m${wallOn ? `，墙在 ${wall} m` : ""}；接触力 ${fx(fc, 1)} N`),
          L(`stiffness ellipse: ${fx(ev.vals[0], 0)} and ${fx(ev.vals[1], 0)} N/m along its axes${law === "joint" ? " — $J^{-\\top} K_q J^{-1}$ changes with the pose" : " — the $K$ you chose, the same in every direction"}`, `刚度椭圆：沿两个主轴分别为 ${fx(ev.vals[0], 0)} 和 ${fx(ev.vals[1], 0)} N/m${law === "joint" ? "——$J^{-\\top} K_q J^{-1}$ 随姿态改变" : "——就是你选的 $K$，各个方向一样"}`),
          L(`model: J2–J3 of the B601, upper arm 0.264 m, forearm 0.249 m in this plane; link masses from the URDF, wrist + gripper (1.77 kg) lumped at the hand; apparent mass at the hand ${fx(lmin, 2)}–${fx(A.eig2(Lam).vals[0], 2)} kg; wall 20 kN/m`, `模型：B601 的 J2–J3，大臂 0.264 m，小臂在此平面内 0.249 m；连杆质量取自 URDF，手腕 + 夹爪（1.77 kg）集中在手部；手部的等效质量 ${fx(lmin, 2)}–${fx(A.eig2(Lam).vals[0], 2)} kg；墙刚度 20 kN/m`),
        ]);
        ui.legend([[P.target, L("target $x^*$ and the virtual spring", "目标 $x^*$ 与虚拟弹簧")], [P.teal, L("stiffness ellipse (force per displacement)", "刚度椭圆（单位位移对应的力）")], [P.force, L("wall force on the hand", "墙对手的力")]]);
        ui.caption(L("Do: drag the pink target into the wall, change $K$, then switch to the joint law. Notice: in contact the force is $K$ times how far the target sits behind the wall, whatever the wall's own stiffness; the Cartesian law gives the same spring in every direction (a circle), the per-joint MIT law gives an ellipse that turns and stretches with the pose.",
          "操作：把粉色目标拖进墙里，改 $K$，再切换到关节律。注意：接触时的力等于 $K$ 乘以目标在墙后面的距离，与墙本身多硬无关；笛卡尔律在各方向给出同样的弹簧（圆），逐关节的 MIT 律给出一个椭圆，随姿态转动、拉长。"));
      }
      function down(pt) {
        const tg = toPx(target);
        if (Math.hypot(pt[0] - tg[0], pt[1] - tg[1]) < 30) { drag = "target"; run.start(); return true; }
        const hd = toPx(arm.fk(S.q).hand);
        if (Math.hypot(pt[0] - hd[0], pt[1] - hd[1]) < 26) { drag = "hand"; pushP = toM(pt); run.start(); return true; }
        // tap elsewhere: move the target there
        const m = toM(pt); if (Math.hypot(m[0], m[1]) < 0.6 && m[1] > -0.12) { target[0] = m[0]; target[1] = m[1]; drag = "target"; run.start(); return true; }
        return false;
      }
      function move(pt) { const m = toM(pt); if (drag === "target") { const r = Math.hypot(m[0], m[1]), k = r > 0.6 ? 0.6 / r : 1; target[0] = m[0] * k; target[1] = Math.max(-0.12, m[1] * k); } else if (drag === "hand") pushP = m; }
      const upf = () => { drag = null; pushP = null; };
      ui.ctrls.replaceChildren();
      ui.seg([["cartesian", L("Cartesian impedance", "笛卡尔阻抗")], ["joint", L("joint PD (MIT per joint)", "关节 PD（逐关节 MIT）")]], law, (v) => { law = v; rebuild(); run.start(); });
      ui.toggle(L("wall", "墙"), wallOn, (on) => { wallOn = on; rebuild(); run.start(); });
      ui.toggle(L("gravity term $\\hat g(q)$", "重力项 $\\hat g(q)$"), gComp, (on) => { gComp = on; rebuild(); run.start(); });
      ui.slider(L("stiffness $K$ (N/m)", "刚度 $K$（N/m）"), { min: 0, max: 1500, value: K, step: 10 }, (v) => { K = v; rebuild(); run.start(); });
      ui.slider(L("damping $D$ (N·s/m)", "阻尼 $D$（N·s/m）"), { min: 0, max: 120, value: D, step: 1 }, (v) => { D = v; rebuild(); run.start(); });
      ui.slider(L("loop rate $f_s$ (Hz)", "控制频率 $f_s$（Hz）"), { min: 10, max: 1000, value: rate }, (v) => { rate = Math.round(v); rebuild(); run.start(); }, true);
      return { step, draw, down, move, up: upf };
    }

    // ---------------------------------------------------------- admittance
    function admMode() {
      const arm = A.arm2(), lam = A.makeArm({ q0: arm.ik([0.33, 0.12]), law: "cartesian", target: [0.33, 0.12], K: [0, 0], D: 0, kq: [0, 0], dq: [0, 0], rate: 500, tauMax: 27, b: 0, wall: null, kw: 0, cw: 0 }).lambda();
      const m = +lam[0][0].toFixed(2); // apparent mass along x at the default pose
      let K = clamp(num(cfg.kp, 300), 50, 1500), D = clamp(num(cfg.kd, 30), 0, 150), Mv = 2, rate = clamp(num(cfg.rate_hz, 500), 20, 1000), wallOn = false, pushing = true;
      // illustrative: wall 20 kN/m, friction 3 N + 2 N·s/m, the motors' position loop 3000 N/m, 110 N·s/m at the hand
      const wall = 0.03, Kin = 3000, Din = 110, fc = 3, bv = 2, FH = 15;
      const mk = (kind) => A.makeHand({ kind, m, fc, b: bv, K, D, Mv, Kin, Din, rate, uMax: 300, wall: wallOn ? wall : null, kw: 2e4, cw: 30 });
      let H = { imp: mk("impedance"), adm: mk("admittance") }, hist = { imp: [], adm: [] }, drag = null, dragX = 0, t = 0;
      const rebuild = () => { for (const k of ["imp", "adm"]) { const o = H[k], n = mk(o.p.kind); Object.assign(n, { x: o.x, v: o.v, xr: o.xr, vr: o.vr, t: o.t, tNext: o.tNext }); H[k] = n; } };
      const geo = () => { const W = ui.width(), narrow = W < 600, rowH = narrow ? 246 : 150; return { W, narrow, rowH, H: 2 * rowH + 6, x0: 16, sc: (Math.min(narrow ? W - 40 : W * 0.5, 440) - 40) / 0.08 }; };
      let G = geo();
      const X = (x) => G.x0 + 14 + (x + 0.005) * G.sc;
      const fh = (k) => (drag === k ? 600 * (dragX - H[k].x) - 20 * H[k].v : pushing ? FH : 0);
      function step(dt) {
        const n = Math.max(1, Math.round(dt * 240));
        for (let i = 0; i < n; i++) { t += dt / n; for (const k of ["imp", "adm"]) H[k].step(dt / n, fh(k)); }
        for (const k of ["imp", "adm"]) pushHist(hist[k], [t, H[k].x * 100, -H[k].fwall], t);
      }
      for (let i = 0; i < 150; i++) step(1 / 60); // open settled under the push
      function draw() {
        G = geo();
        const { W, narrow, rowH } = G;
        svg.setAttribute("viewBox", `0 0 ${W} ${G.H}`);
        svg.replaceChildren();
        const rows = [["imp", L("impedance: motion in → force out", "阻抗：输入运动 → 输出力"), "$u = K (x_0 - x) - D \\dot x$"], ["adm", L("admittance: force in → motion out", "导纳：输入力 → 输出运动"), L("$M_v \\ddot x_r + D \\dot x_r + K x_r = f$, then a position loop $x \\to x_r$", "$M_v \\ddot x_r + D \\dot x_r + K x_r = f$，再用位置环让 $x \\to x_r$")]];
        const chat = [];
        rows.forEach(([k, name, law], r) => {
          const y0 = 4 + r * rowH, yr = y0 + 84, o = H[k];
          if (r) svg.append(ln(6, y0 - 2, W - 6, y0 - 2, P.border, 1));
          svg.append(txt(8, y0 + 16, name, { fill: P.fg, size: 13 }), txt(8, y0 + 35, law, { fill: P.fg2, size: 12, weight: 500 }));
          // rail with a cm scale, reference x0, the spring's own target f/K, the wall, the hand
          svg.append(ln(X(-0.005), yr + 12, X(0.075), yr + 12, P.border, 2));
          for (let c = 0; c <= 7; c++) svg.append(ln(X(c / 100), yr + 12, X(c / 100), yr + 17, P.muted, 1), txt(X(c / 100), yr + 29, String(c), { fill: P.muted, size: 10.5, anchor: "middle", weight: 400 }));
          svg.append(txt(X(0.075) + 4, yr + 29, "cm", { fill: P.muted, size: 10.5, weight: 400 }));
          if (pushing && !drag) { const xs = FH / K; if (xs < 0.075) svg.append(ln(X(xs), yr - 24, X(xs), yr + 12, P.target, 1.5, { "stroke-dasharray": "4 3" }), txt(X(xs), yr - 28, "$f/K$", { fill: P.target, size: 11, anchor: "middle" })); }
          if (wallOn) svg.append(hatchWall(X(wall) + 8, yr - 22, yr + 12, 1));
          if (k === "adm") svg.append(circ(X(o.xr), yr - 16, 3.5, { fill: P.violet, stroke: "none" }), txt(X(o.xr) - 6, yr - 14, "$x_r$", { fill: P.violet, size: 11, anchor: "end" }));
          svg.append(rect(X(o.x) - 8, yr - 8, 16, 16, { fill: P.fg2, stroke: drag === k ? P.force : "none", sw: 2, rx: 3 }));
          const f = fh(k);
          if (Math.abs(f) > 0.3) svg.append(arrow(X(o.x) - 10 - Math.min(60, Math.abs(f) * 2.4) * Math.sign(f), yr, X(o.x) - 10 * Math.sign(f), yr, P.force, 2.4, 7), txt(X(o.x) - 12 - Math.min(60, Math.abs(f) * 2.4), yr - 8, `${fx(Math.abs(f), 0)} N`, { fill: P.force, size: 11, anchor: "end" }));
          if (-o.fwall > 0.3) svg.append(txt(X(wall) + 22, yr + 4, `${L("wall", "墙")} ${fx(-o.fwall, 1)} N`, { fill: P.force, size: 12 }));
          // strips: position and wall force over the last 4 s
          const sx = narrow ? 40 : Math.max(X(0.08) + 50, W * 0.6), sw = W - sx - 10, sh = narrow ? 34 : 40, sy = narrow ? yr + 50 : y0 + 22;
          strip(sx, sy, sw, sh, [{ data: hist[k].map((d) => [d[0], d[1]]), color: P.blue }], [-0.5, 7], { tEnd: t, label: L("position $x$ (cm)", "位置 $x$（cm）"), ticks: narrow ? [] : [0, 5] });
          strip(sx, sy + sh + 22, sw, sh, [{ data: hist[k].map((d) => [d[0], d[2]]), color: P.force }], [-4, 60], { tEnd: t, label: L("wall force (N)", "墙的力（N）"), ticks: narrow ? [] : [0, 50] });
          const rec = hist[k].filter((d) => d[0] > t - 1).map((d) => d[2]);
          chat.push(rec.length > 5 && Math.max(...rec) - Math.min(...rec) > 4 && !drag);
        });
        const xi = 100 * H.imp.x, xa = 100 * H.adm.x, wI = -H.imp.fwall, wA = -H.adm.fwall;
        if (chat[1] && !chat[0]) ui.status(L(`admittance chatters on the wall (${fx(Math.min(...hist.adm.filter((d) => d[0] > t - 1).map((d) => d[2])), 0)}–${fx(Math.max(...hist.adm.filter((d) => d[0] > t - 1).map((d) => d[2])), 0)} N): its light virtual mass reacts faster than its position loop — raise $M_v$`, `导纳在墙上抖动（${fx(Math.min(...hist.adm.filter((d) => d[0] > t - 1).map((d) => d[2])), 0)}–${fx(Math.max(...hist.adm.filter((d) => d[0] > t - 1).map((d) => d[2])), 0)} N）：轻的虚拟质量反应比位置环还快——加大 $M_v$`), "bad");
        else if (chat[0] || chat[1]) ui.status(L("still oscillating — give it a moment", "还在振荡——稍等"), "warn");
        else if (wallOn && pushing) ui.status(L(`both press the wall steadily: impedance ${fx(wI, 1)} N, admittance ${fx(wA, 1)} N — now lower $M_v$`, `两者都稳稳压在墙上：阻抗 ${fx(wI, 1)} N，导纳 ${fx(wA, 1)} N——现在把 $M_v$ 调小`), "ok");
        else if (pushing) ui.status(L(`pushed with ${FH} N in free space: the spring alone gives ${fx(100 * FH / K, 1)} cm — impedance stops at ${fx(xi, 1)} cm (friction), admittance at ${fx(xa, 1)} cm`, `自由空间里推 ${FH} N：单看弹簧应到 ${fx(100 * FH / K, 1)} cm——阻抗停在 ${fx(xi, 1)} cm（摩擦），导纳停在 ${fx(xa, 1)} cm`), "info");
        else ui.status(L("released: both springs pull the hand back to $x_0$", "松开：两个弹簧都把手拉回 $x_0$"), "info");
        ui.say([
          L(`impedance needs no force sensor; friction (${fc} N) stops the hand anywhere within $f_c/K$ = ${fx(100 * fc / K, 1)} cm of the spring's rest point · now $x$ = ${fx(xi, 2)} cm`, `阻抗不需要力传感器；摩擦（${fc} N）让手停在离弹簧平衡点 $f_c/K$ = ${fx(100 * fc / K, 1)} cm 以内的任意位置 · 现在 $x$ = ${fx(xi, 2)} cm`),
          L(`admittance needs the force $f$ (an F/T sensor, or estimated from motor currents) and a stiff position loop ($K_{in}$ = ${Kin} N/m): it ends at $f/K + f/K_{in}$ and friction only costs $f_c/K_{in}$ = ${fx(100 * fc / Kin, 2)} cm · now $x$ = ${fx(xa, 2)} cm`, `导纳需要测出力 $f$（六维力传感器，或由电机电流估计）和刚硬的位置环（$K_{in}$ = ${Kin} N/m）：终点为 $f/K + f/K_{in}$，摩擦只造成 $f_c/K_{in}$ = ${fx(100 * fc / Kin, 2)} cm 的误差 · 现在 $x$ = ${fx(xa, 2)} cm`),
          L(`in contact the admittance loop rings at about $\\sqrt{k/M_v}$ = ${fx(Math.sqrt((Kin * 2e4) / (Kin + 2e4) / Mv), 0)} rad/s (wall 20 kN/m in series with $K_{in}$); the position loop reaches only about $\\sqrt{(K_{in} + k_{wall})/m}$ = ${fx(Math.sqrt((Kin + 2e4) / m), 0)} rad/s`, `接触时导纳回路的振荡频率约为 $\\sqrt{k/M_v}$ = ${fx(Math.sqrt((Kin * 2e4) / (Kin + 2e4) / Mv), 0)} rad/s（墙 20 kN/m 与 $K_{in}$ 串联）；位置环只能到大约 $\\sqrt{(K_{in} + k_{wall})/m}$ = ${fx(Math.sqrt((Kin + 2e4) / m), 0)} rad/s`),
          L(`1-D model of the B601 hand along $x$: mass ${m} kg from the URDF (J2–J3 at (0.33, 0.12) m); friction, position loop and wall are illustrative`, `B601 手部沿 $x$ 的一维模型：质量 ${m} kg 由 URDF 算出（J2–J3 位于 (0.33, 0.12) m）；摩擦、位置环和墙为示意值`),
        ]);
        ui.legend([[P.fg2, L("the hand (drag it)", "手（可拖动）")], [P.violet, L("admittance command $x_r$", "导纳指令 $x_r$")], [P.target, L("rest point of the spring $f/K$", "弹簧平衡点 $f/K$"), true], [P.force, L("push / wall force", "推力 / 墙的力")], [P.blue, L("position $x$", "位置 $x$")]]);
        ui.caption(L("Do: watch the free push, switch the wall on, then lower $M_v$ below 1 kg. Notice: impedance turns motion into force and leaves the friction in, admittance turns the measured force into motion and hides the friction, but with a light virtual mass on a stiff wall it chatters while impedance stays calm.",
          "操作：先看自由空间中的推动，再打开墙，然后把 $M_v$ 调到 1 kg 以下。注意：阻抗把运动变成力，摩擦留在里面；导纳把测到的力变成运动，摩擦被藏起来，但虚拟质量轻、墙又硬时它会抖，而阻抗依然平稳。"));
      }
      function down(pt) {
        for (const [k, r] of [["imp", 0], ["adm", 1]]) { const yr = 4 + r * G.rowH + 84, xh = X(H[k].x); if (Math.abs(pt[1] - yr) < 28 && Math.abs(pt[0] - xh) < 40) { drag = k; dragX = H[k].x; run.start(); return true; } }
        return false;
      }
      const move = (pt) => { if (drag) dragX = clamp((pt[0] - G.x0 - 14) / G.sc - 0.005, -0.02, 0.08); };
      const upf = () => { drag = null; };
      ui.ctrls.replaceChildren();
      ui.toggle(L(`your hand pushes ${FH} N`, `你的手推 ${FH} N`), pushing, (on) => { pushing = on; run.start(); });
      ui.toggle(L("wall at 3 cm", "3 cm 处的墙"), wallOn, (on) => { wallOn = on; rebuild(); run.start(); });
      ui.slider(L("virtual mass $M_v$ (kg)", "虚拟质量 $M_v$（kg）"), { min: 0.1, max: 10, value: Mv }, (v) => { Mv = +v.toFixed(2); rebuild(); run.start(); }, true);
      ui.slider(L("stiffness $K$ (N/m)", "刚度 $K$（N/m）"), { min: 50, max: 1500, value: K, step: 10 }, (v) => { K = v; rebuild(); run.start(); });
      ui.slider(L("damping $D$ (N·s/m)", "阻尼 $D$（N·s/m）"), { min: 0, max: 150, value: D, step: 1 }, (v) => { D = v; rebuild(); run.start(); });
      ui.slider(L("loop rate $f_s$ (Hz)", "控制频率 $f_s$（Hz）"), { min: 20, max: 1000, value: rate }, (v) => { rate = Math.round(v); rebuild(); run.start(); }, true);
      return { step, draw, down, move, up: upf };
    }

    // ---------------------------------------------------------- teleop
    function teleMode() {
      const j3 = A.B601.j3, qObs = 20 * DEG;
      let scheme = "pf", kp = clamp(num(cfg.kp, 60), 0, 200), kd = clamp(num(cfg.kd, 3), 0, 20), rate = clamp(num(cfg.rate_hz, 500), 20, 1000), delayMs = clamp(num(cfg.delay_ms, 0), 0, 300), scale = clamp(num(cfg.scale, 1), 0, 3);
      const mk = () => A.makeTeleop({ scheme, kp, kd, rate, delay: Math.round((delayMs / 1000) * rate), scale, tauMax: 27, kh: 40, ch: 2, kObs: 2000, cObs: 8, qObs, b: 0.05, q0: 0 });
      let S = mk(), hist = [], qHand = qObs + 14 * DEG, auto = false, at = 0, drag = false;
      const rebuild = () => { const o = S; S = mk(); Object.assign(S, { qL: o.qL, dqL: o.dqL, qF: o.qF, dqF: o.dqF, t: o.t, tNext: o.tNext }); };
      const geo = () => { const W = ui.width(), narrow = W < 600, Hp = narrow ? 230 : 270, Lpx = Math.min(W * (narrow ? 0.36 : 0.24), Hp * 0.62) / j3.reach; return { W, narrow, Hp, Lpx, H: Hp + (narrow ? 150 : 0), cL: [W * (narrow ? 0.1 : 0.08), Hp * 0.58], cF: [W * (narrow ? 0.56 : 0.4), Hp * 0.58] }; };
      let G = geo();
      const tip = (c, q, r) => [c[0] + r * G.Lpx * Math.cos(q), c[1] - r * G.Lpx * Math.sin(q)];
      function step(dt) {
        if (auto) { at += dt; qHand = (-25 + 32 * (1 - Math.cos((2 * Math.PI * at) / 5))) * DEG; } // −25° … +39°, period 5 s
        const n = Math.max(1, Math.round(dt * 240));
        for (let i = 0; i < n; i++) S.step(dt / n, qHand);
        pushHist(hist, [S.t, S.qL / DEG, S.qF / DEG, S.fb, -S.tauObs], S.t);
      }
      for (let i = 0; i < 240; i++) step(1 / 60); // open in contact, with 4 s of history
      function draw() {
        G = geo();
        const { W, narrow, Hp } = G;
        svg.setAttribute("viewBox", `0 0 ${W} ${G.H}`);
        svg.replaceChildren();
        const arm = (c, q, label, color) => {
          const [ex, ey] = tip(c, q, A.B601.l2), [tx, ty] = tip(c, q, j3.reach);
          svg.append(bar(c[0], c[1], ex, ey, 18, P.surface2, color), bar(ex, ey, tx, ty, 11, P.surface2, color));
          svg.append(...motorDisc(c[0], c[1], 13));
          svg.append(txt(Math.max(4, c[0] - 24), c[1] + 36, label, { fill: P.fg, size: 12.5 }));
          return [tx, ty];
        };
        // obstacle on the follower side
        const cF = G.cF, cL = G.cL, [ox, oy] = tip(cF, qObs, j3.reach * 0.78);
        const ob = s("g", {}), a = qObs, ux = Math.cos(a), uy = -Math.sin(a), nx = -uy, ny = ux;
        const corner = (s1, s2) => [ox + ux * s1 + nx * s2, oy + uy * s1 + ny * s2];
        ob.append(path(poly([corner(-34, -12), corner(44, -12), corner(44, -36), corner(-34, -36), corner(-34, -12)]), { stroke: P.fg2, sw: 1.5, fill: P.surface2 }));
        for (let k = -26; k <= 44; k += 10) { const a1 = corner(k, -36), a2 = corner(k - 8, -44); ob.append(ln(a1[0], a1[1], a2[0], a2[1], P.fg2, 1)); }
        svg.append(ob, txt(ox + nx * -54, oy + ny * -54, L("block (fixed)", "障碍（固定）"), { fill: P.fg2, size: 11.5, anchor: "middle" }));
        // leader handle and the hand
        const hL = arm(cL, S.qL, L("leader (you hold it)", "主手（你握着）"), P.blue), hF = arm(cF, S.qF, L("follower", "从手"), P.green);
        const [hx, hy] = tip(cL, qHand, j3.reach);
        svg.append(ln(hL[0], hL[1], hx, hy, P.target, 1.5, { "stroke-dasharray": "4 3" }), circ(hx, hy, 8, { fill: P.target, stroke: "#fff", sw: 1.5, opacity: 0.85 }), txt(hx + 10, hy - 8, L("your hand", "你的手"), { fill: P.target, size: 11.5 }));
        // leader target ghost on the follower
        const gq = hist.length ? hist[Math.max(0, hist.length - 1)][1] * DEG : S.qL;
        const [gx, gy] = tip(cF, gq, j3.reach);
        svg.append(ln(cF[0], cF[1], gx, gy, P.blue, 1.4, { "stroke-dasharray": "6 5", opacity: 0.7 }));
        // torques
        const arcL = torqueArc(cL[0], cL[1], 26, S.fb, 27, P.torque); if (arcL) svg.append(arcL);
        svg.append(txt(Math.max(4, cL[0] - 24), cL[1] + 54, Math.abs(S.fb) < 0.05 ? L("you feel nothing", "你什么也感觉不到") : L(`you feel ${fx(Math.abs(S.fb), 1)} N·m ${S.fb < 0 ? "pushing down" : "pushing up"}`, `你感到 ${fx(Math.abs(S.fb), 1)} N·m，${S.fb < 0 ? "向下压" : "向上推"}`), { fill: P.torque, size: 12.5, anchor: "start" }));
        const to = -S.tauObs;
        if (to > 0.05) { const [px, py] = tip(cF, S.qF, j3.reach * 0.86), f = to / (j3.reach * 0.72), k = 1.6, ex = px + Math.sin(S.qF) * (10 + f * k), ey = py + Math.cos(S.qF) * (10 + f * k); svg.append(arrow(px + Math.sin(S.qF) * 10, py + Math.cos(S.qF) * 10, ex, ey, P.force, 2.6, 8), txt(ex + 6, ey + 12, `${fx(f, 0)} N`, { fill: P.force, size: 12 })); }
        svg.append(txt(narrow ? Math.max(4, cL[0] - 24) : Math.max(4, cF[0] - 24), narrow ? cF[1] + 72 : cF[1] + 54, to > 0.05 ? L(`follower presses the block: ${fx(to, 1)} N·m`, `从手压障碍：${fx(to, 1)} N·m`) : L("follower: no contact", "从手：没有接触"), { fill: P.force, size: 12.5 }));
        // strips
        const sx = narrow ? 40 : Math.max(G.cF[0] + j3.reach * G.Lpx + 60, W * 0.68), sw = W - sx - 10;
        const sy = narrow ? Hp + 30 : 24, sh = narrow ? 44 : (Hp - 56) / 2;
        strip(sx, sy, sw, sh, [{ data: hist.map((d) => [d[0], d[1]]), color: P.blue }, { data: hist.map((d) => [d[0], d[2]]), color: P.green }, { data: hist.map((d) => [d[0], qObs / DEG]), color: P.fg2, dash: "3 3", w: 1 }], [-40, 50], { tEnd: S.t, label: L("angles (°)", "角度（°）"), ticks: narrow ? [] : [0, 40] });
        strip(sx, sy + sh + (narrow ? 12 : 26), sw, sh, [{ data: hist.map((d) => [d[0], d[3]]), color: P.torque }], [-28, 28], { tEnd: S.t, label: L("torque on your hand (N·m)", "作用在你手上的力矩（N·m）"), lines: [27, -27], ticks: [] });
        // status
        const rec = hist.filter((d) => d[0] > S.t - 1.2), osc = rec.length > 10 && Math.max(...rec.map((d) => d[3])) - Math.min(...rec.map((d) => d[3])) > 8 && !auto && !drag;
        const err = (S.qL - S.qF) / DEG, contact = to > 0.5;
        if (osc) ui.status(L("the loop oscillates: delay plus stiff contact — lower $K_p$, the delay or the scale", "回路在振荡：延迟加硬接触——降低 $K_p$、延迟或缩放比"), "bad");
        else if (contact && scheme === "uni") ui.status(L(`unilateral: the follower pushes the block with ${fx(to, 1)} N·m and you feel nothing`, `单向：从手以 ${fx(to, 1)} N·m 压着障碍，你却什么也感觉不到`), "warn");
        else if (contact) ui.status(L(`you feel the block: ${fx(Math.abs(S.fb), 1)} N·m on your hand (${scheme === "pp" ? "through the position error" : `${fx(scale, 1)} × the follower's torque`})`, `你感到了障碍：手上 ${fx(Math.abs(S.fb), 1)} N·m（${scheme === "pp" ? "来自位置误差" : `从手力矩 × ${fx(scale, 1)}`}）`), "ok");
        else ui.status(L("free motion: the follower copies the leader — drag the handle up into the block", "自由运动：从手跟随主手——把手柄往上拖进障碍"), "info");
        const law = { uni: L("unilateral: $\\tau^F = K_p (q^L - q^F) + K_d (\\dot q^L - \\dot q^F) + g$, $\\tau^L = g$ (nothing fed back)", "单向：$\\tau^F = K_p (q^L - q^F) + K_d (\\dot q^L - \\dot q^F) + g$，$\\tau^L = g$（没有反馈）"), pp: L("position–position: the same spring pulls each side towards the other's delayed position, $\\tau^L = s\\,[K_p (q^F - q^L) + K_d (\\dot q^F - \\dot q^L)] + g$", "位置–位置：同一根弹簧把两边拉向对方（延迟后的）位置，$\\tau^L = s\\,[K_p (q^F - q^L) + K_d (\\dot q^F - \\dot q^L)] + g$"), pf: L("position–force: the follower tracks the leader; the leader gets $\\tau^L = -s\\,\\hat\\tau_{ext}^F + g$, the follower's torque estimated from its motor current", "位置–力：从手跟随主手；主手得到 $\\tau^L = -s\\,\\hat\\tau_{ext}^F + g$，即由电机电流估计的从手外力矩") }[scheme];
        ui.say([
          law,
          L(`leader ${fx(S.qL / DEG, 1)}°, follower ${fx(S.qF / DEG, 1)}° (block at ${fx(qObs / DEG, 0)}°), error ${fx(err, 1)}° · one-way delay ${fx(delayMs, 0)} ms = ${Math.round((delayMs / 1000) * rate)} samples at ${fx(rate, 0)} Hz · scale $s$ = ${fx(scale, 2)}`, `主手 ${fx(S.qL / DEG, 1)}°，从手 ${fx(S.qF / DEG, 1)}°（障碍在 ${fx(qObs / DEG, 0)}°），误差 ${fx(err, 1)}° · 单程延迟 ${fx(delayMs, 0)} ms = ${fx(rate, 0)} Hz 下 ${Math.round((delayMs / 1000) * rate)} 个采样 · 缩放 $s$ = ${fx(scale, 2)}`),
          L(`both joints: the B601 elbow with forearm, wrist and gripper ($J$ = ${fx(S.J, 3)} kg·m², gravity compensated); your hand: 40 N·m/rad, 2 N·m·s/rad; block 2000 N·m/rad (illustrative)`, `两个关节都是 B601 的肘关节，带小臂、手腕和夹爪（$J$ = ${fx(S.J, 3)} kg·m²，已重力补偿）；你的手：40 N·m/rad、2 N·m·s/rad；障碍 2000 N·m/rad（示意值）`),
        ]);
        ui.legend([[P.blue, L("leader $q^L$", "主手 $q^L$")], [P.green, L("follower $q^F$", "从手 $q^F$")], [P.target, L("your hand (drag the handle)", "你的手（拖动手柄）")], [P.torque, L("torque fed back to you", "反馈给你的力矩")], [P.force, L("contact force at the block", "障碍处的接触力")]]);
        ui.caption(L("Do: drag the leader's handle up into the block (or press “move”), switch the scheme, then add delay. Notice: unilateral control lets the follower push hard while your hand feels nothing; position–position and position–force bring the contact back to you; with delay and a stiff block the bilateral loop starts to shake.",
          "操作：把主手手柄往上拖进障碍（或按“移动”），切换方案，再加延迟。注意：单向控制时从手用力压着，你的手却毫无感觉；位置–位置和位置–力把接触“带回”你手上；有延迟又碰到硬障碍时，双边回路开始抖。"));
      }
      function down(pt) { const [tx, ty] = tip(G.cL, S.qL, j3.reach), [hx, hy] = tip(G.cL, qHand, j3.reach); if (Math.hypot(pt[0] - tx, pt[1] - ty) < 40 || Math.hypot(pt[0] - hx, pt[1] - hy) < 40) { drag = true; auto = false; move(pt); run.start(); return true; } return false; }
      function move(pt) { if (!drag) return; qHand = clamp(Math.atan2(-(pt[1] - G.cL[1]), pt[0] - G.cL[0]), -70 * DEG, 70 * DEG); }
      const upf = () => { drag = false; };
      ui.ctrls.replaceChildren();
      const mv = ui.toggle(L("move (hand sweeps up and down)", "移动（手上下摆动）"), false, (on) => { auto = on; at = 0; run.start(); });
      ui.seg([["uni", L("unilateral", "单向")], ["pp", L("position–position", "位置–位置")], ["pf", L("position–force", "位置–力")]], scheme, (v) => { scheme = v; rebuild(); run.start(); });
      ui.slider("$K_p$ (N·m/rad)", { min: 0, max: 200, value: kp, step: 1 }, (v) => { kp = v; rebuild(); run.start(); });
      ui.slider("$K_d$ (N·m·s/rad)", { min: 0, max: 20, value: kd, step: 0.1 }, (v) => { kd = v; rebuild(); run.start(); });
      ui.slider(L("one-way delay (ms)", "单程延迟（ms）"), { min: 0, max: 300, value: delayMs, step: 1 }, (v) => { delayMs = v; rebuild(); run.start(); });
      ui.slider(L("force scale $s$", "力缩放 $s$"), { min: 0, max: 3, value: scale, step: 0.05 }, (v) => { scale = v; rebuild(); run.start(); });
      ui.slider(L("loop rate $f_s$ (Hz)", "控制频率 $f_s$（Hz）"), { min: 20, max: 1000, value: rate }, (v) => { rate = Math.round(v); rebuild(); run.start(); }, true);
      void mv;
      return { step, draw, down, move, up: upf };
    }

    M = mode === "joint" ? jointMode() : mode === "cartesian" ? cartMode() : mode === "admittance" ? admMode() : teleMode();
    M.draw();
    run.start();
    ui.onResize(() => M.draw());
  });
})();
