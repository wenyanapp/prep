"use strict";
// Teaching widget for the course `probe` (exploration with foundation models): one type, `probe`, with seven modes.
//   belief  skills as lines over the belief, their upper envelope, and the two gaps; optionally a probe that spreads the belief
//   drawer  a stuck drawer to play with: two pulls, one light touch, a limited number of tries
//   budget  success against the number of tries, with and without a probe (exact dynamic programming)
//   grid    eight worlds, two questions: more bits against a better next try
//   stack   rows split into "can do now / information gap / skill gap"
//   cross   a 2 x 2 experiment read along either side
//   map     interactive literature map, coloured by what picks the next trial
// Fields: CONTENT_SPEC.md "probe". Numbers: tools/probe/check.py. Every control is driven by tools/probe/test-widget.mjs.
(() => {
  if (!window.Viz) return;
  const { h, s, cssv, pal, mix, clamp, animator, shell, slider, btn, seg, legend } = Viz.util;
  const zh = () => (document.documentElement.lang || "").startsWith("zh");
  const L = (en, cn) => (zh() ? cn : en);
  const nf = (v, d = 1) => { const r = (+v).toFixed(d); return (/^-0\.?0*$/.test(r) ? r.slice(1) : r).replace(/^-/, "−"); };
  const pc = (v, d = 1) => nf(100 * v, d).replace(/\.0$/, "") + "%";
  const C = () => ({ fg: cssv("--fg"), fg2: cssv("--fg-2"), muted: cssv("--muted"), border: cssv("--border-2"), surface: cssv("--surface"), p: ((q) => [q[0], q[2], q[1], q[3], q[4], q[5]])(pal()) }); // blue, orange, green, red, violet, teal
  const txt = (x, y, str, o = {}) => s("text", { x, y, "font-size": o.size || 13, fill: o.fill || cssv("--fg"), "font-weight": o.weight ?? 600, "text-anchor": o.anchor || "start", ...(o.halo ? { stroke: cssv("--surface"), "stroke-width": 4, "paint-order": "stroke" } : {}), ...(o.attrs || {}) }, str);
  const ln = (x1, y1, x2, y2, stroke, w = 1.5, extra = {}) => s("line", { x1, y1, x2, y2, stroke, "stroke-width": w, "stroke-linecap": "round", ...extra });
  const dot = (cx, cy, r, fill, extra = {}) => s("circle", { cx, cy, r, fill, ...extra });
  const rect = (x, y, w, hh, fill, extra = {}) => s("rect", { x, y, width: Math.max(0, w), height: Math.max(0, hh), fill, ...extra });
  const poly = (pts, stroke, w = 2.4, extra = {}) => s("path", { d: "M" + pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L"), fill: "none", stroke, "stroke-width": w, "stroke-linejoin": "round", "stroke-linecap": "round", ...extra });
  const canvas = (W, H) => { const v = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H }); v.style.maxWidth = "100%"; v.style.height = "auto"; return v; };
  const widthOf = (stage, max = 720) => clamp(Math.round(stage.clientWidth || 700), 320, max);
  const capOf = (foot, str) => { const c = h("div", { class: "viz-caption" }, str); foot.append(c); return c; };
  const label = (str) => { const e = h("span", { class: "viz-lbl" }, str); e.style.fontWeight = "700"; return e; };
  const flex = (stage, gap = "12px 18px") => { stage.style.flexWrap = "wrap"; stage.style.gap = gap; stage.style.alignItems = "flex-start"; };
  const toggle = (name, on, set) => { const b = btn(name, () => { on = !on; b.classList.toggle("on", on); set(on); }, "r3-toggle" + (on ? " on" : "")); return b; };
  // the three parts of "one attempt": can do now (green), information gap (orange), skill gap (grey)
  const PART = () => { const c = C(); return [[L("can do now", "现在就能做成"), c.p[2]], [L("information gap", "信息缺口"), c.p[1]], [L("skill gap", "能力缺口"), mix(c.surface, c.muted, 0.42)]]; };

  // ----------------------------------------------------------------- belief
  // World 0 = sticky rail, world 1 = tilted rail; the belief p is P(tilted). A skill is the line (1-p) h0 + p h1.
  function belief({ stage, ctrls, foot }, cfg) {
    const S = cfg.s ?? 0.6; let on = { A: false, B: false, G: false }, g = cfg.g ?? 0.45, p = cfg.p ?? 0.5, eps = cfg.eps ?? 0.1, probe = !!cfg.probe;
    for (const k of cfg.skills || ["A", "B"]) on[k] = true; flex(stage);
    const NAME = () => ({ A: L("A: pull hard", "A：用力拉"), B: L("B: lift and pull", "B：边抬边拉"), G: L("G: generalist", "G：通用技能") });
    const out = capOf(foot, "");
    function draw() {
      const c = C(), W = widthOf(stage), nar = W < 560, bw = 124, pw = nar ? W : W - bw - 18, H = 330, x0 = 48, x1 = pw - 14, y0 = 26, y1 = 270; stage.innerHTML = "";
      const X = (q) => x0 + q * (x1 - x0), Y = (v) => y1 - v * (y1 - y0), sk = { A: [S, 0], B: [0, S], G: [g, g] }, col = { A: c.p[0], B: c.p[4], G: c.p[5] };
      const lib = Object.keys(sk).filter((k) => on[k]), val = (k, q) => (1 - q) * sk[k][0] + q * sk[k][1];
      const V = (q) => Math.max(0, ...lib.map((k) => val(k, q))), top = [0, 1].map((w) => Math.max(0, ...lib.map((k) => sk[k][w]))), U = (q) => (1 - q) * top[0] + q * top[1];
      const best = (q) => lib.reduce((b, k) => (b == null || val(k, q) > val(b, q) + 1e-12 ? k : b), null);
      const v = canvas(pw, H), grid = Array.from({ length: 101 }, (_, i) => i / 100);
      for (const t of [0, 0.2, 0.4, 0.6, 0.8, 1]) v.append(ln(x0, Y(t), x1, Y(t), c.border, 1), txt(x0 - 7, Y(t) + 4, pc(t), { size: 11.5, anchor: "end", weight: 500, fill: c.fg2 }));
      v.append(txt(8, 14, L("chance that the next try works", "下一次尝试的成功率"), { size: 12.5 }));
      v.append(txt(x0, y1 + 18, L("surely sticky", "一定是涩"), { size: 12, weight: 500, fill: c.fg2 }), txt(x1, y1 + 18, L("surely tilted", "一定是歪"), { size: 12, weight: 500, fill: c.fg2, anchor: "end" }), txt((x0 + x1) / 2, y1 + 38, L("belief: how likely is the rail tilted?", "信念：导轨是歪的可能性有多大？"), { size: 12.5, anchor: "middle" }));
      for (const k of lib) v.append(ln(X(0), Y(val(k, 0)), X(1), Y(val(k, 1)), col[k], 1.8, { "stroke-dasharray": "2 5" }));
      if (lib.length) v.append(ln(X(0), Y(U(0)), X(1), Y(U(1)), c.p[1], 2.2, { "stroke-dasharray": "8 6" }), poly(grid.map((q) => [X(q), Y(V(q))]), c.p[2], 4.2));
      // each skill is named where it is highest
      const used = []; for (const k of lib) { const q = k === "A" ? 0.02 : k === "B" ? 0.98 : 0.37, y = Y(val(k, q)) - 10; used.push(y); v.append(txt(X(q), y, NAME()[k], { size: 12.5, fill: col[k], weight: 800, halo: 1, anchor: k === "A" ? "start" : k === "B" ? "end" : "middle" })); }
      const now = V(p), told = U(p); let got = 0;
      if (probe && lib.length) { // symmetric two-answer probe with error eps; it never opens the drawer itself
        const mT = p * (1 - eps) + (1 - p) * eps, qT = mT > 0 ? (p * (1 - eps)) / mT : p, mS = 1 - mT, qS = mS > 0 ? (p * eps) / mS : p, after = mT * V(qT) + mS * V(qS); got = after - now;
        v.append(ln(X(qS), Y(V(qS)), X(qT), Y(V(qT)), c.p[3], 2.6)); for (const [q, w] of [[qS, L("answer: sticky", "回答：涩")], [qT, L("answer: tilted", "回答：歪")]]) v.append(ln(X(q), y1, X(q), Y(V(q)), c.p[3], 1.2, { "stroke-dasharray": "3 4" }), dot(X(q), Y(V(q)), 6, c.p[3], { stroke: c.surface, "stroke-width": 2 }), txt(clamp(X(q), x0 + 42, x1 - 42), y1 - 6, w, { size: 11.5, fill: c.p[3], anchor: "middle", halo: 1 }));
        if (got > 1e-9) v.append(ln(X(p), Y(now), X(p), Y(after), c.p[3], 6)); v.append(dot(X(p), Y(after), 5, c.p[3], { stroke: c.surface, "stroke-width": 1.5 }));
      } else if (told > now + 1e-9) v.append(ln(X(p), Y(now), X(p), Y(told), c.p[1], 6));
      v.append(ln(X(p), y1, X(p), Y(now), c.p[2], 6), dot(X(p), Y(now), 6.5, c.p[2], { stroke: c.surface, "stroke-width": 2 }), s("path", { d: `M${X(p)},${y1 + 2}l-7,11h14z`, fill: c.fg })); stage.append(v);
      // the same three numbers as one stacked bar
      const P = PART(), parts = [now, told - now, 1 - told];
      if (nar) { const b = canvas(W, 74); let x = 8; const k = W - 16; parts.forEach((q, i) => { b.append(rect(x, 22, q * k, 30, P[i][1])); if (q > 0.09) b.append(txt(x + (q * k) / 2, 42, pc(q), { size: 13, anchor: "middle", weight: 800, fill: i === 2 ? c.fg : c.surface })); x += q * k; }); b.append(txt(8, 14, L("one try, split into three", "一次尝试分成三份"), { size: 12.5 })); stage.append(b, legend(P.map(([n, q]) => [n, q, "box"]))); }
      else { const b = canvas(bw, H); let y = y1; parts.forEach((q, i) => { const hh = q * (y1 - y0); const two = q > 0.14, fill = i === 2 ? c.fg : c.surface; b.append(rect(8, y - hh, 108, hh, P[i][1])); if (q > 0.05) b.append(txt(62, y - hh / 2 + (two ? 14 : 5), pc(q), { size: 14, anchor: "middle", weight: 800, fill })); if (two) b.append(txt(62, y - hh / 2 - 4, P[i][0], { size: 12, anchor: "middle", weight: 600, fill })); y -= hh; }); b.append(txt(62, y1 + 18, L("one try", "一次尝试"), { size: 12.5, anchor: "middle" })); stage.append(b); }
      const b0 = best(p); const base = L(`Can do now ${pc(now)}${b0 ? ` with ${b0}` : ""}; information gap ${pc(told - now)}; skill gap ${pc(1 - told)}.`, `现在就能做成 ${pc(now)}${b0 ? `（用 ${b0}）` : ""}；信息缺口 ${pc(told - now)}；能力缺口 ${pc(1 - told)}。`);
      out.textContent = probe ? base + L(` This probe is wrong ${pc(eps)} of the time and is worth ${pc(got)}${got < 1e-9 && told - now > 1e-9 ? ": both answers lead to the same next move." : "."}`, `这个探测有 ${pc(eps)} 的时候会答错，它值 ${pc(got)}${got < 1e-9 && told - now > 1e-9 ? "：两种回答之后的下一步都一样。" : "。"}`) : base;
    }
    const tg = {}; for (const k of ["A", "B", "G"]) tg[k] = toggle(NAME()[k], on[k], (v) => { on[k] = v; draw(); });
    ctrls.append(label(L("library", "技能库")), tg.A, tg.B, tg.G);
    ctrls.append(slider(L("belief: tilted", "信念：是歪的"), { min: 0, max: 1, step: 0.05, value: p }, (v) => { p = v; draw(); }));
    if (cfg.generalist !== false) ctrls.append(slider(L("strength of G", "G 的成功率"), { min: 0, max: 0.9, step: 0.05, value: g }, (v) => { g = v; draw(); }));
    if (cfg.probe != null) ctrls.append(slider(L("probe error", "探测的错误率"), { min: 0, max: 0.5, step: 0.01, value: eps }, (v) => { eps = v; draw(); }));
    const c = C(); foot.prepend(legend([[L("best skill at each belief", "每个信念下最好的技能"), c.p[2], "solid", 4], [L("if someone told you the world", "如果有人告诉你真相"), c.p[1], "dashed"], ...(cfg.probe != null ? [[L("after the probe", "探测之后"), c.p[3]]] : [])])); draw();
  }

  // ----------------------------------------------------------------- drawer
  function drawer({ stage, ctrls, foot }, cfg) {
    const S = cfg.s ?? 0.6; let n = cfg.n ?? 3, world, log, open, busy = null, t = 0, tally = { P: [0, 0], T: [0, 0] }, auto = []; const out = capOf(foot, "");
    const belief1 = () => { let a = 0.5, b = 0.5; for (const e of log) { if (e.a === "P") { if (e.y) a = 0; else b = 0; } else if (!e.ok) { if (e.a === "A") a *= 1 - S; else b *= 1 - S; } } return b / (a + b); };
    const reset = () => { world = Math.random() < 0.5 ? 0 : 1; log = []; open = 0; busy = null; t = 0; };
    const over = () => log.length >= n || log.some((e) => e.ok);
    const an = animator(stage, (dt) => {
      if (!busy) { const a = auto.shift(); if (a == null || over()) { auto = []; draw(); return false; } start(typeof a === "function" ? a() : a); }
      t += dt / (auto.fast ? 0.18 : 0.75); if (t >= 1) { log.push(busy); open = busy.ok ? 1 : 0; busy = null; t = 0; if (!auto.length || over()) { auto = []; draw(); return false; } } draw(); return true;
    });
    function start(a) { t = 0; busy = { a, ok: a !== "P" && (a === "A" ? world === 0 : world === 1) && Math.random() < S, y: world }; }
    const act = (a) => { if (an.on || over()) return; auto = [a]; an.start(); draw(); };
    const plan = (k) => (k === "P" ? ["P", ...Array(9).fill(() => (world ? "B" : "A"))] : Array.from({ length: 10 }, (_, i) => (i % 2 ? "B" : "A")));
    function many(k) { if (an.on) return; for (let r = 0; r < 200; r++) { const w = Math.random() < 0.5 ? 0 : 1; let ok = false; plan(k).slice(0, n).forEach((a) => { if (typeof a === "function") a = w ? "B" : "A"; if (!ok && a !== "P" && (a === "A" ? w === 0 : w === 1) && Math.random() < S) ok = true; }); tally[k][0] += ok; tally[k][1]++; } draw(); }
    const exact = (k) => { if (k === "P") return 1 - (1 - S) ** (n - 1); const a = Math.ceil(n / 2), b = Math.floor(n / 2); return 1 - ((1 - S) ** a + (1 - S) ** b) / 2; };
    function draw() {
      const c = C(), W = widthOf(stage, 660), nar = W < 520, cw = nar ? W : 340, H = 232, v = canvas(cw, H); stage.innerHTML = ""; flex(stage);
      const e = busy, k = e ? Math.sin(Math.PI * Math.min(1, t)) : 0, pull = e && e.a !== "P" ? (e.ok ? Math.min(1, t * 1.15) * 62 : k * (5 + 3 * Math.sin(t * 40))) : open * 62, tilt = world ? 5 : 0, show = over() || log.some((q) => q.a === "P");
      v.append(rect(22, 34, 150, 176, c.surface, { stroke: c.fg2, "stroke-width": 2.5, rx: 6 })); for (const y of [42, 154]) v.append(rect(30, y, 134, 48, "none", { stroke: c.border, "stroke-width": 1.6, rx: 3 }), rect(150, y + 19, 8, 10, c.border));
      const dr = s("g", { transform: `translate(${pull.toFixed(1)} 0)` }); dr.append(rect(30, 98, 134, 48, c.p[0], { "fill-opacity": 0.16, stroke: c.p[0], "stroke-width": 2, rx: 3 }), rect(164, 115, 12, 14, c.p[0], { rx: 2 })); v.append(dr);
      if (show) { const y = 122; v.append(ln(40, y + (tilt ? 9 : 0), 150, y - (tilt ? 9 : 0), world ? c.p[4] : c.p[1], 4, { opacity: 0.8 }), txt(97, y + 30 - 47, world ? L("tilted rail", "导轨歪了") : L("sticky rail", "导轨发涩"), { size: 12, anchor: "middle", fill: world ? c.p[4] : c.p[1], weight: 800, halo: 1 })); } else v.append(txt(97, 128, "?", { size: 24, anchor: "middle", fill: c.fg2, weight: 800 }));
      const lift = e && e.a === "B" ? -9 * k : 0, touch = e && e.a === "P" ? 4 * Math.sin(t * 26) : 0, hx = 176 + pull + (e || open ? 0 : 26) + touch, hy = 122 + lift; // gripper
      v.append(poly([[hx + 78, hy - 36], [hx + 50, hy - 6], [hx + 26, hy]], c.fg2, 11), dot(hx + 50, hy - 6, 8, c.fg2), poly([[hx + 26, hy], [hx + 14, hy - 12], [hx - 1, hy - 9]], c.fg, 5), poly([[hx + 26, hy], [hx + 14, hy + 12], [hx - 1, hy + 9]], c.fg, 5));
      v.append(txt(22, 20, e ? { A: L("pulling hard…", "用力拉……"), B: L("lifting and pulling…", "边抬边拉……"), P: L("a light touch, reading the force…", "轻轻碰一下，读力……") }[e.a] : open ? L("Open!", "打开了！") : over() ? L("Out of tries.", "次数用完了。") : L(`Tries left: ${n - log.length}`, `还剩 ${n - log.length} 次`), { size: 14, weight: 800, fill: open ? c.p[2] : over() && !e ? c.p[3] : c.fg })); stage.append(v);
      const rw = nar ? W : W - cw - 18, r = canvas(rw, H), b = log.length ? belief1() : 0.5, bx = 8, bwid = rw - 16;
      r.append(txt(bx, 20, L("What the robot believes", "机器人现在的判断"), { size: 13 }), rect(bx, 30, bwid * (1 - b), 24, c.p[1], { opacity: 0.85 }), rect(bx + bwid * (1 - b), 30, bwid * b, 24, c.p[4], { opacity: 0.85 }));
      if (b < 0.8) r.append(txt(bx + 6, 47, L("sticky ", "涩 ") + pc(1 - b, 0), { size: 12.5, fill: c.surface, weight: 800 })); if (b > 0.2) r.append(txt(bx + bwid - 6, 47, L("tilted ", "歪 ") + pc(b, 0), { size: 12.5, fill: c.surface, weight: 800, anchor: "end" }));
      r.append(txt(bx, 84, L("Tries", "已经试过"), { size: 13 })); for (let i = 0; i < n; i++) { const q = log[i], x = bx + 18 + i * 42, cl = !q ? c.border : q.a === "P" ? c.p[3] : q.ok ? c.p[2] : c.fg2; r.append(dot(x, 110, 16, q ? cl : "none", { stroke: cl, "stroke-width": 2 })); if (q) r.append(txt(x, 115, q.a, { size: 14, anchor: "middle", fill: c.surface, weight: 800 }), txt(x, 141, q.a === "P" ? (q.y ? L("tilted", "歪") : L("sticky", "涩")) : q.ok ? "✓" : "✗", { size: 12, anchor: "middle", fill: cl, weight: 800 })); }
      r.append(txt(bx, 172, L(`Success within ${n} tries`, `${n} 次之内打开的概率`), { size: 13 }));
      [["T", L("take turns", "轮流试")], ["P", L("touch first", "先碰一下")]].forEach(([q, name], i) => { const y = 182 + i * 25, w = (bwid - 150) * exact(q); r.append(txt(bx, y + 14, name, { size: 12.5, weight: 500 }), rect(bx + 74, y + 2, w, 16, q === "P" ? c.p[3] : c.p[0], { opacity: 0.85 }), txt(bx + 80 + w, y + 15, pc(exact(q)) + (tally[q][1] ? L(` (runs: ${pc(tally[q][0] / tally[q][1], 0)})`, `（实跑 ${pc(tally[q][0] / tally[q][1], 0)}）`) : ""), { size: 12.5, weight: 800 })); }); stage.append(r);
      out.textContent = L(`Each matching pull works ${pc(S, 0)} of the time, the other pull never does. The light touch always reads the rail correctly but never opens the drawer. Within ${n} tries: taking turns ${pc(exact("T"))}, touching first ${pc(exact("P"))}.`, `拉法对了，每次有 ${pc(S, 0)} 打开；拉法错了，永远打不开。轻碰总能读对导轨，但它自己打不开抽屉。${n} 次之内：轮流试 ${pc(exact("T"))}，先碰一下 ${pc(exact("P"))}。`);
    }
    const run = (k) => { an.stop(); reset(); auto = plan(k); an.start(); };
    ctrls.append(btn(L("A: pull hard", "A：用力拉"), () => act("A")), btn(L("B: lift and pull", "B：边抬边拉"), () => act("B")), btn(L("P: light touch", "P：轻碰"), () => act("P")), btn(L("new drawer", "换一个抽屉"), () => { an.stop(); auto = []; reset(); draw(); }), btn("▶ " + L("take turns", "轮流试"), () => run("T"), "primary"), btn("▶ " + L("touch first", "先碰一下"), () => run("P"), "primary"), btn(L("200 runs of each", "各跑 200 次"), () => { many("T"); many("P"); }), slider(L("tries n", "尝试次数 n"), { min: 1, max: 6, step: 1, value: n }, (v) => { an.stop(); auto = []; n = v; tally = { P: [0, 0], T: [0, 0] }; reset(); draw(); }));
    reset(); draw();
  }

  // ----------------------------------------------------------------- budget
  // K equally likely worlds, one specialist each (success s), one probe naming the right world with probability 1 - eps.
  // A plain failure carries no other sign, so all probes can be moved to the front: state = (probe answers so far, tries left).
  function solve(K, S, eps, N) {
    const f = 1 - S, memo = new Map(), e1 = eps / (K - 1), hi = 1 - eps;
    const fill = (w, m) => { const c = w.slice(); let v = 0; for (let i = 0; i < m; i++) { let b = 0; for (let j = 1; j < K; j++) if (c[j] > c[b]) b = j; v += c[b] * S; c[b] *= f; } return v; };
    const go = (cnt, m) => { if (!m) return 0; const key = cnt.join() + "|" + m; if (memo.has(key)) return memo.get(key); const tot = cnt.reduce((x, y) => x + y, 0), w = cnt.map((a) => (hi ** a * e1 ** (tot - a)) / K); let v = fill(w, m); if (m > 1) { let u = 0; for (let y = 0; y < K; y++) { const d = cnt.slice(); d[y]++; d.sort((a, b) => b - a); u += go(d, m - 1); } v = Math.max(v, u); } memo.set(key, v); return v; };
    return Array.from({ length: N }, (_, i) => [fill(Array(K).fill(1 / K), i + 1), go(Array(K).fill(0), i + 1)]);
  }
  function budget({ stage, ctrls, foot }, cfg) {
    let K = cfg.k ?? 2, S = cfg.s ?? 0.6, eps = cfg.eps ?? 0; const N = 10, out = capOf(foot, "");
    function draw() {
      const c = C(), W = widthOf(stage, 640), H = 320, x0 = 48, x1 = W - 18, y0 = 46, y1 = 262, tight = (x1 - x0) / 9 < 40, R = solve(K, S, eps, N), X = (n) => x0 + ((n - 1) / (N - 1)) * (x1 - x0), Y = (v) => y1 - v * (y1 - y0), v = canvas(W, H); stage.innerHTML = "";
      for (const t of [0, 0.25, 0.5, 0.75, 1]) v.append(ln(x0, Y(t), x1, Y(t), c.border, 1), txt(x0 - 7, Y(t) + 4, pc(t, 0), { size: 11.5, anchor: "end", weight: 500, fill: c.fg2 }));
      v.append(txt(8, 14, L("chance of at least one success", "至少成功一次的概率"), { size: 12.5 }), txt((x0 + x1) / 2, y1 + 40, L("number of tries n", "尝试次数 n"), { size: 12.5, anchor: "middle" }));
      v.append(s("path", { d: "M" + R.map((r, i) => `${X(i + 1)},${Y(r[1])}`).join("L") + "L" + R.map((r, i) => `${X(i + 1)},${Y(r[0])}`).reverse().join("L") + "Z", fill: c.p[1], opacity: 0.28 }));
      v.append(poly(R.map((r, i) => [X(i + 1), Y(r[1])]), c.p[3], 3), poly(R.map((r, i) => [X(i + 1), Y(r[0])]), c.p[0], 3));
      R.forEach((r, i) => { const g = r[1] - r[0]; v.append(dot(X(i + 1), Y(r[1]), 4.5, c.p[3]), dot(X(i + 1), Y(r[0]), 4.5, c.p[0]), txt(X(i + 1), y1 + 18, i + 1, { size: 12, anchor: "middle", weight: 500, fill: c.fg2 })); if (g > 5e-4 && !(tight && i % 2)) v.append(txt(X(i + 1), Y(r[1]) - 10, "+" + nf(100 * g), { size: 12, anchor: i === N - 1 ? "end" : "middle", fill: c.p[3], weight: 800, halo: 1 })); });
      stage.append(v); const first = R.findIndex((r) => r[1] - r[0] > 5e-4), all = R.map((r, i) => (r[1] - r[0] > 5e-4 ? i + 1 : 0)).filter(Boolean);
      out.textContent = first < 0 ? L("With these numbers the probe never helps within 10 tries.", "在这组数字下，10 次以内探测从来没有帮助。") : L(`The probe helps at n = ${all.join(", ")}. At n = 3: ${pc(R[2][0])} without it, ${pc(R[2][1])} with it.`, `探测在 n = ${all.join("、")} 时有帮助。n = 3 时：不探测 ${pc(R[2][0])}，允许探测 ${pc(R[2][1])}。`);
    }
    ctrls.append(slider(L("possible worlds K", "可能的世界数 K"), { min: 2, max: 6, step: 1, value: K }, (v) => { K = v; draw(); }), slider(L("success of the right skill s", "选对技能的成功率 s"), { min: 0.1, max: 0.95, step: 0.05, value: S }, (v) => { S = v; draw(); }), slider(L("probe error ε", "探测错误率 ε"), { min: 0, max: 0.4, step: 0.01, value: eps }, (v) => { eps = v; draw(); }));
    const c = C(); foot.prepend(legend([[L("best plan without a probe", "不许探测时的最好计划"), c.p[0]], [L("best plan with a probe allowed", "允许探测时的最好计划"), c.p[3]], [L("gain (percentage points)", "提升（百分点）"), c.p[1], "box"]])); draw();
  }

  // ----------------------------------------------------------------- grid
  function grid({ stage, ctrls, foot }, cfg) {
    let q = cfg.ask || "colour"; const S = 0.6, out = capOf(foot, ""), truth = [1, 2];
    const COL = () => [L("white", "白"), L("oak", "橡木"), L("black", "黑"), L("blue", "蓝")];
    function draw() {
      const c = C(), W = widthOf(stage, 600), H = 236, v = canvas(W, H), x0 = 96, cw = (W - x0 - 10) / 4, ch = 66, y0 = 40; stage.innerHTML = "";
      COL().forEach((n, j) => v.append(txt(x0 + (j + 0.5) * cw, 28, n, { size: 13, anchor: "middle" })));
      [L("sticky", "涩"), L("tilted", "歪")].forEach((n, i) => { v.append(txt(x0 - 10, y0 + (i + 0.5) * ch - 4, n, { size: 13.5, anchor: "end" }), txt(x0 - 10, y0 + (i + 0.5) * ch + 14, L("needs ", "要用 ") + "AB"[i], { size: 12, anchor: "end", weight: 500, fill: i ? c.p[4] : c.p[0] }));
        for (let j = 0; j < 4; j++) { const keep = q === "none" || (q === "colour" ? j === truth[1] : i === truth[0]); v.append(rect(x0 + j * cw + 3, y0 + i * ch + 3, cw - 6, ch - 6, i ? c.p[4] : c.p[0], { opacity: keep ? 0.8 : 0.08, rx: 7, stroke: i ? c.p[4] : c.p[0], "stroke-opacity": keep ? 1 : 0.4 })); if (keep) v.append(txt(x0 + (j + 0.5) * cw, y0 + (i + 0.5) * ch + 5, "AB"[i], { size: 17, anchor: "middle", fill: c.surface, weight: 800 })); } });
      const left = q === "none" ? 8 : q === "colour" ? 2 : 4, bits = 3 - Math.log2(left), next = q === "touch" ? S : S / 2;
      v.append(txt(x0, 196, L(`worlds left: ${left} of 8`, `还剩 ${left} 个世界（共 8 个）`), { size: 13 }), txt(x0, 220, L(`information: ${bits} bit`, `信息量：${bits} 比特`), { size: 13, fill: c.p[1] }), txt(W - 10, 220, L(`next try works: ${pc(next)}`, `下一次成功率：${pc(next)}`), { size: 14.5, anchor: "end", fill: c.p[2], weight: 800 })); stage.append(v);
      out.textContent = q === "none" ? L("Eight equally likely worlds. The drawer's colour never matters for how to pull.", "八个世界可能性相同。抽屉的颜色和怎么拉完全无关。") : q === "colour" ? L("Asking for the colour gives 2 bits, yet A and B are still equally good: the next try stays at 30%.", "问颜色得到 2 比特，可是 A 和 B 仍然一样好：下一次还是 30%。") : L("The light touch gives only 1 bit, but it decides between A and B: the next try rises to 60%.", "轻碰只得到 1 比特，但它决定了用 A 还是 B：下一次升到 60%。");
    }
    ctrls.append(label(L("ask", "问什么")), seg([["none", L("nothing yet", "还没问")], ["colour", L("which colour? (2 bits)", "什么颜色？（2 比特）")], ["touch", L("sticky or tilted? (1 bit)", "涩还是歪？（1 比特）")]], q, (v) => { q = v; draw(); })); draw();
  }

  // ----------------------------------------------------------------- stack
  function stack({ stage, foot }, cfg) {
    stage.style.display = "block";
    const draw = () => {
      const c = C(), W = widthOf(stage), P = PART(), dg = cfg.rows.some((r) => r.v.some((q) => Math.abs(q * 100 - Math.round(q * 100)) > 1e-6)) ? 1 : 0, nar = W < 560, nameW = nar ? 0 : 196, rowH = nar ? 62 : 46, v = canvas(W, cfg.rows.length * rowH + 10), k = W - nameW - 12; stage.innerHTML = "";
      cfg.rows.forEach((r, i) => { const y = i * rowH + (nar ? 24 : 8); v.append(nar ? txt(4, y - 6, r.name, { size: 13 }) : txt(nameW - 10, y + 20, r.name, { size: 13, anchor: "end" })); let x = nameW + 4; r.v.forEach((q, j) => { v.append(rect(x, y, q * k, 30, P[j][1])); if (q > 0.07) v.append(txt(x + (q * k) / 2, y + 20, nf(100 * q, dg) + "%", { size: 13.5, anchor: "middle", weight: 800, fill: j === 2 ? c.fg : c.surface })); x += q * k; }); });
      stage.append(v);
    };
    foot.append(legend(PART().map(([n, col]) => [n, col, "box"]))); if (cfg.caption) capOf(foot, cfg.caption); draw();
  }

  // ----------------------------------------------------------------- cross
  function cross({ stage, ctrls, foot }, cfg) {
    const v4 = cfg.values, r = cfg.rows, k = cfg.cols; let way = cfg.way || "skill"; const out = capOf(foot, "");
    function draw() {
      const c = C(), W = widthOf(stage, 560), H = 270, v = canvas(W, H), x0 = Math.min(150, W * 0.27), cw = (W - x0 - 92) / 2, ch = 76, y0 = 44; stage.innerHTML = "";
      k.forEach((n, j) => { const w = n.split("|"); w.forEach((q, z) => v.append(txt(x0 + (j + 0.5) * cw, 34 - (w.length - 1 - z) * 17, q, { size: 13, anchor: "middle" }))); });
      r.forEach((n, i) => { const w = n.split("|"); w.forEach((q, z) => v.append(txt(x0 - 10, y0 + (i + 0.5) * ch + 5 + (z - (w.length - 1) / 2) * 17, q, { size: 13, anchor: "end" }))); });
      const lo = Math.min(...v4.flat()), hi = Math.max(...v4.flat());
      v4.forEach((row, i) => row.forEach((q, j) => { v.append(rect(x0 + j * cw + 4, y0 + i * ch + 4, cw - 8, ch - 8, c.p[2], { opacity: 0.18 + (0.62 * (q - lo)) / (hi - lo), rx: 8 }), txt(x0 + (j + 0.5) * cw, y0 + (i + 0.5) * ch + 7, nf(q, 2) + "%", { size: 19, anchor: "middle", weight: 800 })); }));
      const d = way === "skill" ? v4.map((q) => q[1] - q[0]) : [0, 1].map((j) => v4[1][j] - v4[0][j]), inter = d[1] - d[0];
      if (way === "skill") d.forEach((q, i) => v.append(txt(x0 + 2 * cw + 10, y0 + (i + 0.5) * ch + 7, "+" + nf(q, 2), { size: 18, fill: c.p[1], weight: 800 }))); else d.forEach((q, j) => v.append(txt(x0 + (j + 0.5) * cw, y0 + 2 * ch + 24, "+" + nf(q, 2), { size: 18, fill: c.p[1], weight: 800, anchor: "middle" })));
      v.append(txt(W / 2, H - 8, `${nf(d[1], 2)} − ${nf(d[0], 2)} = ${nf(inter, 2)}`, { size: 17, anchor: "middle", fill: c.p[3], weight: 800 })); stage.append(v);
      out.textContent = way === "skill" ? L(`Read across: the new skill adds ${nf(d[0], 2)} points without the extra sign and ${nf(d[1], 2)} with it. The difference is ${nf(inter, 2)}.`, `横着读：没有额外信号时，新技能带来 ${nf(d[0], 2)} 个百分点；有信号时带来 ${nf(d[1], 2)}。差是 ${nf(inter, 2)}。`) : L(`Read down: the extra sign adds ${nf(d[0], 2)} points with the old library and ${nf(d[1], 2)} with the new skill. The difference is again ${nf(inter, 2)}.`, `竖着读：旧技能库里，额外信号带来 ${nf(d[0], 2)} 个百分点；有新技能时带来 ${nf(d[1], 2)}。差还是 ${nf(inter, 2)}。`);
    }
    ctrls.append(seg([["skill", L("value of the new skill →", "新技能的价值 →")], ["info", L("value of the information ↓", "信息的价值 ↓")]], way, (q) => { way = q; draw(); })); if (cfg.caption) capOf(foot, cfg.caption); draw();
  }

  // -------------------------------------------------------------------- map
  // c = what picks the next trial: "decision" (does the answer change what we do?), "info" (entropy, prediction, identification), "other"
  function map({ stage, ctrls, foot }, cfg) {
    const items = cfg.items, lanes = cfg.lanes; let filter = "all", sel = Math.max(0, items.findIndex((i) => i.open));
    stage.style.display = "block"; const board = h("div", {}), card = h("div", {}); stage.append(board, card);
    const KIND = () => { const c = C(); return { decision: [L("whether the answer changes the decision", "答案会不会改变决策"), c.p[2]], info: [L("entropy, prediction or identification", "熵、预测或辨识精度"), c.p[0]], other: [L("something else", "别的标准"), c.muted] }; };
    const keep = (i) => filter === "all" || i.c === filter || (filter === "robot" && i.b === 1);
    function draw() {
      const c = C(), K = KIND(); board.innerHTML = "";
      lanes.forEach((name, k) => {
        const row = h("div", {}); row.style.cssText = `display:flex;flex-wrap:wrap;gap:2px 12px;align-items:baseline;padding:7px 0;border-top:1px solid ${c.border}`;
        const nm = h("div", {}, name); nm.style.cssText = `flex:0 0 160px;font-size:13.5px;font-weight:700;color:${c.fg}`; const chips = h("div", {}); chips.style.cssText = "flex:1 1 260px";
        items.forEach((i, j) => { if (i.l !== k) return; const col = K[i.c][1], on = j === sel, b = h("button", { type: "button", onclick: () => { sel = j; draw(); } }, `${i.n} ’${String(i.y).slice(2)}`); b.style.cssText = `display:inline-block;margin:3px 6px 3px 0;padding:4px 9px;border-radius:7px;font-size:13px;font-weight:700;cursor:pointer;line-height:1.25;border:2px solid ${col};color:${on ? c.surface : col};background:${on ? col : "transparent"};opacity:${keep(i) ? 1 : 0.18}`; chips.append(b); });
        row.append(nm, chips); board.append(row);
      });
      const i = items[sel]; card.innerHTML = ""; card.style.cssText = `border:1px solid ${c.border};border-radius:9px;padding:10px 14px;margin-top:8px;font-size:14px;line-height:1.55;color:${c.fg}`;
      const t = h("div", {}, `${i.t} (${i.v})`); t.style.cssText = "font-weight:800;font-size:15px;margin-bottom:4px"; card.append(t);
      for (const [k, v] of [[L("Idea", "做法"), i.g], [L("What picks the next trial", "凭什么选下一次尝试"), i.r], [L("What it leaves open for us", "给我们留下的空间"), i.w]]) { if (!v) continue; const d = h("div", {}), b = h("b", {}, k + L(": ", "：")); b.style.color = c.fg2; d.append(b, h("span", {}, v)); card.append(d); }
    }
    ctrls.append(seg([["all", L("all", "全部")], ["decision", L("chosen by its effect on the decision", "按“会不会改变决策”选")], ["info", L("chosen by information", "按信息量选")], ["robot", L("real-robot experiment", "有真机实验")]], filter, (v) => { filter = v; draw(); }));
    foot.append(legend(Object.values(KIND()).map(([n, col]) => [n, col, "box"]))); capOf(foot, cfg.caption || L("Colour = what picks the next trial. Tap a paper to read its card. The number is the year.", "颜色 = 凭什么选下一次尝试。点一篇论文看卡片。数字是年份。")); draw();
  }

  const MODES = { belief, drawer, budget, grid, stack, cross, map };
  Viz.register("probe", (root, cfg) => MODES[cfg.mode](shell(root, cfg), cfg));
})();
