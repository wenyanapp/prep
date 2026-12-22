"use strict";
// Teaching widget for one course on exploration algorithms: one type, `explore`, five modes.
//   klw    KL divergence and Wasserstein distance between "the present" and "the past" on a line (RAMP, Eq. 2-4)
//   ramp   the RAMP loop run exactly on a small maze, with the KL and the Wasserstein reward and two controls
//   leads  the LEADS loop run exactly on a small maze: occupancy, novelty u_t, target states
//   toy    the LEADS Fig. 1 example: mutual information stays at log 4 while coverage grows
//   es     Curiosity-ES: a population of trajectories scored by a forward-model error map
// The numerics are pure functions in ExploreCore, tested by tools/interviewer/test-core.mjs.
// Fields: CONTENT_SPEC.md "explore".
const ExploreCore = (() => {
  const MAZES = {
    u: ["......#......", "......#......", "......#......", "......#......", "......#......", "......#......", "..S...#......", "......#......", "......#......"].map((r, i) => (i < 2 ? ".............".slice(0, 13) : r)),
    rooms: ["......#......", "......#......", ".............", "......#......", "###.#####.###", "......#......", "..S..........", "......#......", "......#......"],
    open: [".............", ".............", ".............", ".............", "......S......", ".............", ".............", ".............", "............."],
  };
  const MOVES = [[0, 0], [0, 1], [1, 0], [0, -1], [-1, 0]];
  function maze(name) {
    const M = MAZES[name], R = M.length, C = M[0].length, id = new Int32Array(R * C).fill(-1), cells = []; let s0 = 0;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) if (M[r][c] !== "#") { id[r * C + c] = cells.length; if (M[r][c] === "S") s0 = cells.length; cells.push([r, c]); }
    const next = cells.map(([r, c]) => MOVES.map(([dr, dc]) => { const a = r + dr, b = c + dc; return a < 0 || b < 0 || a >= R || b >= C || id[a * C + b] < 0 ? id[r * C + c] : id[a * C + b]; }));
    const N = cells.length, D = cells.map((_, s) => { const d = new Float64Array(N).fill(Infinity); d[s] = 0; const q = [s]; for (let i = 0; i < q.length; i++) for (const t of next[q[i]]) if (d[t] === Infinity) { d[t] = d[q[i]] + 1; q.push(t); } return d; });
    return { R, C, N, id, cells, next, D, s0 };
  }
  // One policy-improvement step for a state reward r(s') over a horizon T, exact in the maze:
  //   pi_new(a|s,t) ∝ pi_old(a|s,t)^(1-eta) exp(eta Q(s,a,t) / lam)      (entropy-regularised mirror descent)
  // eta = 1 is the maximum-entropy optimum; a small eta moves gradually, as an actor-critic does between two epochs.
  // Returns the new policy (log-probabilities per time step) and its occupancy rho = (1/T) sum_t p(s_t).
  function improve(m, r, T, lam, old, eta) {
    const L = []; let V = new Float64Array(m.N);
    for (let t = T - 1; t >= 0; t--) {
      const P = new Float64Array(m.N * 5), W = new Float64Array(m.N), O = old ? old[t] : null;
      for (let s = 0; s < m.N; s++) {
        let mx = -Infinity; for (let a = 0; a < 5; a++) { const n = m.next[s][a], v = (O ? (1 - eta) * O[s * 5 + a] : 0) + (O ? eta : 1) * (r[n] + V[n]) / lam; P[s * 5 + a] = v; if (v > mx) mx = v; }
        let z = 0; for (let a = 0; a < 5; a++) z += Math.exp(P[s * 5 + a] - mx); z = mx + Math.log(z);
        let v = 0; for (let a = 0; a < 5; a++) { const l = P[s * 5 + a] -= z, n = m.next[s][a]; v += Math.exp(l) * (r[n] + V[n] - lam * l); } W[s] = v;
      }
      L[t] = P; V = W;
    }
    return { pi: L, rho: occupancy(m, L, m.s0) };
  }
  // Average occupancy of a time-dependent policy started in s1.
  function occupancy(m, L, s1) {
    const T = L.length, rho = new Float64Array(m.N); let p = new Float64Array(m.N); p[s1] = 1;
    for (let t = 0; t < T; t++) { const n = new Float64Array(m.N), P = L[t]; for (let s = 0; s < m.N; s++) if (p[s] > 1e-14) for (let a = 0; a < 5; a++) n[m.next[s][a]] += p[s] * Math.exp(P[s * 5 + a]); p = n; for (let s = 0; s < m.N; s++) rho[s] += p[s] / T; }
    return rho;
  }
  const mulberry = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const entropy = (p) => { let h = 0; for (const x of p) if (x > 0) h -= x * Math.log(x); return h; };
  const klDiv = (p, q) => { let k = 0; for (let i = 0; i < p.length; i++) if (p[i] > 0) k += p[i] * Math.log(p[i] / q[i]); return k; };
  const mixOf = (rho, mu, b) => Float64Array.from(rho, (x, i) => b * x + (1 - b) * mu[i]);
  // k steps of local averaging: a smooth classifier cannot follow an empirical density exactly, it blurs it.
  const smooth = (m, p, k = 6) => { let q = p; for (let i = 0; i < k; i++) { const o = new Float64Array(m.N); for (let s = 0; s < m.N; s++) for (const n of m.next[s]) o[n] += q[s] / 5; q = o; } return q; };
  const EPS = 1e-7;
  const rKL = (m, rho, mu, b) => { const a = smooth(m, rho), c = smooth(m, mu); return Float64Array.from(a, (x, i) => Math.log((x + EPS) / (b * x + (1 - b) * c[i] + EPS))); };
  // Kantorovich potential of W1(rho, mu) in the maze's own step distance: projected ascent on <rho - mu, f>,
  // projecting onto the 1-Lipschitz functions with the c-transform f(s) <- min_s' f(s') + d(s, s'). The transform
  // starts from the visited states only, so unvisited cells get the largest value the constraint allows.
  function wPotential(m, rho, mu, iters = 160) {
    const f = new Float64Array(m.N), sup = []; for (let s = 0; s < m.N; s++) if (rho[s] + mu[s] > 1e-5) sup.push(s);
    let best = null, bv = -Infinity;
    for (let k = 0; k < iters; k++) {
      const st = 60 / Math.sqrt(k + 1); for (const s of sup) f[s] += st * (rho[s] - mu[s]);
      const g = new Float64Array(m.N); for (let s = 0; s < m.N; s++) { let b = Infinity; const d = m.D[s]; for (const t of sup) { const v = f[t] + d[t]; if (v < b) b = v; } g[s] = b; }
      let v = 0; for (let s = 0; s < m.N; s++) v += (rho[s] - mu[s]) * g[s];
      if (v > bv) { bv = v; best = Float64Array.from(g); } f.set(g);
    }
    return { f: best, w: bv };
  }
  // The RAMP loop, one epoch per call. method: "kl" | "w" | "count" (1/sqrt(visits + 1)) | "rand" (entropy term only).
  function rampInit(name, method, o = {}) {
    const st = { m: maze(name), method, beta: 0.1, T: 60, lam: 0.25, eta: 0.25, episodes: 4, gain: { kl: 0.12, w: 0.04, count: 0.5, rand: 0 }[method], n: 0, seed: 1, ...o };
    // the past starts as the random policy; the first policy differs from it by a small random preference (rho = mu is a fixed point of the KL reward)
    const rnd = mulberry(st.seed), g0 = improve(st.m, new Float64Array(st.m.N), st.T, st.lam, null, 1), g = improve(st.m, new Float64Array(st.m.N).map(() => 0.03 * rnd()), st.T, st.lam, g0.pi, 1); st.pi = g.pi; st.rho = g.rho; st.mu = g0.rho; st.visits = g.rho.map((x) => x * st.T * st.episodes); rampScore(st); return st;
  }
  function rampScore(st) {
    const { m, rho, mu, beta } = st; let r = new Float64Array(m.N); st.w = null;
    if (st.method === "kl") r = rKL(m, rho, mu, beta); else if (st.method === "w") { const k = wPotential(m, rho, mu); st.w = (1 - beta) * k.w; const c = k.f[m.s0]; r = k.f.map((v) => v - c); } else if (st.method === "count") r = st.visits.map((v) => 1 / Math.sqrt(v + 1));
    st.r = r; st.H = entropy(mu); st.kl = klDiv(rho, mixOf(rho, mu, beta)); st.cov = st.visits.reduce((a, v) => a + (v >= 1 ? 1 : 0), 0) / m.N;
  }
  function rampStep(st) {
    const g = improve(st.m, st.r.map((v) => v * st.gain), st.T, st.lam, st.pi, st.eta); st.pi = g.pi; st.rho = g.rho; st.muOld = st.mu; st.mu = mixOf(g.rho, st.mu, st.beta);
    for (let s = 0; s < st.m.N; s++) st.visits[s] += g.rho[s] * st.T * st.episodes; st.n++; rampScore(st); return st;
  }
  // KL and W1 between two bumps on a line of n cells (cell = 1 step). Exact W1 potential from the CDFs.
  function line(shift, beta, n = 80, c0 = 20, sd = 3) {
    const bump = (c) => { const p = Float64Array.from({ length: n }, (_, i) => Math.exp(-((i - c) ** 2) / (2 * sd * sd))); const z = p.reduce((a, b) => a + b); return p.map((v) => v / z); };
    const mu = bump(c0), rho = bump(c0 + shift), mix = mixOf(rho, mu, beta), fk = Float64Array.from(rho, (x, i) => Math.log((x + 1e-9) / (mix[i] + 1e-9)));
    const f = new Float64Array(n); let F = 0, G = 0, w = 0; for (let i = 0; i < n - 1; i++) { F += rho[i]; G += mix[i]; const d = G - F; w += Math.abs(d); f[i + 1] = f[i] + (d > 1e-12 ? 1 : d < -1e-12 ? -1 : 1); }
    return { mu, rho, mix, fk, f, kl: klDiv(rho, mix), w };
  }
  // LEADS on a maze, one epoch per call. Occupancies are averages over T steps; m_z(s1, s) is started from s0 and from the last target.
  function leadsInit(name, o = {}) {
    const st = { m: maze(name), K: 4, T: 60, lam: 0.25, eta: 0.25, gain: 0.35, repel: 0.5, samples: 600, floor: 1e-4, novelty: true, seed: 3, n: 0, ...o }, N = st.m.N, rnd = mulberry(st.seed);
    st.pi = Array.from({ length: st.K }, () => improve(st.m, new Float64Array(N).map(() => 0.04 * rnd()), st.T, st.lam, null, 1).pi);
    st.last = Array(st.K).fill(st.m.s0); st.past = new Float64Array(N); st.visits = new Float64Array(N); leadsScore(st); return st;
  }
  function leadsScore(st) {
    const { m, K } = st, N = m.N, E = st.floor, occ = st.pi.map((P) => occupancy(m, P, m.s0)), from = st.pi.map((P, z) => occupancy(m, P, st.last[z]));
    for (const o of occ) for (let s = 0; s < N; s++) st.visits[s] += o[s] * st.samples;
    st.u = occ.map((o, z) => { const v = new Float64Array(N); for (let s = 0; s < N; s++) { let x = st.novelty ? Math.log((o[s] + E) / (st.past[s] + E)) : 0; for (let y = 0; y < K; y++) if (y !== z) x += Math.log((from[z][s] + E) / (from[y][s] + E)) + Math.log((o[s] + E) / (occ[y][s] + E)); v[s] = x; } return v; });
    st.seen = occ.map((o) => Array.from(o, (x) => x * st.samples >= 1)); // D_z: visited at least once in expectation this epoch
    st.tgt = st.u.map((v, z) => { let b = m.s0, bv = -Infinity; for (let s = 0; s < N; s++) if (st.seen[z][s] && v[s] > bv) { bv = v[s]; b = s; } return b; });
    const p = new Float64Array(N); for (const o of occ) for (let s = 0; s < N; s++) p[s] += o[s] / K; st.mi = occ.reduce((a, o) => a + klDiv(o, p) / K, 0); st.occ = occ; st.cov = st.visits.reduce((q, v) => q + (v >= 1 ? 1 : 0), 0) / N;
  }
  // Policy step: raise the occupancy of the own target, lower it at the other skills' targets (numerator and denominator of G).
  function leadsStep(st) {
    for (const o of st.occ) for (let s = 0; s < st.m.N; s++) st.past[s] += o[s];
    st.pi = st.tgt.map((g, z) => { const r = new Float64Array(st.m.N); r[g] = st.gain; st.tgt.forEach((h, y) => { if (y !== z && h !== g) r[h] -= st.gain * st.repel; }); return improve(st.m, r, st.T, st.lam, st.pi[z], st.eta).pi; });
    st.last = [...st.tgt]; st.n++; leadsScore(st); return st;
  }
  // Curiosity-ES in a continuous maze. Genome: K velocity vectors executed one after another (an open-loop stand-in for the
  // paper's network). The ICM is replaced by an error map that shrinks where transitions were used for training.
  const ESW = { W: 20, H: 14, walls: [[9, 4, 11, 14]], start: [3, 11] };
  function esInit(seed = 1, G = 8) {
    const rnd = mulberry(seed);
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    return { rnd, gauss, G, theta: Array.from({ length: 2 * G }, () => 0), err: new Float64Array(ESW.W * ESW.H).fill(1), finals: [], gen: 0, pop: [] };
  }
  const inWall = (x, y) => x < 0 || y < 0 || x >= ESW.W || y >= ESW.H || ESW.walls.some(([a, b, c, d]) => x >= a && x < c && y >= b && y < d);
  const cellOf = (x, y) => Math.floor(y) * ESW.W + Math.floor(x);
  function rollout(th, G, T = 160, dt = 0.25) { let [x, y] = ESW.start; const tr = [[x, y]]; for (let t = 0; t < T; t++) { const g = Math.min(G - 1, Math.floor((t * G) / T)); let vx = th[2 * g], vy = th[2 * g + 1]; const n = Math.hypot(vx, vy); if (n > 1) { vx /= n; vy /= n; } if (!inWall(x + vx * dt, y)) x += vx * dt; if (!inWall(x, y + vy * dt)) y += vy * dt; tr.push([x, y]); } return tr; }
  function esStep(st, { fit = "curiosity", lambda = 28, mu = 14, sigma = 0.35, alpha = 1, gamma = 0.99, k = 10 } = {}) {
    const pop = []; for (let i = 0; i < lambda; i++) { const th = st.theta.map((v) => v + sigma * st.gauss()), tr = rollout(th, st.G); pop.push({ th, tr, end: tr[tr.length - 1] }); }
    for (const p of pop) {
      if (fit === "curiosity") { let f = 0; const n = p.tr.length - 1; for (let t = 0; t < n; t++) f += gamma ** (n - 1 - t) * st.err[cellOf(...p.tr[t + 1])]; p.f = f; }
      else if (fit === "novelty") { const A = [...st.finals, ...pop.filter((q) => q !== p).map((q) => q.end)], d = A.map((q) => Math.hypot(q[0] - p.end[0], q[1] - p.end[1])).sort((x, y) => x - y).slice(0, k); p.f = d.reduce((x, y) => x + y, 0) / d.length; }
      else p.f = st.rnd();
    }
    pop.sort((x, y) => y.f - x.f);
    const w = Array.from({ length: mu }, (_, j) => Math.log(mu + 0.5) - Math.log(j + 1)), z = w.reduce((x, y) => x + y, 0);
    const nt = st.theta.map((v, i) => { let g = 0; for (let j = 0; j < mu; j++) g += (w[j] / z) * (pop[j].th[i] - v); return v + alpha * g; });
    const n = new Float64Array(st.err.length); for (const p of pop) for (let t = 1; t < p.tr.length; t += 4) n[cellOf(...p.tr[t])]++;
    for (let i = 0; i < n.length; i++) st.err[i] *= Math.exp(-n[i] / 40);
    for (const p of pop) st.finals.push(p.end); st.pop = pop; st.theta = nt; st.gen++; return st;
  }
  const esCoverage = (st) => { const S = new Set(st.finals.map((p) => cellOf(...p))); let tot = 0; for (let y = 0; y < ESW.H; y++) for (let x = 0; x < ESW.W; x++) if (!inWall(x + 0.5, y + 0.5)) tot++; return S.size / tot; };
  return { MAZES, maze, improve, entropy, klDiv, mixOf, rKL, wPotential, rampInit, rampStep, line, leadsInit, leadsStep, ESW, esInit, esStep, esCoverage, inWall, rollout };
})();
if (typeof window !== "undefined") window.ExploreCore = ExploreCore;
(() => {
  if (typeof window === "undefined" || !window.Viz) return;
  const X = window.ExploreCore, { h, s, cssv, pal, rgb, mix, clamp, animator, shell, slider, btn, seg, playButton, legend } = Viz.util;
  const zh = () => (document.documentElement.lang || "").startsWith("zh"), L = (en, cn) => (zh() ? cn : en);
  const nf = (v, d = 2) => (+v).toFixed(d).replace(/^-(0\.?0*)$/, "$1").replace(/^-/, "−");
  const C = () => { const q = pal(); return { fg: cssv("--fg"), fg2: cssv("--fg-2"), muted: cssv("--muted"), border: cssv("--border-2"), surface: cssv("--surface"), blue: q[0], green: q[1], orange: q[2], red: q[3], violet: q[4], teal: q[5], raw: q }; };
  // the palette order differs between themes only in value, so pick hues by measuring them once
  const hues = () => { const c = C(), H = c.raw.map((k) => { const [r, g, b] = rgb(k), M = Math.max(r, g, b), m = Math.min(r, g, b), d = M - m || 1; return (M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60; }); const near = (t) => c.raw[H.map((x, i) => [Math.min(Math.abs(x - t), 360 - Math.abs(x - t)), i]).sort((a, b) => a[0] - b[0])[0][1]]; return { ...c, blue: near(215), orange: near(28), green: near(140), red: near(0), violet: near(270) }; };
  const txt = (x, y, str, o = {}) => s("text", { x, y, "font-size": o.size || 13, fill: o.fill || cssv("--fg"), "font-weight": o.weight ?? 600, "text-anchor": o.anchor || "start", ...(o.attrs || {}) }, str);
  const ln = (x1, y1, x2, y2, stroke, w = 1.5, extra = {}) => s("line", { x1, y1, x2, y2, stroke, "stroke-width": w, "stroke-linecap": "round", ...extra });
  const poly = (pts, stroke, w = 2.4, extra = {}) => s("path", { d: "M" + pts.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join("L"), fill: "none", stroke, "stroke-width": w, "stroke-linejoin": "round", "stroke-linecap": "round", ...extra });
  const canvas = (W, H) => { const v = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H }); v.style.maxWidth = "100%"; v.style.height = "auto"; return v; };
  const widthOf = (stage, max = 720) => clamp(Math.round(stage.clientWidth || 700), 320, max);
  const cap = (foot) => { const c = h("div", { class: "viz-caption" }, ""); foot.append(c); return (t) => Viz.util.math(c, t); };
  const flex = (stage) => { stage.style.flexWrap = "wrap"; stage.style.gap = "12px 18px"; stage.style.alignItems = "flex-start"; };
  const star = (x, y, r, fill, stroke) => s("path", { d: "M" + Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? r * 0.45 : r; return (x + q * Math.cos(a)).toFixed(1) + "," + (y + q * Math.sin(a)).toFixed(1); }).join("L") + "Z", fill, stroke, "stroke-width": 1.6, "stroke-linejoin": "round" });
  // A maze as squares: fill(s) returns [colour, opacity]; walls are drawn dark.
  function board(m, W, title, fill, over) {
    const c = hues(), k = Math.floor((W - 4) / m.C), v = canvas(k * m.C + 4, k * m.R + 26); v.append(txt(2, 15, title, { size: 13 }));
    for (let r = 0; r < m.R; r++) for (let q = 0; q < m.C; q++) { const id = m.id[r * m.C + q], x = 2 + q * k, y = 24 + r * k; if (id < 0) { v.append(s("rect", { x, y, width: k, height: k, fill: c.fg2, opacity: 0.85 })); continue; } v.append(s("rect", { x, y, width: k, height: k, fill: c.surface, stroke: c.border, "stroke-width": 0.6 })); const f = fill(id); if (f && f[1] > 0.004) v.append(s("rect", { x: x + 0.6, y: y + 0.6, width: k - 1.2, height: k - 1.2, fill: f[0], opacity: Math.min(1, f[1]).toFixed(3) })); }
    const at = (id) => [2 + (m.cells[id][1] + 0.5) * k, 24 + (m.cells[id][0] + 0.5) * k]; over?.(v, at, k); return v;
  }
  const startMark = (v, at, id, c) => { const [x, y] = at(id); v.append(ln(x - 5, y - 5, x + 5, y + 5, c.fg, 2.2), ln(x - 5, y + 5, x + 5, y - 5, c.fg, 2.2)); };
  // Curves over epochs. series: [name, colour, values, dash]
  function chart(W, H, title, series, xmax, y, xl, ref) {
    const c = hues(), v = canvas(W, H), x0 = 38, y0 = H - 30, w = W - x0 - 10, hh = y0 - 26, X1 = (i) => x0 + (i / xmax) * w, Y = (q) => y0 - ((q - y[0]) / (y[1] - y[0])) * hh;
    v.append(txt(4, 14, title, { size: 13 }));
    for (let i = 0; i <= 2; i++) { const q = y[0] + ((y[1] - y[0]) * i) / 2; v.append(ln(x0, Y(q), x0 + w, Y(q), c.border, 1), txt(x0 - 5, Y(q) + 4, y[2] === "%" ? Math.round(q * 100) + "%" : nf(q, 1), { anchor: "end", size: 11.5, weight: 500, fill: c.fg2 })); }
    for (const i of [0, xmax / 2, xmax]) v.append(txt(X1(i), y0 + 14, String(i), { anchor: "middle", size: 11.5, weight: 500, fill: c.fg2 }));
    v.append(txt(x0 + w / 2, H - 3, xl, { anchor: "middle", size: 11.5, weight: 500, fill: c.fg2 }));
    if (ref) v.append(ln(x0, Y(ref[0]), x0 + w, Y(ref[0]), c.muted, 1.5, { "stroke-dasharray": "5 5" }), txt(x0 + w, Y(ref[0]) - 5, ref[1], { anchor: "end", size: 11.5, fill: c.fg2 }));
    for (const [, col, val, dash] of series) { if (!val.length) continue; const pts = val.map((q, i) => [X1(i), Y(q)]); v.append(poly(pts.length > 1 ? pts : [pts[0], pts[0]], col, 2.6, dash ? { "stroke-dasharray": dash } : {})); const e = pts[pts.length - 1]; v.append(s("circle", { cx: e[0], cy: e[1], r: 4, fill: col })); }
    return v;
  }

  // ------------------------------------------------------------------- klw
  function klw({ stage, ctrls, foot }, cfg) {
    let d = clamp(cfg.shift ?? 8, 0, 50), beta = clamp(cfg.beta ?? 0.05, 0.02, 0.5); flex(stage); const say = cap(foot), n = 80;
    function draw() {
      const c = hues(), A = X.line(d, beta), tot = widthOf(stage), nar = tot < 600, w1 = nar ? tot : Math.round(tot * 0.56), w2 = nar ? tot : tot - w1 - 20; stage.innerHTML = "";
      const v = canvas(w1, 300), Xp = (i) => 8 + (i / (n - 1)) * (w1 - 16), P = (p, base, k) => Array.from(p, (q, i) => [Xp(i), base - q * k]);
      v.append(txt(8, 14, L("Where the agent was, and where it is now", "智能体过去在哪、现在在哪"), { size: 13 }), ln(8, 118, w1 - 8, 118, c.border));
      const area = (p, col) => s("path", { d: "M" + Xp(0) + ",118L" + P(p, 118, 640).map((q) => q.map((z) => z.toFixed(1)).join(",")).join("L") + `L${Xp(n - 1)},118Z`, fill: col, opacity: 0.35, stroke: col, "stroke-width": 2 });
      v.append(area(A.mu, c.orange), area(A.rho, c.green), txt(Xp(20), 134, L("past", "过去"), { anchor: "middle", size: 12, fill: c.orange }), txt(Xp(20 + d) + (d < 8 ? 26 : 0), 134, L("present", "现在"), { anchor: d > 46 ? "end" : "middle", size: 12, fill: c.green }));
      v.append(txt(8, 164, L("Reward the agent sees at each position", "每个位置上的奖励"), { size: 13 }));
      const cen = (f) => { let a = Infinity, b = -Infinity; for (const q of f) { a = Math.min(a, q); b = Math.max(b, q); } return Array.from(f, (q) => (q - a) / (b - a || 1)); };
      v.append(ln(8, 286, w1 - 8, 286, c.border), poly(cen(A.fk).map((q, i) => [Xp(i), 284 - q * 100]), c.blue, 2.8), poly(cen(A.f).map((q, i) => [Xp(i), 284 - q * 100]), c.red, 2.8, { "stroke-dasharray": "7 5" })); stage.append(v);
      const xs = Array.from({ length: 51 }, (_, i) => X.line(i, beta)), mx = Math.log(1 / beta), u = canvas(w2, 300), x0 = 36, wd = w2 - x0 - 8, Xq = (i) => x0 + (i / 50) * wd;
      const pane = (y0, hh, vals, top, col, title, ref, dash) => { const Y = (q) => y0 - (q / top) * hh; u.append(txt(4, y0 - hh - 12, title, { size: 13 }), ln(x0, y0, x0 + wd, y0, c.border), txt(x0 - 5, y0 + 4, "0", { anchor: "end", size: 11.5, weight: 500, fill: c.fg2 }), txt(x0 - 5, Y(top) + 6, nf(top, top > 10 ? 0 : 1), { anchor: "end", size: 11.5, weight: 500, fill: c.fg2 })); if (ref) u.append(ln(x0, Y(ref[0]), x0 + wd, Y(ref[0]), c.muted, 1.5, { "stroke-dasharray": "4 5" }), txt(x0 + wd, Y(ref[0]) + 16, ref[1], { anchor: "end", size: 12, fill: c.fg2 })); u.append(poly(vals.map((q, i) => [Xq(i), Y(q)]), col, 2.8, dash ? { "stroke-dasharray": dash } : {}), s("circle", { cx: Xq(d), cy: Y(vals[Math.round(d)]), r: 5.5, fill: col })); };
      pane(124, 88, xs.map((q) => q.kl), Math.max(mx * 1.05, 0.5), c.blue, L("KL divergence (nats)", "KL 散度（nat）"), [mx, `ceiling log(1/β) = ${nf(mx)}`.replace("ceiling", L("ceiling", "上限"))]);
      pane(268, 100, xs.map((q) => q.w), 50, c.red, L("Wasserstein distance (steps)", "Wasserstein 距离（步）"), null, "7 5"); u.append(txt(x0 + wd / 2, 290, L("distance moved (steps)", "离开过去的距离（步）"), { anchor: "middle", size: 11.5, weight: 500, fill: c.fg2 })); stage.append(u);
      say(L(`Moved ${d} steps: KL = ${nf(A.kl)} of at most ${nf(mx)}; Wasserstein = ${nf(A.w, 1)} steps = (1 − β) × ${d}. ${d >= 14 ? "KL is full: it pays nothing for going further. Wasserstein still pays for every step." : "Both still grow. Move the slider past 15 steps and watch KL stop."}`, `离开 ${d} 步：KL = ${nf(A.kl)}，上限 ${nf(mx)}；Wasserstein = ${nf(A.w, 1)} 步 = (1 − β) × ${d}。${d >= 14 ? "KL 已经满了，再走远也不加分；Wasserstein 每多走一步都加分。" : "现在两个都还在涨。把滑块拉过 15 步，看 KL 停住。"}`));
    }
    ctrls.append(slider(L("distance moved", "离开过去的距离"), { min: 0, max: 50, step: 1, value: d }, (q) => { d = q; draw(); }), slider("$\\beta$", { min: 0.02, max: 0.5, step: 0.01, value: beta }, (q) => { beta = q; draw(); }));
    const c = hues(); foot.prepend(legend([[L("KL reward (scaled to 0–1)", "KL 奖励（缩放到 0–1）"), c.blue], [L("Wasserstein reward (scaled to 0–1)", "Wasserstein 奖励（缩放到 0–1）"), c.red, "dashed"]])); draw();
  }

  // ------------------------------------------------------------------ ramp
  function ramp({ stage, ctrls, foot }, cfg) {
    let mz = cfg.maze || "rooms", me = cfg.method || "w", beta = clamp(cfg.beta ?? 0.1, 0.02, 0.5), st = null, hist = {}; const MAX = 40; flex(stage); const say = cap(foot);
    const NAMES = { kl: "RAMP-KL", w: "RAMP-W", count: L("visit counts", "访问计数"), rand: L("entropy only", "只有动作熵") }, col = (k) => { const c = hues(); return { kl: c.blue, w: c.red, count: c.violet, rand: c.muted }[k]; };
    const reset = (e = 0) => { st = X.rampInit(mz, me, { beta }); hist[me] = [[st.cov, st.H]]; for (let i = 0; i < e; i++) step(false); draw(); };
    const step = (d = true) => { if (st.n >= MAX) return false; X.rampStep(st); hist[me].push([st.cov, st.H]); if (d) draw(); return st.n < MAX; };
    function draw() {
      const c = hues(), tot = widthOf(stage), nar = tot < 560, w = nar ? tot : Math.floor((tot - 20) / 2); stage.innerHTML = ""; const m = st.m, top = (p) => Math.max(...p);
      const mu = top(st.mu), rh = top(st.rho); let a = Infinity, b = -Infinity; for (const q of st.r) { a = Math.min(a, q); b = Math.max(b, q); }
      stage.append(board(m, w, L("Past (orange) and present (green dots)", "过去（橙）与现在（绿点）"), (i) => [c.orange, 0.85 * Math.sqrt(st.mu[i] / mu)], (v, at, k) => { for (let i = 0; i < m.N; i++) { const q = Math.sqrt(st.rho[i] / rh); if (q > 0.08) { const [x, y] = at(i); v.append(s("circle", { cx: x, cy: y, r: (q * k * 0.4).toFixed(1), fill: c.green, stroke: c.surface, "stroke-width": 1 })); } } startMark(v, at, m.s0, c); }));
      stage.append(board(m, w, L("Reward for the next policy (stronger colour = higher)", "给下一个策略的奖励（颜色越浓越高）"), (i) => (b - a < 1e-9 ? null : [col(me), 0.95 * ((st.r[i] - a) / (b - a)) ** 1.5]), (v, at) => startMark(v, at, m.s0, c)));
      const keys = Object.keys(hist); stage.append(chart(w, 170, L("Cells visited so far", "到过的格子占比"), keys.map((k) => [k, col(k), hist[k].map((q) => q[0])]), MAX, [0, 1, "%"], L("epoch", "轮次")));
      stage.append(chart(w, 170, L("Entropy of the past $H(\\mu_n)$, nats", "过去的熵 $H(\\mu_n)$（nat）"), keys.map((k) => [k, col(k), hist[k].map((q) => q[1])]), MAX, [0, 5], L("epoch", "轮次"), [Math.log(m.N), L("uniform", "均匀分布") + " " + nf(Math.log(m.N))]));
      leg.replaceChildren(legend(keys.map((k) => [NAMES[k], col(k)])));
      say(L(`Epoch ${st.n}: ${Math.round(st.cov * 100)}% of cells visited, $H(\\mu_n)$ = ${nf(st.H)}. `, `第 ${st.n} 轮：到过 ${Math.round(st.cov * 100)}% 的格子，$H(\\mu_n)$ = ${nf(st.H)}。`) + (me === "kl" ? L(`Present vs mixture: KL = ${nf(st.kl)} of at most ${nf(Math.log(1 / beta))}.`, `现在与混合分布的 KL = ${nf(st.kl)}，上限 ${nf(Math.log(1 / beta))}。`) : me === "w" ? L(`Present vs mixture: Wasserstein = ${nf(st.w, 1)} steps.`, `现在与混合分布的 Wasserstein 距离 = ${nf(st.w, 1)} 步。`) : me === "count" ? L("A control with exact visit counts, which large state spaces do not have.", "对照组：用精确的访问计数。大状态空间里没有这个东西。") : L("A control: no exploration reward, random-looking moves only.", "对照组：没有探索奖励，只有近似随机的动作。")));
    }
    const an = animator(stage, (dt) => { acc += dt; if (acc < 0.28) return true; acc = 0; return step(); }); let acc = 0; const pb = playButton(an, () => { if (st.n >= MAX) reset(); }), leg = h("div", {}); foot.prepend(leg);
    const lab = h("span", { class: "viz-lbl" }, L("reward", "奖励")); ctrls.append(lab, seg([["kl", "RAMP-KL"], ["w", "RAMP-W"], ["count", NAMES.count], ["rand", NAMES.rand]], me, (v) => { pb.reset(); me = v; reset(); }), seg([["rooms", L("four rooms", "四个房间")], ["u", L("U maze", "U 形迷宫")]], mz, (v) => { pb.reset(); mz = v; hist = {}; reset(); }), pb, btn(L("one epoch", "走一轮"), () => { pb.reset(); step(); }), btn(L("reset", "重置"), () => { pb.reset(); hist = {}; reset(); }), slider("$\\beta$", { min: 0.02, max: 0.5, step: 0.01, value: beta }, (v) => { pb.reset(); beta = v; hist = {}; reset(); }));
    if (cfg.compare) for (const k of cfg.compare) { me = k; reset(MAX); } me = cfg.method || "w"; reset(cfg.epoch ?? 4);
  }

  // ----------------------------------------------------------------- leads
  function leads({ stage, ctrls, foot }, cfg) {
    let mz = cfg.maze || "rooms", z = cfg.skill ?? 0, st, hist; const K = 4, MAX = 30, O = { K, floor: 1e-3, gain: 0.35, lam: 0.25 }; flex(stage); const say = cap(foot), cols = () => { const c = hues(); return [c.blue, c.orange, c.green, c.violet]; };
    const push = () => hist.push([st.mi, st.cov]), step = (d = true) => { if (st.n >= MAX) return false; X.leadsStep(st); push(); if (d) draw(); return st.n < MAX; }, reset = (e = 0) => { st = X.leadsInit(mz, O); hist = []; push(); for (let i = 0; i < e; i++) step(false); draw(); };
    function draw() {
      const c = hues(), P = cols(), tot = widthOf(stage), nar = tot < 560, w = nar ? tot : Math.floor((tot - 20) / 2), m = st.m; stage.innerHTML = "";
      const top = st.occ.map((o) => Math.max(...o)), dom = (i) => { let b = 0; for (let k = 1; k < K; k++) if (st.occ[k][i] > st.occ[b][i]) b = k; return b; };
      stage.append(board(m, w, L("Where each skill goes (colour = skill)", "每个技能去哪（颜色 = 技能）"), (i) => { const k = dom(i); return [P[k], 0.12 * (st.occ[k][i] > 2e-4) + 0.85 * Math.sqrt(st.occ[k][i] / top[k])]; }, (v, at) => { startMark(v, at, m.s0, c); st.tgt.forEach((t, k) => { const [x, y] = at(t); v.append(star(x, y, 11, P[k], c.fg)); }); }));
      const U = st.u[z]; let a = Infinity, b = -Infinity; for (let i = 0; i < m.N; i++) if (st.seen[z][i]) { a = Math.min(a, U[i]); b = Math.max(b, U[i]); }
      stage.append(board(m, w, L(`Score $u_t$ of skill ${z + 1} (star = its target)`, `技能 ${z + 1} 的打分 $u_t$（星 = 目标）`), (i) => (st.seen[z][i] ? [P[z], 0.06 + 0.9 * ((U[i] - a) / (b - a || 1)) ** 1.4] : null), (v, at, k) => { for (let i = 0; i < m.N; i++) if (!st.seen[z][i]) { const [x, y] = at(i); v.append(ln(x - k * 0.18, y + k * 0.18, x + k * 0.18, y - k * 0.18, c.border, 1.4)); } startMark(v, at, m.s0, c); const [x, y] = at(st.tgt[z]); v.append(star(x, y, 11, P[z], c.fg)); }));
      stage.append(chart(w, 170, L("Mutual information $I(S;Z)$, nats", "互信息 $I(S;Z)$（nat）"), [["mi", c.blue, hist.map((q) => q[0])]], MAX, [0, 1.5], L("epoch", "轮次"), [Math.log(K), "log 4 = 1.39"]), chart(w, 170, L("Cells visited by any skill", "所有技能到过的格子"), [["cov", c.green, hist.map((q) => q[1])]], MAX, [0, 1, "%"], L("epoch", "轮次")));
      say(L(`Epoch ${st.n}: mutual information ${nf(st.mi)} of at most 1.39, coverage ${Math.round(st.cov * 100)}%. Hatched cells: skill ${z + 1} has not been there this epoch, so they cannot be its target.`, `第 ${st.n} 轮：互信息 ${nf(st.mi)}（上限 1.39），覆盖率 ${Math.round(st.cov * 100)}%。画斜线的格子：技能 ${z + 1} 这一轮没到过，不能当目标。`));
    }
    let acc = 0; const an = animator(stage, (dt) => { acc += dt; if (acc < 0.32) return true; acc = 0; return step(); }), pb = playButton(an, () => { if (st.n >= MAX) reset(); });
    ctrls.append(h("span", { class: "viz-lbl" }, L("show score of", "看谁的打分")), seg([0, 1, 2, 3].map((k) => [k, L("skill ", "技能 ") + (k + 1)]), z, (v) => { z = v; draw(); }), seg([["rooms", L("four rooms", "四个房间")], ["u", L("U maze", "U 形迷宫")], ["open", L("open field", "空地")]], mz, (v) => { pb.reset(); mz = v; reset(); }), pb, btn(L("one epoch", "走一轮"), () => { pb.reset(); step(); }), btn(L("reset", "重置"), () => { pb.reset(); reset(); })); reset(cfg.epoch ?? 2);
  }

  // ------------------------------------------------------------------- toy
  function toy({ stage, ctrls, foot }, cfg) {
    let k = clamp(cfg.cells ?? 1, 1, 4), share = clamp(cfg.shared ?? 0, 0, 1); flex(stage); const say = cap(foot), Q = [[[1, 1], [0, 0], [0, 1], [1, 0]], [[1, 2], [0, 3], [0, 2], [1, 3]], [[2, 1], [3, 0], [3, 1], [2, 0]], [[2, 2], [3, 3], [3, 2], [2, 3]]];
    function draw() {
      const c = hues(), P = [c.blue, c.orange, c.green, c.violet], sets = Q.map((q) => q.slice(0, k).map(([r, d]) => r * 4 + d)); if (share) sets.forEach((q) => { if (!q.includes(5)) q.push(5); });
      const p = new Float64Array(16), pz = sets.map((q) => { const v = new Float64Array(16); for (const i of q) { v[i] = 1 / q.length; p[i] += v[i] / 4; } return v; }), H = X.entropy(p), Hz = pz.reduce((a, v) => a + X.entropy(v) / 4, 0), I = H - Hz, cov = p.filter((q) => q > 0).length / 16;
      stage.innerHTML = ""; const tot = widthOf(stage), w1 = Math.min(230, tot), v = canvas(w1, w1 + 22), z = (w1 - 4) / 4; v.append(txt(2, 14, L("Cells each skill visits", "每个技能到的格子"), { size: 13 }));
      for (let i = 0; i < 16; i++) { const x = 2 + (i % 4) * z, y = 22 + Math.floor(i / 4) * z - 2, own = sets.map((q, j) => (q.includes(i) ? j : -1)).filter((j) => j >= 0); v.append(s("rect", { x, y, width: z, height: z, fill: c.surface, stroke: c.border })); own.forEach((j, n) => v.append(s("rect", { x: x + 3 + (n * (z - 6)) / own.length, y: y + 3, width: (z - 6) / own.length, height: z - 6, fill: P[j], opacity: 0.75, rx: 3 }))); }
      stage.append(v); const w2 = tot - w1 < 320 ? tot : tot - w1 - 20, b = canvas(w2, 210), x0 = 150, sc = (w2 - x0 - 64) / Math.log(16), row = (y, name, q, col, t) => b.append(txt(4, y + 15, name, { size: 13 }), s("rect", { x: x0, y, width: Math.max(1, q * sc), height: 22, rx: 3, fill: col, opacity: 0.85 }), txt(x0 + q * sc + 6, y + 16, t ?? nf(q), { size: 13, weight: 800 }));
      row(24, L("spread H(S)", "总的散开 H(S)"), H, c.muted); row(64, L("spread per skill H(S|Z)", "单个技能的散开 H(S|Z)"), Hz, c.muted); row(104, L("difference = I(S;Z)", "两者之差 = I(S;Z)"), I, c.blue); row(158, L("coverage", "覆盖率"), cov * Math.log(16), c.green, Math.round(cov * 100) + "%"); b.append(ln(x0 + Math.log(4) * sc, 98, x0 + Math.log(4) * sc, 132, c.fg, 1.6, { "stroke-dasharray": "4 4" }), txt(x0 + Math.log(4) * sc, 146, "log 4 = 1.39", { anchor: "middle", size: 12, fill: c.fg2 })); stage.append(b);
      say(share ? L(`All four skills now share one cell: the judge is unsure there and $I(S;Z)$ falls to ${nf(I)}.`, `四个技能共用一个格子：裁判在那里分不清，$I(S;Z)$ 降到 ${nf(I)}。`) : L(`${k} cell${k > 1 ? "s" : ""} per skill: $I(S;Z)$ = ${nf(H)} − ${nf(Hz)} = ${nf(I)}. Coverage is ${Math.round(cov * 100)}%, and mutual information does not notice.`, `每个技能 ${k} 格：$I(S;Z)$ = ${nf(H)} − ${nf(Hz)} = ${nf(I)}。覆盖率 ${Math.round(cov * 100)}%，互信息完全看不出来。`));
    }
    ctrls.append(slider(L("cells per skill", "每个技能几格"), { min: 1, max: 4, step: 1, value: k }, (v) => { k = v; draw(); }), seg([[0, L("no overlap", "不重叠")], [1, L("share one cell", "共用一格")]], share, (v) => { share = v; draw(); })); draw();
  }

  // -------------------------------------------------------------------- es
  function es({ stage, ctrls, foot }, cfg) {
    let fit = cfg.fit || "curiosity", st, hist = {}; const MAX = 60; flex(stage); const say = cap(foot), N = { curiosity: L("curiosity", "好奇心"), novelty: L("novelty of the end point", "终点新颖度"), random: L("random ranking", "随机排名") }, col = (k) => { const c = hues(); return { curiosity: c.blue, novelty: c.violet, random: c.muted }[k]; };
    const step = (d = true) => { if (st.gen >= MAX) return false; X.esStep(st, { fit }); hist[fit].push(X.esCoverage(st)); if (d) draw(); return st.gen < MAX; }, reset = (e = 0) => { st = X.esInit(cfg.seed ?? 1); hist[fit] = [0]; for (let i = 0; i < e; i++) step(false); draw(); };
    function draw() {
      const c = hues(), tot = widthOf(stage), nar = tot < 600, w1 = nar ? tot : Math.round(tot * 0.6), w2 = nar ? tot : tot - w1 - 20, { W, H, walls, start } = X.ESW, k = (w1 - 4) / W, v = canvas(w1, H * k + 26), px = (p) => [2 + p[0] * k, 24 + p[1] * k]; stage.innerHTML = "";
      v.append(txt(2, 15, L(`Generation ${st.gen}: 28 policies, one line each`, `第 ${st.gen} 代：28 个策略，一条线一个`), { size: 13 }), s("rect", { x: 2, y: 24, width: W * k, height: H * k, fill: c.surface, stroke: c.border }));
      for (let i = 0; i < st.err.length; i++) if (st.err[i] > 0.02) v.append(s("rect", { x: 2 + (i % W) * k, y: 24 + Math.floor(i / W) * k, width: k + 0.3, height: k + 0.3, fill: c.blue, opacity: (0.3 * st.err[i]).toFixed(3) }));
      for (const [a, b, d, e] of walls) v.append(s("rect", { x: 2 + a * k, y: 24 + b * k, width: (d - a) * k, height: (e - b) * k, fill: c.fg2, opacity: 0.9 }));
      for (const p of st.finals.slice(0, -28)) { const [x, y] = px(p); v.append(s("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: 1.8, fill: c.orange, opacity: 0.65 })); }
      [...st.pop].reverse().forEach((p, i) => { const sel = st.pop.length - 1 - i < 14; v.append(poly(p.tr.filter((_, t) => t % 5 === 0 || t === p.tr.length - 1).map(px), sel ? c.green : c.muted, sel ? 1.7 : 1, { opacity: sel ? 0.8 : 0.45 })); const [x, y] = px(p.end); v.append(s("circle", { cx: x, cy: y, r: 3, fill: sel ? c.green : c.muted })); });
      const [sx, sy] = px(start); v.append(ln(sx - 5, sy - 5, sx + 5, sy + 5, c.fg, 2.2), ln(sx - 5, sy + 5, sx + 5, sy - 5, c.fg, 2.2)); stage.append(v, chart(w2, 230, L("Cells where some policy ended", "有策略停在过的格子"), Object.keys(hist).map((q) => [q, col(q), hist[q]]), MAX, [0, 1, "%"], L("generation", "代")));
      leg.replaceChildren(legend([[L("prediction error still high", "预测误差还高"), c.blue, "box"], [L("selected (best 14)", "被选中（前 14）"), c.green], [L("not selected", "没选中"), c.muted], [L("earlier end points", "以前的终点"), c.orange, "box"]]), legend(Object.keys(hist).map((q) => [L("curve: ", "曲线：") + N[q], col(q)])));
      say(L(`Fitness: ${N[fit]}. After ${st.gen} generations some policy has ended in ${Math.round(100 * hist[fit][hist[fit].length - 1])}% of the cells.`, `适应度：${N[fit]}。${st.gen} 代之后，${Math.round(100 * hist[fit][hist[fit].length - 1])}% 的格子有策略停过。`));
    }
    let acc = 0; const an = animator(stage, (dt) => { acc += dt; if (acc < 0.3) return true; acc = 0; return step(); }), leg = h("div", {}), pb = playButton(an, () => { if (st.gen >= MAX) reset(); }); foot.prepend(leg);
    ctrls.append(h("span", { class: "viz-lbl" }, L("fitness", "适应度")), seg(Object.entries(N), fit, (q) => { pb.reset(); fit = q; reset(); }), pb, btn(L("one generation", "走一代"), () => { pb.reset(); step(); }), btn(L("reset", "重置"), () => { pb.reset(); hist = {}; reset(); })); reset(cfg.generation ?? 3);
  }

  const MODES = { klw, ramp, leads, toy, es };
  Viz.register("explore", (root, cfg) => MODES[cfg.mode](shell(root, cfg), cfg));
})();
