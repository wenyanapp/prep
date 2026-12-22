"use strict";
// Teaching widget for the course `divergence` (skills, exploration and adaptation as matching of visit distributions): one type,
// `divergence`, with five modes.
//   body    the set of reachable average visits, a prompt that pushes the visits to its edge, and the regret of a wrong prompt
//   loop    "add what is missing" run step by step: feedback, trusting the model, or random prompts; three kinds of target
//   dial    a limit on the average speed, held by one number that is corrected by measurements, or by a fixed penalty
//   choice  three sets of four skills with the same mutual information, valued by tasks of different smoothness
//   tilt    training data re-weighted by exp(r / tau)
// Fields: CONTENT_SPEC.md "divergence". Numbers: tools/divergence/check.py. Every control is driven by tools/divergence/test-widget.mjs.
(() => {
  if (!window.Viz) return;
  const { h, s, cssv, pal, mix, clamp, animator, shell, slider, btn, seg, legend, rng, randn, arrowPath } = Viz.util;
  const zh = () => (document.documentElement.lang || "").startsWith("zh");
  const L = (en, cn) => (zh() ? cn : en);
  const nf = (v, d = 2) => { const r = (+v).toFixed(d); return (/^-0\.?0*$/.test(r) ? r.slice(1) : r).replace(/^-/, "−"); };
  const C = () => ({ fg: cssv("--fg"), fg2: cssv("--fg-2"), muted: cssv("--muted"), border: cssv("--border-2"), surface: cssv("--surface"), p: ((q) => [q[0], q[2], q[1], q[3], q[4], q[5]])(pal()) }); // blue, orange, green, red, violet, teal
  const txt = (x, y, str, o = {}) => s("text", { x, y, "font-size": o.size || 13, fill: o.fill || cssv("--fg"), "font-weight": o.weight ?? 600, "text-anchor": o.anchor || "start", ...(o.halo ? { stroke: cssv("--surface"), "stroke-width": 4, "paint-order": "stroke" } : {}) }, str);
  const ln = (x1, y1, x2, y2, stroke, w = 1.5, extra = {}) => s("line", { x1, y1, x2, y2, stroke, "stroke-width": w, "stroke-linecap": "round", ...extra });
  const dot = (cx, cy, r, fill, extra = {}) => s("circle", { cx, cy, r, fill, ...extra });
  const rect = (x, y, w, hh, fill, extra = {}) => s("rect", { x, y, width: Math.max(0, w), height: Math.max(0, hh), fill, ...extra });
  const poly = (pts, stroke, w = 2.4, extra = {}) => s("path", { d: "M" + pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L"), fill: "none", stroke, "stroke-width": w, "stroke-linejoin": "round", "stroke-linecap": "round", ...extra });
  const arrow = (x1, y1, x2, y2, stroke, w = 3) => s("path", { d: arrowPath(x1, y1, x2, y2, 11), fill: "none", stroke, "stroke-width": w, "stroke-linecap": "round", "stroke-linejoin": "round" });
  const canvas = (W, H) => { const v = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H }); v.style.maxWidth = "100%"; v.style.height = "auto"; return v; };
  const widthOf = (stage, max = 720) => clamp(Math.round(stage.clientWidth || 700), 320, max);
  const capOf = (foot, str) => { const c = h("div", { class: "viz-caption" }, str); foot.append(c); return c; };
  const label = (str) => { const e = h("span", { class: "viz-lbl" }, str); e.style.fontWeight = "700"; return e; };

  // The reachable set: an ellipse { m : m' Q^-1 m <= 1 } around the origin, Q = A A' (the same A as in check.py).
  const A = [[1.6, 0.5], [0.5, 0.8]], Q = [[A[0][0] ** 2 + A[0][1] ** 2, A[0][0] * A[1][0] + A[0][1] * A[1][1]], [0, A[1][0] ** 2 + A[1][1] ** 2]]; Q[1][0] = Q[0][1];
  const mul = (w) => [Q[0][0] * w[0] + Q[0][1] * w[1], Q[1][0] * w[0] + Q[1][1] * w[1]], dt = (a, b) => a[0] * b[0] + a[1] * b[1], sub = (a, b) => [a[0] - b[0], a[1] - b[1]], add = (a, b) => [a[0] + b[0], a[1] + b[1]], len = (a) => Math.hypot(a[0], a[1]);
  const V = (w) => Math.sqrt(dt(w, mul(w))), reach = (w) => { const v = V(w), q = mul(w); return v > 0 ? [q[0] / v, q[1] / v] : [0, 0]; };
  const dir = (deg) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const RIM = Array.from({ length: 121 }, (_, i) => reach(dir(i * 3)));

  // ----------------------------------------------------------------- body
  function body({ stage, ctrls, foot }, cfg) {
    let a = cfg.prompt ?? 60, t = cfg.task ?? 20; const two = cfg.task != null, out = capOf(foot, "");
    function draw() {
      const c = C(), W = widthOf(stage, 640), H = Math.round(W * 0.62), u = W / 5.6, cx = W / 2, cy = H / 2, X = (m) => [cx + u * m[0], cy - u * m[1]]; stage.innerHTML = "";
      const v = canvas(W, H), z = dir(a), y = dir(t), b = reach(z), g = reach(y), O = X([0, 0]);
      v.append(poly(RIM.map(X), c.p[0], 2.4, { fill: mix(c.surface, c.p[0], 0.13) }), txt(...X([0.35, -1.22]), L("all reachable average visits", "所有能达到的平均访问"), { size: 12.5, fill: c.fg2, weight: 500 }));
      const wall = (d, p, col) => { const n = [-d[1], d[0]], q = [X(add(p, [n[0] * 1.25, n[1] * 1.25])), X(sub(p, [n[0] * 1.25, n[1] * 1.25]))]; v.append(ln(...q[0], ...q[1], col, 1.8, { "stroke-dasharray": "7 6" })); };
      if (two) {
        wall(y, g, c.p[1]); wall(y, b, c.p[3]); const gap = V(y) - dt(y, b), p0 = X(b), p1 = X(add(b, [y[0] * gap, y[1] * gap]));
        if (gap > 0.02) v.append(ln(...p0, ...p1, c.p[3], 6)); v.append(arrow(...O, ...X([y[0] * 0.8, y[1] * 0.8]), c.p[1]), dot(...X(g), 7, c.p[1], { stroke: c.surface, "stroke-width": 2 }));
        const e = X([y[0] * 0.98, y[1] * 0.98]); v.append(txt(e[0], e[1] + 4, L("task", "任务"), { fill: c.p[1], anchor: "middle", halo: 1, weight: 800 }));
        out.textContent = L(`Best possible for the task ${nf(V(y))}, this prompt collects ${nf(dt(y, b))}, regret ${nf(gap)}.`, `这个任务最多能得 ${nf(V(y))}，用现在的提示得到 ${nf(dt(y, b))}，遗憾 ${nf(gap)}。`);
      } else { wall(z, b, c.p[2]); out.textContent = L(`The prompt points at ${nf(a, 0)}°, the visits land at (${nf(b[0])}, ${nf(b[1])}), at ${nf((Math.atan2(b[1], b[0]) * 180) / Math.PI, 0)}°. Return z·b(z) = ${nf(V(z))}, the largest in the set.`, `提示指向 ${nf(a, 0)}°，平均访问落在 (${nf(b[0])}, ${nf(b[1])})，方向是 ${nf((Math.atan2(b[1], b[0]) * 180) / Math.PI, 0)}°。回报 z·b(z) = ${nf(V(z))}，是整个集合里最大的。`); }
      const e = X([z[0] * 0.98, z[1] * 0.98]); v.append(arrow(...O, ...X([z[0] * 0.8, z[1] * 0.8]), c.p[2]), dot(...O, 3.5, c.fg), dot(...X(b), 7, c.p[2], { stroke: c.surface, "stroke-width": 2 }), txt(e[0], e[1] + 4, L("prompt", "提示"), { fill: c.p[2], anchor: "middle", halo: 1, weight: 800 })); stage.append(v);
    }
    ctrls.append(slider(L("prompt direction $z$ (degrees)", "提示方向 $z$（度）").replace(/\$/g, ""), { min: -180, max: 180, step: 5, value: a }, (v) => { a = v; draw(); }));
    if (two) ctrls.append(slider(L("task direction (degrees)", "任务方向（度）"), { min: -180, max: 180, step: 5, value: t }, (v) => { t = v; draw(); }));
    const c = C(); foot.prepend(legend([[L("prompt and where it takes the visits", "提示，以及它把访问推到哪里"), c.p[2]], ...(two ? [[L("task and its best visits", "任务，以及它的最佳访问"), c.p[1]], [L("regret", "遗憾"), c.p[3], "solid", 4]] : [])])); draw();
  }

  // ----------------------------------------------------------------- loop
  const TARGET = { inside: [0.3, -0.2], edge: null, outside: [2.35, 1.35] }; TARGET.edge = reach(dir(100));
  const REAL = (m) => { const k = 0.8, q = 0.5; return [k * (Math.cos(q) * m[0] - Math.sin(q) * m[1]) + 0.15, k * (Math.sin(q) * m[0] + Math.cos(q) * m[1]) - 0.1]; }; // what a different body does with the model's answer
  const nearest = (t, rim) => rim.reduce((b, p) => (len(sub(p, t)) < len(sub(b, t)) ? p : b));
  function loop({ stage, ctrls, foot, root }, cfg) {
    let target = cfg.target || "inside", rule = cfg.rule || "feedback", real = cfg.body === "real", S; const N = 200, out = capOf(foot, "");
    const reset = () => { S = { w: [0, 0], sum: [0, 0], n: 0, pts: [], mean: [], err: [], g: rng(7) }; };
    const goal = () => { const t = TARGET[target], rim = real ? RIM.map(REAL) : RIM; return target === "inside" ? t : target === "edge" ? (real ? REAL(t) : t) : nearest(t, rim); };
    const one = () => {
      const t = target === "edge" && real ? REAL(TARGET.edge) : TARGET[target]; const w = rule === "random" ? dir(S.g() * 360) : S.n ? S.w : dir(160), q = reach(w), b = real ? REAL(q) : q;
      S.z = w; S.n++; S.sum = add(S.sum, b); S.w = add(S.w, sub(t, rule === "model" ? q : b)); S.pts.push(b); const m = [S.sum[0] / S.n, S.sum[1] / S.n]; S.mean.push(m); S.err.push(len(sub(m, goal())));
    };
    function draw() {
      const c = C(), W = widthOf(stage), nar = W < 560, pw = nar ? W : Math.round(W * 0.58), H = nar ? Math.round(W * 0.7) : 300, u = pw / 6, cx = pw * 0.44, cy = H * 0.54, X = (m) => [cx + u * m[0], cy - u * m[1]]; stage.innerHTML = ""; stage.style.flexWrap = "wrap"; stage.style.gap = "8px 14px";
      const v = canvas(pw, H), rim = real ? RIM.map(REAL) : RIM, t = target === "edge" && real ? REAL(TARGET.edge) : TARGET[target];
      v.append(poly(rim.map(X), c.p[0], 2.2, { fill: mix(c.surface, c.p[0], 0.13) })); if (real) v.append(poly(RIM.map(X), c.muted, 1.3, { "stroke-dasharray": "4 5" }));
      S.pts.slice(-60).forEach((p, i, a) => v.append(dot(...X(p), 3.4, mix(c.surface, c.p[1], 0.25 + (0.6 * (i + 1)) / a.length))));
      if (S.mean.length > 1) v.append(poly(S.mean.map(X), c.p[2], 2)); if (S.n) { const o = X([0, 0]), k = 0.75 / (len(S.z) || 1), e = X([S.z[0] * k, S.z[1] * k]); v.append(arrow(...o, ...e, c.p[4], 2.6)); v.append(dot(...X(S.mean[S.n - 1]), 6.5, c.p[2], { stroke: c.surface, "stroke-width": 2 })); }
      const q = X(t); v.append(ln(q[0] - 7, q[1] - 7, q[0] + 7, q[1] + 7, c.p[3], 3), ln(q[0] - 7, q[1] + 7, q[0] + 7, q[1] - 7, c.p[3], 3), txt(q[0], q[1] - 13, L("target", "目标"), { fill: c.p[3], anchor: "middle", halo: 1, weight: 800 })); stage.append(v);
      const ew = nar ? W : W - pw - 14, eh = nar ? 210 : 300, x0 = 46, x1 = ew - 10, y0 = 28, y1 = eh - 44, lx = (n) => x0 + (Math.log10(n) / Math.log10(N)) * (x1 - x0), lo = -3, hi = 0.6, ly = (e) => y1 - ((clamp(Math.log10(Math.max(e, 1e-9)), lo, hi) - lo) / (hi - lo)) * (y1 - y0), g = canvas(ew, eh);
      for (const n of [1, 10, 100]) g.append(ln(lx(n), y0, lx(n), y1, c.border, 1), txt(lx(n), y1 + 17, String(n), { size: 11.5, anchor: "middle", weight: 500, fill: c.fg2 })); for (const k of [-3, -2, -1, 0]) g.append(ln(x0, ly(10 ** k), x1, ly(10 ** k), c.border, 1), txt(x0 - 6, ly(10 ** k) + 4, k === 0 ? "1" : (10 ** k).toString(), { size: 11.5, anchor: "end", weight: 500, fill: c.fg2 }));
      g.append(txt(6, 14, L("distance: average visit to target", "平均访问到目标的距离"), { size: 12.5 }), txt((x0 + x1) / 2, eh - 6, L("prompts tried", "用过的提示个数"), { size: 12, weight: 500, anchor: "middle", fill: c.fg2 }));
      g.append(ln(lx(1), ly(1.6), lx(N), ly(1.6 / N), c.muted, 1.4, { "stroke-dasharray": "6 5" }), ln(lx(1), ly(1.6), lx(N), ly(1.6 / Math.sqrt(N)), c.muted, 1.4, { "stroke-dasharray": "2 5" }), txt(lx(60), ly(1.6 / 60) + 20, "1/n", { size: 12, fill: c.fg2, anchor: "end" }), txt(lx(60), ly(1.6 / Math.sqrt(60)) - 8, "1/√n", { size: 12, fill: c.fg2 }));
      if (S.n > 1) g.append(poly(S.err.map((e, i) => [lx(i + 1), ly(e)]), c.p[2], 2.6)); if (S.n) g.append(dot(lx(S.n), ly(S.err[S.n - 1]), 4.5, c.p[2])); stage.append(g);
      const far = S.pts.slice(-20), sp = far.length > 5 ? Math.max(...far.map((p) => len(sub(p, far[far.length - 1])))) : null;
      out.textContent = !S.n ? L("Press play, or step once.", "按播放，或者单步走。") : L(`After ${S.n} prompts the average visit is ${nf(S.err[S.n - 1], 3)} from the ${target === "outside" ? "closest reachable point" : "target"}.`, `用过 ${S.n} 个提示后，平均访问离${target === "outside" ? "最近的可达点" : "目标"} ${nf(S.err[S.n - 1], 3)}。`) + (sp == null || S.n < 40 ? "" : sp > 0.6 ? L(" The prompt never rests: this is exploration.", " 提示停不下来：这就是探索。") : L(" The prompt has settled: this is adaptation.", " 提示已经停下来：这就是适应。"));
    }
    const an = animator(root, () => { for (let i = 0; i < (S.n < 20 ? 1 : 3) && S.n < N; i++) one(); draw(); return S.n < N; });
    const play = btn("▶ " + L("play", "播放"), () => { if (an.on) an.stop(); else { if (S.n >= N) reset(); an.start(); } play.textContent = an.on ? "❚❚ " + L("pause", "暂停") : "▶ " + L("play", "播放"); }, "primary"); an.onStop = () => (play.textContent = "▶ " + L("play", "播放"));
    const again = () => { an.stop(); play.textContent = "▶ " + L("play", "播放"); reset(); draw(); };
    const step = btn(L("one step", "走一步"), () => { an.stop(); if (S.n < N) one(); draw(); }), jump = btn(L("to 200", "直接到 200"), () => { an.stop(); while (S.n < N) one(); draw(); });
    ctrls.append(play, step, jump, btn(L("reset", "重置"), again), label(L("target", "目标")), seg([["inside", L("inside", "内部")], ["edge", L("on the edge", "边上")], ["outside", L("out of reach", "够不着")]], target, (v) => { target = v; again(); }));
    ctrls.append(label(L("next prompt", "下一个提示")), seg([["feedback", L("add what is missing", "补上缺的")], ["model", L("trust the model", "只信模型")], ["random", L("random", "随机")]], rule, (v) => { rule = v; again(); }), label(L("body", "身体")), seg([["model", L("as trained", "和训练时一样")], ["real", L("changed", "变了")]], real ? "real" : "model", (v) => { real = v === "real"; again(); }));
    const c = C(); foot.prepend(legend([[L("visits of one prompt", "一个提示的访问"), c.p[1], "dotted", 4], [L("average so far", "到目前的平均"), c.p[2]], [L("current prompt", "当前提示"), c.p[4]]])); reset(); for (let i = 0; i < (cfg.n || 0); i++) one(); draw();
  }

  // ----------------------------------------------------------------- choice
  // Values: check.py section 3 (exact occupancies, 800,000 Gaussian tasks). I is 1.345 for all three.
  const LEN = [0, 1, 2, 4, 8], c5 = 5, D4 = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const lineTo = (k) => D4.map((d) => Array.from({ length: k + 1 }, (_, i) => [c5 + d[0] * i, c5 + d[1] * i]));
  const SETS = [{ k: "one", paths: lineTo(1), v: [0.998, 0.834, 0.51, 0.269, 0.136], hz: 0.13, d: 1.6 }, { k: "four", paths: lineTo(4), v: [0.912, 0.934, 0.953, 0.802, 0.488], hz: 0.52, d: 6.0 }, { k: "corner", paths: D4.map((d, i) => { const e = D4[(i + 1) % 4]; return [...Array.from({ length: 6 }, (_, j) => [c5 + d[0] * j, c5 + d[1] * j]), ...Array.from({ length: 5 }, (_, j) => [c5 + d[0] * 5 + e[0] * (j + 1), c5 + d[1] * 5 + e[1] * (j + 1)])]; }), v: [0.763, 0.786, 0.823, 0.858, 0.686], hz: 1.18, d: 9.7 }];
  const gain = (path, r) => path.slice(0, -1).reduce((a, [i, j], t) => a + 0.03 * 0.97 ** t * r[i][j], 0) + 0.97 ** (path.length - 1) * r[path[path.length - 1][0]][path[path.length - 1][1]];
  function task(l, g) { // Gaussian field with correlation exp(-d^2 / 2 l^2): white noise smoothed with a Gaussian of width l / sqrt 2
    if (!l) return Array.from({ length: 11 }, () => Array.from({ length: 11 }, () => randn(g)));
    const q = l / Math.SQRT2, R = Math.ceil(3 * q), n = 11 + 2 * R, e = Array.from({ length: n }, () => Array.from({ length: n }, () => randn(g))), k = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * q * q))), z = Math.sqrt(k.reduce((a, b) => a + b * b, 0)), w = k.map((x) => x / z);
    const a = e.map((row) => Array.from({ length: 11 }, (_, j) => w.reduce((s0, x, i) => s0 + x * row[j + i], 0))); return Array.from({ length: 11 }, (_, i) => Array.from({ length: 11 }, (_, j) => w.reduce((s0, x, m) => s0 + x * a[i + m][j], 0)));
  }
  function choice({ stage, ctrls, foot }, cfg) {
    let l = cfg.l ?? 0, seed = 3; const out = capOf(foot, ""), NAME = () => [L("one step away", "走一步就停"), L("four steps away", "走四步停下"), L("to the corners", "走到四个角")];
    function draw() {
      const c = C(), W = widthOf(stage), nar = W < 560, w = nar ? W : Math.floor((W - 24) / 3), r = task(LEN[l], rng(seed * 101 + l)), best = SETS.map((q) => q.v[l]).reduce((a, b, i, v) => (b > v[a] ? i : a), 0); stage.innerHTML = ""; stage.style.flexWrap = "wrap"; stage.style.gap = "10px 12px";
      SETS.forEach((q, m) => {
        const G0 = nar ? 150 : w - 8, u = G0 / 11, H = nar ? 166 : G0 + 104, v = canvas(w, H), x0 = 4, y0 = nar ? 6 : 24, col = [c.p[0], c.p[1], c.p[2], c.p[4]];
        for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) v.append(rect(x0 + j * u, y0 + i * u, u + 0.4, u + 0.4, mix(c.surface, r[i][j] > 0 ? c.p[2] : c.p[3], clamp(Math.abs(r[i][j]) / 3, 0, 0.62))));
        v.append(rect(x0, y0, G0, G0, "none", { stroke: m === best ? c.fg : c.border, "stroke-width": m === best ? 3 : 1.2 }));
        const got = q.paths.map((p) => gain(p, r)), top = got.indexOf(Math.max(...got)), P = ([i, j]) => [x0 + (j + 0.5) * u, y0 + (i + 0.5) * u];
        q.paths.forEach((p, k) => { v.append(poly(p.map(P), c.surface, 5.4), poly(p.map(P), col[k], 3)); const e = P(p[p.length - 1]); v.append(dot(...e, u * 0.42, col[k], { stroke: k === top ? c.fg : c.surface, "stroke-width": k === top ? 3 : 1.5 })); }); v.append(dot(...P([5, 5]), 3.2, c.fg));
        const tx = nar ? G0 + 18 : x0, ty = nar ? 22 : y0 + G0 + 20, bw = nar ? W - G0 - 30 : G0; v.append(txt(nar ? tx : x0, nar ? ty : 15, NAME()[m], { size: 13.5, weight: 800, fill: m === best ? c.fg : c.fg2 }));
        const yy = nar ? ty + 20 : ty; v.append(txt(tx, yy, `I = 1.345   H(S|Z) = ${nf(q.hz)}`, { size: 12.5, weight: 500, fill: c.fg2 }), txt(tx, yy + 20, L(`best of 4 on this task ${nf(got[top])}`, `这个任务四选一得 ${nf(got[top])}`), { size: 12.5, weight: 500, fill: c.fg2 }));
        v.append(rect(tx, yy + 30, bw, 20, mix(c.surface, c.muted, 0.18)), rect(tx, yy + 30, bw * q.v[l], 20, m === best ? c.p[2] : mix(c.surface, c.muted, 0.6)), txt(tx + 6, yy + 45, L(`average over tasks ${nf(q.v[l])}`, `所有任务的平均 ${nf(q.v[l])}`), { size: 12.5, weight: 800, fill: q.v[l] > 0.62 ? c.surface : c.fg })); stage.append(v);
      });
      out.textContent = L(`${LEN[l] ? `Tasks correlated over ${LEN[l]} cell${LEN[l] > 1 ? "s" : ""}` : "Pure-noise tasks"}: the most valuable set is "${NAME()[best]}" (${nf(SETS[best].v[l])}). Mutual information is 1.345 for all three.`, `${LEN[l] ? `任务的相关长度为 ${LEN[l]} 格` : "任务是纯噪声"}：最有价值的一组是“${NAME()[best]}”（${nf(SETS[best].v[l])}）。三组的互信息都是 1.345。`);
    }
    ctrls.append(label(L("tasks vary over", "任务变化的尺度")), seg(LEN.map((x, i) => [i, x ? L(`${x} cell${x > 1 ? "s" : ""}`, `${x} 格`) : L("pure noise", "纯噪声")]), l, (v) => { l = v; draw(); }), btn(L("another task", "换一个任务"), () => { seed++; draw(); }));
    const c = C(); foot.prepend(legend([[L("the task pays here", "任务在这里给分"), mix(c.surface, c.p[2], 0.5), "box"], [L("the task charges here", "任务在这里扣分"), mix(c.surface, c.p[3], 0.5), "box"], [L("the most valuable set", "最有价值的一组"), c.p[2], "box"]])); draw();
  }

  // ----------------------------------------------------------------- tilt
  const GX = Array.from({ length: 201 }, (_, i) => i / 200), bump = (x, m, q) => Math.exp(-((x - m) ** 2) / (2 * q * q));
  const NU = (() => { const v = GX.map((x) => 0.72 * bump(x, 0.25, 0.09) / 0.09 + 0.26 * bump(x, 0.55, 0.06) / 0.06 + 0.02 * bump(x, 0.87, 0.025) / 0.025), z = v.reduce((a, b) => a + b, 0); return v.map((q) => q / z); })(), RW = GX.map((x) => 0.5 * bump(x, 0.52, 0.1) + bump(x, 0.87, 0.03));
  function tilt({ stage, ctrls, foot }, cfg) {
    let k = Math.log10(cfg.tau ?? 1); const out = capOf(foot, "");
    function draw() {
      const c = C(), W = widthOf(stage), H = 300, x0 = 14, x1 = W - 14, y0 = 26, y1 = 250, tau = 10 ** k, X = (x) => x0 + x * (x1 - x0); stage.innerHTML = "";
      const top = Math.max(...RW), e = NU.map((n, i) => n * Math.exp((RW[i] - top) / tau)), z = e.reduce((a, b) => a + b, 0), q = e.map((v) => v / z), M = Math.max(...NU, ...q), Y = (v) => y1 - (v / M) * (y1 - y0) * 0.96, YR = (r) => y1 - r * (y1 - y0) * 0.9, v = canvas(W, H);
      const area = (d, col, o) => v.append(poly([[X(0), y1], ...d.map((p, i) => [X(GX[i]), Y(p)]), [X(1), y1]], col, 1.8, { fill: mix(c.surface, col, o) }));
      area(NU, c.muted, 0.25); area(q, c.p[0], 0.35); v.append(poly(RW.map((r, i) => [X(GX[i]), YR(r)]), c.p[1], 2.6, { "stroke-dasharray": "7 5" }), ln(x0, y1, x1, y1, c.fg2, 1.4), txt((x0 + x1) / 2, y1 + 20, L("body states, put on a line", "身体状态，排成一条线"), { size: 12.5, anchor: "middle", weight: 500, fill: c.fg2 }), txt(X(0.87), 18, L("rare but best", "少见但最好"), { size: 12.5, anchor: "middle", fill: c.p[1] }), txt(X(0.5), YR(0.5) - 12, L("common, half as good", "常见，一半好"), { size: 12.5, anchor: "middle", fill: c.p[1], halo: 1 })); stage.append(v);
      const r = q.reduce((a, p, i) => a + p * RW[i], 0), kl = q.reduce((a, p, i) => a + (p > 1e-15 ? p * Math.log(p / NU[i]) : 0), 0);
      out.textContent = L(`Temperature ${tau >= 1 ? nf(tau, 1) : nf(tau, 3)}: average reward of the target ${nf(r)}, distance from the data (KL) ${nf(kl)} nat.`, `温度 ${tau >= 1 ? nf(tau, 1) : nf(tau, 3)}：目标分布的平均奖励 ${nf(r)}，离训练数据的距离（KL）${nf(kl)} nat。`);
    }
    ctrls.append(slider(L("temperature", "温度"), { min: 0.02, max: 10, value: 10 ** k }, (v) => { k = Math.log10(v); draw(); }, true));
    const c = C(); foot.prepend(legend([[L("training data", "训练数据"), mix(c.surface, c.muted, 0.6), "box"], [L("target: data re-weighted", "目标：重新加权后的数据"), mix(c.surface, c.p[0], 0.6), "box"], [L("reward", "奖励"), c.p[1], "dashed"]])); draw();
  }

  // ----------------------------------------------------------------- dial
  // What one body can do, drawn as (average speed, average reward): a convex polygon. A prompt "reward - lambda * speed" goes to a corner.
  const HULL = [[0.05, 0.15], [0.9, 0.62], [2.9, 1], [3.1, 0.35], [1.8, 0.02], [0.3, 0]], STEP = 0.05, corner = (l) => HULL.reduce((b, p) => (p[1] - l * p[0] > b[1] - l * b[0] + 1e-12 ? p : b));
  function dial({ stage, ctrls, foot, root }, cfg) {
    let rule = cfg.rule || "dial", fixed = cfg.lambda ?? 0.4, lim = cfg.limit ?? 0.5, S; const N = 200, out = capOf(foot, "");
    const reset = () => { S = { l: 0, sum: [0, 0], n: 0, pts: [], mean: [] }; };
    const one = () => { S.used = rule === "dial" ? S.l : fixed; const p = corner(S.used); S.n++; S.sum = add(S.sum, p); S.l = Math.max(0, S.l + STEP * (p[0] - lim)); S.pts.push(p); S.mean.push([S.sum[0] / S.n, S.sum[1] / S.n]); };
    function draw() {
      const c = C(), W = widthOf(stage), nar = W < 560, pw = nar ? W : Math.round(W * 0.56), H = nar ? Math.round(W * 0.8) : 310, x0 = 40, x1 = pw - 10, y0 = 42, y1 = H - 44, X = (m) => [x0 + (m[0] / 3.3) * (x1 - x0), y1 - (m[1] / 1.12) * (y1 - y0)]; stage.innerHTML = ""; stage.style.flexWrap = "wrap"; stage.style.gap = "8px 14px";
      const v = canvas(pw, H), q = X([lim, 0])[0]; v.append(rect(q, y0, x1 - q, y1 - y0, mix(c.surface, c.p[3], 0.1)), poly([...HULL, HULL[0]].map(X), c.p[0], 2.2, { fill: mix(c.surface, c.p[0], 0.16) }), ln(x0, y1, x1, y1, c.fg2, 1.3), ln(x0, y0, x0, y1, c.fg2, 1.3), ln(q, y0, q, y1, c.p[3], 2.2, { "stroke-dasharray": "7 5" }));
      for (const k of [0, 1, 2, 3]) v.append(txt(X([k, 0])[0], y1 + 17, String(k), { size: 11.5, anchor: "middle", weight: 500, fill: c.fg2 }));
      v.append(txt((x0 + x1) / 2, H - 8, L("average speed (m/s)", "平均速度（m/s）"), { size: 12, weight: 500, anchor: "middle", fill: c.fg2 }), txt(4, 14, L("average reward", "平均奖励"), { size: 12, weight: 500, fill: c.fg2 }), txt(clamp(q, x0 + 24, x1 - 24), y0 - 8, L("limit", "上限"), { size: 12.5, anchor: "middle", fill: c.p[3], weight: 800 }));
      [[0, L("stand", "站着"), 10, 22], [1, L("walk", "走"), -4, -12], [2, L("run", "跑"), -14, -9]].forEach(([i, t, dx, dy]) => { const e = X(HULL[i]); v.append(dot(...e, 4.5, c.p[0]), txt(e[0] + dx, e[1] + dy, t, { size: 12.5, fill: c.fg, anchor: i ? "middle" : "start", halo: 1 })); });
      if (S.n) { v.append(dot(...X(S.pts[S.n - 1]), 8, "none", { stroke: c.p[1], "stroke-width": 3.4 })); if (S.n > 1) v.append(poly(S.mean.map(X), c.p[2], 2)); v.append(dot(...X(S.mean[S.n - 1]), 7, c.p[2], { stroke: c.surface, "stroke-width": 2 })); } stage.append(v);
      const gw = nar ? W : W - pw - 14, gh = nar ? 200 : 310, a0 = 34, a1 = gw - 10, b0 = 28, b1 = gh - 44, T = Math.max(20, S.n), top = Math.max(1.2 * lim, 0.6, ...S.mean.map((m) => m[0])) * 1.05, gx = (n) => a0 + (n / T) * (a1 - a0), gy = (u) => b1 - (u / top) * (b1 - b0), g = canvas(gw, gh);
      g.append(ln(a0, b1, a1, b1, c.fg2, 1.3), ln(a0, b0, a0, b1, c.fg2, 1.3), txt(4, 14, L("average speed so far", "到目前的平均速度"), { size: 12.5 }), ln(a0, gy(lim), a1, gy(lim), c.p[3], 2.2, { "stroke-dasharray": "7 5" }), txt(a0 - 5, gy(lim) + 4, nf(lim, 1), { size: 11.5, anchor: "end", weight: 700, fill: c.p[3] }), txt((a0 + a1) / 2, gh - 8, L("steps", "步数"), { size: 12, weight: 500, anchor: "middle", fill: c.fg2 }), txt(a1, b1 + 17, String(T), { size: 11.5, anchor: "end", weight: 500, fill: c.fg2 }), txt(a0, b1 + 17, "0", { size: 11.5, anchor: "middle", weight: 500, fill: c.fg2 }));
      if (S.n > 1) g.append(poly(S.mean.map((m, i) => [gx(i + 1), gy(m[0])]), c.p[2], 2.6)); if (S.n) g.append(dot(gx(S.n), gy(S.mean[S.n - 1][0]), 4.5, c.p[2])); stage.append(g);
      if (!S.n) { out.textContent = L("Press play, or step once.", "按播放，或者单步走。"); return; }
      const m = S.mean[S.n - 1], b = Math.ceil((100 * S.l) / (STEP * S.n) - 1e-9) / 100; out.textContent = rule === "dial"
        ? L(`After ${S.n} steps: average speed ${nf(m[0])} m/s (limit ${nf(lim)}), average reward ${nf(m[1])}. The dial reads ${nf(S.l)}, so the overshoot is at most ${nf(b)}.`, `${S.n} 步之后：平均速度 ${nf(m[0])} m/s（上限 ${nf(lim)}），平均奖励 ${nf(m[1])}。旋钮停在 ${nf(S.l)}，所以最多超出 ${nf(b)}。`)
        : L(`After ${S.n} steps: average speed ${nf(m[0])} m/s (limit ${nf(lim)}), average reward ${nf(m[1])}. A fixed penalty of ${nf(fixed)} always picks the same corner: ${m[0] > lim ? "too fast" : "slower than it has to be"}.`, `${S.n} 步之后：平均速度 ${nf(m[0])} m/s（上限 ${nf(lim)}），平均奖励 ${nf(m[1])}。固定惩罚 ${nf(fixed)} 永远选同一个角：${m[0] > lim ? "太快" : "慢过了头"}。`);
    }
    const P = () => "▶ " + L("play", "播放"), an = animator(root, () => { for (let i = 0; i < (S.n < 20 ? 1 : 3) && S.n < N; i++) one(); draw(); return S.n < N; });
    const play = btn(P(), () => { if (an.on) an.stop(); else { if (S.n >= N) reset(); an.start(); } play.textContent = an.on ? "❚❚ " + L("pause", "暂停") : P(); }, "primary"); an.onStop = () => (play.textContent = P());
    const again = (k = 0) => { an.stop(); play.textContent = P(); reset(); while (S.n < k) one(); draw(); };
    ctrls.append(play, btn(L("one step", "走一步"), () => { an.stop(); if (S.n < N) one(); draw(); }), btn(L("to 200", "直接到 200"), () => { an.stop(); while (S.n < N) one(); draw(); }), btn(L("reset", "重置"), () => again()), seg([["dial", L("the dial", "旋钮")], ["fixed", L("fixed penalty", "固定惩罚")]], rule, (x) => { rule = x; again(S.n); }));
    ctrls.append(slider(L("limit (m/s)", "上限（m/s）"), { min: 0.1, max: 2.5, step: 0.1, value: lim }, (x) => { lim = x; again(S.n); }), slider(L("fixed penalty", "固定惩罚的大小"), { min: 0, max: 1, step: 0.05, value: fixed }, (x) => { fixed = x; again(S.n); }));
    const c = C(); foot.prepend(legend([[L("where the current prompt goes", "当前提示去的角"), c.p[1]], [L("average so far", "到目前的平均"), c.p[2]], [L("everything the body can do", "身体能做到的全部"), mix(c.surface, c.p[0], 0.5), "box"], [L("over the limit", "超过上限"), mix(c.surface, c.p[3], 0.3), "box"]])); again(cfg.n || 0);
  }

  const MODES = { body, loop, dial, choice, tilt };
  Viz.register("divergence", (root, cfg) => MODES[cfg.mode]({ ...shell(root, cfg), root }, cfg));
})();
