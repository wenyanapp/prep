"use strict";
// Teaching widget for the course `skills` (behaviour discovery): one type, `skills`, with eight modes.
//   map     interactive literature map (data in the config)
//   mi      skill clouds: mutual information saturates, distance does not
//   ruler   five behaviours scored by a METRA-style reward under three rulers (tools/skills/rulers.py)
//   circle  Periodic Skill Discovery: the regular 2L-gon in the latent plane
//   knobs   the set of reachable average features, a skill direction, and the ruler / fence / signpost knobs
//   names   same data, different partitions: what a few labels rule out
//   fb      zero-shot reward inference with d features on a corridor
//   events  two foot orders with the same end pose: what a judge can tell (tools/skills/stepper.py)
// Fields: CONTENT_SPEC.md "skills".
(() => {
  if (!window.Viz) return;
  const { h, s, cssv, pal, clamp, animator, shell, slider, btn, seg, playButton, legend, arrowPath } = Viz.util;
  const zh = () => (document.documentElement.lang || "").startsWith("zh");
  const L = (en, cn) => (zh() ? cn : en);
  const nf = (v, d = 2) => { const r = (+v).toFixed(d); return (/^-0\.?0*$/.test(r) ? r.slice(1) : r).replace(/^-/, "−"); };
  const C = () => ({ fg: cssv("--fg"), fg2: cssv("--fg-2"), muted: cssv("--muted"), border: cssv("--border-2"), surface: cssv("--surface"), p: ((q) => [q[0], q[2], q[1], q[3], q[4], q[5]])(pal()) }); // blue, orange, green, red, violet, teal
  const txt = (x, y, str, o = {}) => s("text", { x, y, "font-size": o.size || 13, fill: o.fill || cssv("--fg"), "font-weight": o.weight ?? 600, "text-anchor": o.anchor || "start", ...(o.attrs || {}) }, str);
  const ln = (x1, y1, x2, y2, stroke, w = 1.5, extra = {}) => s("line", { x1, y1, x2, y2, stroke, "stroke-width": w, "stroke-linecap": "round", ...extra });
  const dot = (cx, cy, r, fill, extra = {}) => s("circle", { cx, cy, r, fill, ...extra });
  const poly = (pts, stroke, w = 2.4, extra = {}) => s("path", { d: "M" + pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L"), fill: "none", stroke, "stroke-width": w, "stroke-linejoin": "round", "stroke-linecap": "round", ...extra });
  const arrow = (x1, y1, x2, y2, color, w = 2.6) => s("path", { d: arrowPath(x1, y1, x2, y2, 9), stroke: color, "stroke-width": w, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" });
  const canvas = (W, H) => { const v = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H }); v.style.maxWidth = "100%"; v.style.height = "auto"; return v; };
  const widthOf = (stage, max = 720) => clamp(Math.round(stage.clientWidth || 700), 320, max);
  const capOf = (foot, str) => { const c = h("div", { class: "viz-caption" }, str); foot.append(c); return c; };
  const pick = (v, list, def) => (list.includes(v) ? v : def);
  const label = (str) => { const e = h("span", { class: "viz-lbl" }, str); e.style.fontWeight = "700"; return e; };
  const flex = (stage, gap = "12px 18px") => { stage.style.flexWrap = "wrap"; stage.style.gap = gap; stage.style.alignItems = "flex-start"; };

  // Stick figure. pose: walk (phase in turns, dir ±1), prone, supine, stand, legL, legR. (cx, gy) = point on the ground.
  function figure(cx, gy, k, pose, phase, color, w = 3.4, up = false) {
    const g = s("g", {}), seg2 = (pts) => g.append(poly(pts.map(([x, y]) => [cx + x * k, gy - y * k]), color, w));
    const head = (x, y) => g.append(dot(cx + x * k, gy - y * k, 0.13 * k, color));
    if (pose === "prone" || pose === "supine") {
      const f = pose === "prone" ? 1 : -1;                     // head points forward (right) when prone
      seg2([[-0.85 * f, 0.07], [-0.42 * f, 0.1], [0, 0.12], [0.55 * f, 0.13]]); head(0.76 * f, 0.15);
      seg2([[0.48 * f, 0.13], [0.62 * f, pose === "prone" ? 0.02 : 0.34], [0.86 * f, pose === "prone" ? 0.0 : 0.42]]);
      return g;
    }
    const dir = pose === "back" ? -1 : 1, moving = pose === "walk" || pose === "back";
    const a = moving ? Math.sin(2 * Math.PI * phase) * 0.42 : 0, hip = [0, 0.88 - (moving ? 0.03 * Math.abs(Math.sin(2 * Math.PI * phase)) : 0)];
    const leg = (ang, lift) => { const knee = [hip[0] + 0.44 * Math.sin(ang + lift * 0.55), hip[1] - 0.44 * Math.cos(ang + lift * 0.55)]; return [hip, knee, [knee[0] + 0.44 * Math.sin(ang - lift * 0.75), Math.max(0.0, knee[1] - 0.44 * Math.cos(ang - lift * 0.75))]]; };
    const swing = (sg) => (moving ? Math.max(0, Math.cos(2 * Math.PI * phase) * sg * dir) : 0);
    if (pose === "legL" || pose === "legR") {                  // seen from behind: one knee raised
      const sd = pose === "legL" ? -1 : 1;
      seg2([[0, 0.9], [-sd * 0.13, 0.45], [-sd * 0.13, 0]]); seg2([[0, 0.9], [sd * 0.3, 0.66], [sd * 0.2, 0.26]]);
    } else if (pose === "stand") { seg2([hip, [0.1, 0.45], [0.12, 0]]); seg2([hip, [-0.1, 0.45], [-0.12, 0]]); }
    else { seg2(leg(a, swing(1))); seg2(leg(-a, swing(-1))); }
    const lean = moving ? 0.05 * dir : 0, sh = [lean, 1.42];
    seg2([hip, sh]); head(lean * 1.3, 1.66);
    const arm = (b) => seg2([sh, [sh[0] + 0.27 * Math.sin(b), sh[1] - 0.27 * Math.cos(b)], [sh[0] + 0.5 * Math.sin(b * 1.2 + 0.18 * dir * (moving ? 1 : 0)), sh[1] - 0.5 * Math.cos(b * 1.2)]]);
    arm(moving ? -a : 0.22); if (up) seg2([sh, [sh[0] + 0.24, sh[1] + 0.26], [sh[0] + 0.28, sh[1] + 0.56]]); else arm(moving ? a : -0.22);
    return g;
  }

  // -------------------------------------------------------------------- map
  const EV = () => [["real", L("real humanoid", "人形真机"), 1], ["sim", L("humanoid in simulation", "仿真人形"), 1], ["none", L("no humanoid test", "没有人形实验"), 0]];
  function map({ stage, ctrls, foot }, cfg) {
    const items = cfg.items, lanes = cfg.lanes; let filter = "all", sel = items.findIndex((i) => i.open); if (sel < 0) sel = 0;
    stage.style.display = "block";
    const board = h("div", {}), card = h("div", {}); stage.append(board, card);
    const keep = (i) => filter === "all" || (filter === "hum" && i.e !== "none") || (filter === "real" && i.e === "real") || (filter === "free" && i.d === 0);
    const look = (i, on) => { const c = C(), col = i.e === "real" ? c.p[2] : i.e === "sim" ? c.p[0] : c.muted; return `display:inline-block;margin:3px 6px 3px 0;padding:4px 9px;border-radius:7px;font-size:13px;font-weight:700;cursor:pointer;line-height:1.25;border:2px ${i.e === "none" ? "dashed" : "solid"} ${col};color:${on ? c.surface : col};background:${on ? col : "transparent"};opacity:${keep(i) ? 1 : 0.18}`; };
    function draw() {
      const c = C(); board.innerHTML = "";
      lanes.forEach((ln0, k) => {
        const row = h("div", {}); row.style.cssText = `display:flex;flex-wrap:wrap;gap:2px 12px;align-items:baseline;padding:7px 0;border-top:1px solid ${c.border}`;
        const nm = h("div", {}, ln0); nm.style.cssText = `flex:0 0 150px;font-size:13.5px;font-weight:700;color:${c.fg}`;
        const chips = h("div", {}); chips.style.cssText = "flex:1 1 260px";
        items.forEach((i, j) => { if (i.l !== k) return; const b = h("button", { type: "button", onclick: () => { sel = j; draw(); } }, `${i.n} ’${String(i.y).slice(2)}`); b.style.cssText = look(i, j === sel); chips.append(b); });
        row.append(nm, chips); board.append(row);
      });
      const i = items[sel]; card.innerHTML = "";
      card.style.cssText = `border:1px solid ${c.border};border-radius:9px;padding:10px 14px;margin-top:8px;font-size:14px;line-height:1.55;color:${c.fg}`;
      const t = h("div", {}, `${i.t || i.n} (${i.v || i.y})`); t.style.cssText = "font-weight:800;font-size:15px;margin-bottom:4px"; card.append(t);
      for (const [k, v] of [[L("What people supply", "人给了什么"), i.g], [L("Ruler (what counts as different)", "尺子（什么算不同）"), i.r], [L("Body and evidence", "身体与证据"), i.b], [L("Watch out", "要注意"), i.w]]) {
        if (!v) continue; const d = h("div", {}), b = h("b", {}, k + L(": ", "：")); b.style.color = c.fg2; d.append(b, h("span", { class: "viz-caption", style: "display:inline;margin:0;font-size:14px;color:inherit" }, v)); card.append(d);
      }
    }
    ctrls.append(seg([["all", L("all", "全部")], ["hum", L("tested on a humanoid", "有人形实验")], ["real", L("real humanoid", "人形真机")], ["free", L("no human data or labels", "不用人的数据和标签")]], filter, (v) => { filter = v; draw(); }));
    const c = C(); foot.append(legend(EV().map(([k, n]) => [n, k === "real" ? c.p[2] : k === "sim" ? c.p[0] : c.muted, "box"])));
    capOf(foot, cfg.caption || L("Tap a paper to read its card; use the buttons to filter. The number is the year.", "点一篇论文看它的卡片，用按钮筛选。数字是年份。")); draw();
  }

  // --------------------------------------------------------------------- mi
  // K isotropic Gaussian clouds (sigma = 1) on a circle, neighbours a distance sep apart.
  const centres = (K, sep) => { const R = K === 1 ? 0 : sep / (2 * Math.sin(Math.PI / K)); return Array.from({ length: K }, (_, i) => { const a = Math.PI / 2 + (2 * Math.PI * i) / K; return [R * Math.cos(a), R * Math.sin(a)]; }); };
  function miOf(K, sep) { // exact up to grid error: log K minus the mean posterior entropy, by symmetry from cloud 0
    const m = centres(K, sep), st = 0.25; let I = 0, Z = 0;
    for (let x = -5; x <= 5; x += st) for (let y = -5; y <= 5; y += st) {
      const w = Math.exp(-(x * x + y * y) / 2); Z += w;
      const px = m[0][0] + x, py = m[0][1] + y; let q = 0;
      for (const c of m) q += Math.exp((x * x + y * y - (px - c[0]) ** 2 - (py - c[1]) ** 2) / 2);
      I += w * (Math.log(K) - Math.log(q));
    }
    return I / Z;
  }
  const meanDist = (K, sep) => { const m = centres(K, sep); let a = 0, n = 0; for (let i = 0; i < K; i++) for (let j = i + 1; j < K; j++) { a += Math.hypot(m[i][0] - m[j][0], m[i][1] - m[j][1]); n++; } return a / n; };
  function mi({ stage, ctrls, foot }, cfg) {
    let K = clamp(Math.round(cfg.k || 4), 2, 6), sep = clamp(cfg.sep ?? 5, 0, 20); const MAX = 20; flex(stage);
    let curve = null; const recalc = () => { curve = Array.from({ length: 41 }, (_, i) => [i * MAX / 40, miOf(K, i * MAX / 40), meanDist(K, i * MAX / 40)]); };
    const noise = Array.from({ length: 6 * 26 }, (_, i) => { const u = ((i * 0.754877666) % 1) * 0.96 + 0.02, v = (i * 0.569840291) % 1, r = Math.sqrt(-2 * Math.log(u)); return [r * Math.cos(2 * Math.PI * v), r * Math.sin(2 * Math.PI * v)]; });
    const out = capOf(foot, "");
    function draw() {
      const c = C(), total = widthOf(stage), nar = total < 560, w1 = nar ? total : 300, w2 = nar ? total : total - 320; stage.innerHTML = "";
      const a = canvas(w1, 300), u = 136 / (MAX / (2 * Math.sin(Math.PI / K)) + 2.6); // one sigma in px; the widest gap still fits
      const cx = w1 / 2, cy = 158; a.append(txt(8, 16, L("States each skill visits", "每个技能到过的状态"), { size: 13 }));
      centres(K, Math.min(sep, MAX)).forEach((m, k) => { for (let i = 0; i < 26; i++) { const n = noise[k * 26 + i]; a.append(dot(cx + (m[0] + n[0]) * u, cy - (m[1] + n[1]) * u, 2.4, c.p[k], { opacity: 0.75 })); } });
      a.append(txt(8, 292, L("one colour = one skill, drawn to scale", "一种颜色 = 一个技能，按比例画"), { size: 12, weight: 500, fill: c.fg2 }));
      const b = canvas(w2, 300), now = [miOf(K, sep), meanDist(K, sep)], pl = 46, pr = 14;
      const chart = (y0, H, idx, top, name, col, cap) => {
        const X = (v) => pl + (v / MAX) * (w2 - pl - pr), Y = (v) => y0 + H - (v / top) * H;
        b.append(txt(pl, y0 - 10, name, { size: 13 }), ln(pl, y0 + H, w2 - pr, y0 + H, c.border), ln(pl, y0, pl, y0 + H, c.border));
        if (cap != null) b.append(ln(pl, Y(cap), w2 - pr, Y(cap), c.muted, 1.4, { "stroke-dasharray": "5 5" }), txt(w2 - pr, Y(cap) - 5, `log ${K} = ${nf(Math.log(K))}`, { anchor: "end", size: 12, fill: c.fg2 }));
        b.append(poly(curve.map((r) => [X(r[0]), Y(r[idx])]), col, 3), dot(X(sep), Y(now[idx - 1]), 6, col, { stroke: c.surface, "stroke-width": 2 }));
        const right = X(sep) > w2 - 90; b.append(txt(X(sep) + (right ? -10 : 10), clamp(Y(now[idx - 1]) + 20, y0 + 12, y0 + H - 5), nf(now[idx - 1]), { size: 14, fill: col, weight: 800, anchor: right ? "end" : "start" }));
        for (const t of [0, 10, 20]) b.append(txt(X(t), y0 + H + 15, t, { size: 11.5, anchor: "middle", weight: 500, fill: c.fg2 }));
        b.append(txt(pl - 6, y0 + H + 4, "0", { size: 11.5, anchor: "end", weight: 500, fill: c.fg2 }));
      };
      chart(34, 86, 1, Math.log(K) * 1.28, L("Mutual information (nats)", "互信息（nat）"), c.p[0], Math.log(K));
      chart(170, 86, 2, meanDist(K, MAX) * 1.05, L("Mean distance between skills (σ)", "技能之间的平均距离（σ）"), c.p[1]);
      b.append(txt(pl + (w2 - pl - pr) / 2, 292, L("gap between neighbouring skills (σ)", "相邻技能的间隔（σ）"), { size: 12, anchor: "middle", weight: 500, fill: c.fg2 }));
      stage.append(a, b);
      const pct = Math.round((100 * now[0]) / Math.log(K));
      out.textContent = L(`Gap ${nf(sep, 1)}σ: mutual information is at ${pct}% of its ceiling, mean distance ${nf(now[1], 1)}σ.`, `间隔 ${nf(sep, 1)}σ：互信息已到上限的 ${pct}%，平均距离 ${nf(now[1], 1)}σ。`);
    }
    ctrls.append(slider(L("gap (σ)", "间隔（σ）"), { min: 0, max: MAX, step: 0.5, value: sep }, (v) => { sep = v; draw(); }), slider(L("skills K", "技能数 K"), { min: 2, max: 6, step: 1, value: K }, (v) => { K = v; recalc(); draw(); }));
    recalc(); draw();
  }

  // ------------------------------------------------------------------ ruler
  // phi along five behaviours; the posture ruler is the optimum found by tools/skills/rulers.py (P = 2, KF = 1, ...).
  const G = 0.99, TT = 60;
  const RUL = {
    posture: { prone: (t) => Math.min(t, 2), supine: (t) => -Math.min(t, 2), walk: (t) => t % 2, back: (t) => -(t % 2), stand: () => 0 },
    velocity: { prone: () => 0, supine: () => 0, walk: (t) => (t ? 1 : 0), back: (t) => (t ? -1 : 0), stand: () => 0 },
    world: { prone: () => 0, supine: () => 0, walk: (t) => t, back: (t) => -t, stand: () => 0 },
  };
  const scoreOf = (f, z) => { let a = 0; for (let t = 0; t < TT; t++) a += z * G ** t * (f(t + 1) - f(t)); return a; };
  function ruler({ stage, ctrls, foot }, cfg) {
    let R = pick(cfg.ruler, Object.keys(RUL), "posture"), z = cfg.z === -1 ? -1 : 1, t = 6; stage.style.display = "block";
    const B = () => [["prone", L("fall forward, lie", "前扑，趴着")], ["supine", L("fall back, lie", "后仰，躺着")], ["walk", L("walk forward", "向前走")], ["back", L("walk backward", "向后走")], ["stand", L("stand", "站着")]];
    const out = h("div", { class: "viz-caption" }); let last = -1;
    function draw() {
      const c = C(), hue = [c.p[0], c.p[1], c.p[5], c.p[3], c.p[4]], W = widthOf(stage), n = 5, cw = W / n, big = W >= 520, k = big ? 46 : 31, gy = 108; stage.innerHTML = "";
      const f = RUL[R], sc = B().map(([b]) => scoreOf(f[b], z)), best = sc.indexOf(Math.max(...sc)), mx = Math.max(...sc.map(Math.abs), 1e-9);
      const v = canvas(W, 372);
      B().forEach(([b, name], i) => {
        const x = cw * (i + 0.5), win = i === best, col = hue[i];
        if (win) v.append(s("rect", { x: cw * i + 3, y: 3, width: cw - 6, height: 184, rx: 10, fill: "none", stroke: c.p[2], "stroke-width": 3 }));
        v.append(ln(cw * i + 10, gy + 2, cw * (i + 1) - 10, gy + 2, c.border, 2), figure(x, gy, k, b, t / 2, col));
        const words = big ? [name] : zh() ? name.split("，") : name.split(/, | (?=\S+$)/); words.forEach((q, j) => v.append(txt(x, gy + 20 + j * 13, q, { anchor: "middle", size: big ? 13 : 10.5 })));
        const y0 = 158, bw = (sc[i] / mx) * (cw / 2 - 14); v.append(ln(x, y0 - 8, x, y0 + 8, c.border), s("rect", { x: Math.min(x, x + bw), y: y0 - 5, width: Math.max(1.5, Math.abs(bw)), height: 10, rx: 3, fill: col }));
        v.append(txt(x, 181, nf(sc[i]), { anchor: "middle", size: big ? 15 : 12.5, weight: 800, fill: win ? c.p[2] : c.fg }));
      });
      // phi(s_t)
      const N = 12, y0 = 222, H = 116, pl = 46, all = B().map(([b]) => Array.from({ length: N + 1 }, (_, q) => f[b](q))), lim = Math.max(1.3, ...all.flat().map(Math.abs)) * 1.12;
      const X = (q) => pl + (q / N) * (W - pl - 16), Y = (q) => y0 + H / 2 - (q / lim) * (H / 2);
      v.append(txt(8, y0 - 10, L("What the ruler reads, φ(s) over time", "尺子的读数 φ(s) 随时间的变化"), { size: 13 }), ln(pl, Y(0), W - 16, Y(0), c.border), ln(pl, y0, pl, y0 + H, c.border));
      const mxv = Math.max(...all.flat().map(Math.abs)); for (const q of [mxv, 0, -mxv]) v.append(txt(pl - 6, Y(q) + 4, nf(q, 0), { anchor: "end", size: 11.5, weight: 500, fill: c.fg2 }));
      const order = [4, 1, 3, 0, 2]; for (const i of order) v.append(poly(all[i].map((q, j) => [X(j), Y(q)]), hue[i], i === best ? 4 : 2.4, i === 4 ? { "stroke-dasharray": "3 7" } : {}));
      const tt = Math.min(N, t); v.append(ln(X(tt), y0, X(tt), y0 + H, c.muted, 1.2, { "stroke-dasharray": "3 4" })); for (const i of order) v.append(dot(X(tt), Y(f[B()[i][0]](Math.floor(tt)) + (f[B()[i][0]](Math.ceil(tt)) - f[B()[i][0]](Math.floor(tt))) * (tt % 1)), i === best ? 6 : 4.5, hue[i]));
      v.append(txt(W - 16, y0 + H + 18, L("control step t", "控制步 t"), { anchor: "end", size: 12, weight: 500, fill: c.fg2 }));
      stage.append(v);
      const key = R + z; if (key !== last) { last = key; const nm = B()[best][1]; out.textContent = L(`Direction z = ${z > 0 ? "+1" : "−1"}: the best-paid behaviour is "${nm}" (${nf(sc[best])}, green frame). Scores: ${TT} steps, discount ${G}.`, `方向 z = ${z > 0 ? "+1" : "−1"}：得分最高的是“${nm}”（${nf(sc[best])}，绿框）。得分按 ${TT} 步、折扣 ${G} 计算。`); }
    }
    const an = animator(stage, (dt) => { t += dt * 2.2; if (t >= 12) { t = 12; draw(); return false; } draw(); });
    const pb = playButton(an, () => { if (t >= 12) t = 0; });
    ctrls.append(label(L("ruler sees", "尺子看")), seg([["posture", L("whole body pose", "全身姿态")], ["velocity", L("pelvis velocity", "骨盆速度")], ["world", L("world position", "世界坐标")]], R, (v) => { R = v; draw(); }), seg([[1, "z = +1"], [-1, "z = −1"]], z, (v) => { z = v; draw(); }), pb);
    foot.append(out); draw();
  }

  // ----------------------------------------------------------------- circle
  function circle({ stage, ctrls, foot }, cfg) {
    let Lh = clamp(Math.round(cfg.half || 6), 2, 14), kind = pick(cfg.path, ["round", "bounce"], "round"), t = 0; flex(stage);
    const out = h("div", { class: "viz-caption" });
    function draw() {
      const c = C(), W = Math.min(widthOf(stage), 440), H = 330, cx = W / 2, cy = 172, R = 124, S = (2 * R) / Lh; stage.innerHTML = "";
      const v = canvas(W, H), at = (j) => { const q = kind === "round" ? j : (j % 2 + 2) % 2, a = Math.PI / 2 - (Math.PI * q) / Lh; return [cx + R * Math.cos(a), cy - R * Math.sin(a)]; };
      v.append(txt(8, 16, L("Latent plane of the encoder", "编码器的潜平面"), { size: 13 }), s("circle", { cx, cy, r: R, fill: "none", stroke: c.border, "stroke-width": 1.5, "stroke-dasharray": "4 5" }));
      for (let j = 0; j < 2 * Lh; j++) { const a = Math.PI / 2 - (Math.PI * j) / Lh; v.append(dot(cx + R * Math.cos(a), cy - R * Math.sin(a), 4, c.muted)); }
      const n0 = Math.floor(t), fr = t - n0, p = at(n0), q = at(n0 + 1), now = [p[0] + (q[0] - p[0]) * fr, p[1] + (q[1] - p[1]) * fr];
      const m = kind === "round" ? 2 * Lh : 1; v.append(poly(Array.from({ length: m + 1 }, (_, j) => at(j)), c.p[0], 2.4));
      const A = at(n0), Bp = at(n0 + Lh), dd = Math.hypot(A[0] - Bp[0], A[1] - Bp[1]) / S;
      if (dd > 0.01) v.append(ln(A[0], A[1], Bp[0], Bp[1], c.p[1], 2.6, { "stroke-dasharray": "7 5" })); v.append(dot(A[0], A[1], 6, c.p[1]), dot(Bp[0], Bp[1], 6, c.p[1]), dot(now[0], now[1], 8.5, c.p[0], { stroke: c.surface, "stroke-width": 2 }));
      v.append(txt(cx + 8, cy + (kind === "round" ? 4 : 30), L("diameter L = ", "直径 L = ") + Lh, { size: 13, fill: c.fg2 }));
      stage.append(v);
      const ch = Lh * Math.sin(Math.PI / (2 * Lh)), ok = Math.abs(dd - Lh) < 1e-6;
      out.textContent = L(`Half period L = ${Lh}: one step has length L·sin(π/2L) = ${nf(ch, 3)} on both paths, so the step reward is 1 on both. State L steps later: ${nf(dd)} away (target ${Lh}). ${ok ? "The path is periodic with period " + 2 * Lh + "." : "Not opposite: the encoder objective rejects this path."}`, `半周期 L = ${Lh}：两种走法每步长度都是 L·sin(π/2L) = ${nf(ch, 3)}，单步奖励都是 1。L 步之后的状态相距 ${nf(dd)}（目标 ${Lh}）。${ok ? "这条路径的周期正好是 " + 2 * Lh + "。" : "没有到对面：编码器的目标不接受这种走法。"}`);
    }
    const an = animator(stage, (dt) => { t += dt * 3.2; if (t > 4 * Lh) { t = 0; draw(); return false; } draw(); });
    ctrls.append(slider(L("half period L (steps)", "半周期 L（步）"), { min: 2, max: 14, step: 1, value: Lh }, (v) => { Lh = v; t = 0; draw(); }), seg([["round", L("go round", "绕圈")], ["bounce", L("bounce between two points", "两点来回跳")]], kind, (v) => { kind = v; t = 0; draw(); }), playButton(an));
    const c = C(); foot.append(legend([[L("the skill, one step per edge", "技能的轨迹，每条边一步"), c.p[0]], [L("now and L steps later", "现在与 L 步之后"), c.p[1], "dashed"]]), out); draw();
  }

  // ------------------------------------------------------------------ knobs
  // Illustrative average features (x, y) of behaviours under two rulers; h = 1 looks human-like (inside the fence).
  const BEH = () => ({
    posture: { ax: [L("rolled to one side ↔ the other", "身体翻向一侧 ↔ 另一侧"), L("face down ↔ face up", "脸朝下 ↔ 脸朝上")], pts: [[-0.95, 0.1, L("lie on the left side", "左侧躺"), 0], [0.95, 0.1, L("lie on the right side", "右侧躺"), 0], [0.05, -0.95, L("lie face down", "趴着"), 0], [-0.05, 0.95, L("lie face up", "仰躺"), 0], [0.68, 0.7, L("twisted on the floor", "扭在地上"), 0], [0.02, 0.05, L("stand", "站"), 1], [0.1, -0.08, L("walk", "走"), 1], [-0.12, -0.2, L("bow", "鞠躬"), 1], [-0.24, 0.1, L("lean left", "左倾"), 1], [0.26, 0.06, L("lean right", "右倾"), 1], [0.0, 0.24, L("look up", "仰头"), 1]] },
    velocity: { ax: [L("backward ↔ forward velocity", "向后 ↔ 向前的速度"), L("right ↔ left velocity", "向右 ↔ 向左的速度")], pts: [[0.98, 0.2, L("dive and slide", "飞扑滑行"), 0], [-0.9, -0.25, L("tumble backward", "向后翻滚"), 0], [0.1, 0.95, L("hop sideways on one leg", "单腿侧跳"), 0], [-0.1, -0.92, L("fling to the right", "向右甩出"), 0], [0.0, 0.0, L("stand or lie", "站着或躺着"), 1], [0.7, 0.0, L("run", "跑"), 1], [0.36, 0.06, L("walk", "走"), 1], [-0.4, 0.0, L("walk backward", "后退"), 1], [0.02, 0.42, L("side-step left", "左侧移"), 1], [0.02, -0.42, L("side-step right", "右侧移"), 1]] },
  });
  function hull(P) { const a = P.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]), cr = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]), half = (L0) => { const r = []; for (const p of L0) { while (r.length > 1 && cr(r[r.length - 2], r[r.length - 1], p) <= 0) r.pop(); r.push(p); } r.pop(); return r; }; return [...half(a), ...half(a.reverse())]; }
  function knobs({ stage, ctrls, foot }, cfg) {
    let R = pick(cfg.ruler, ["posture", "velocity"], "posture"), fence = !!cfg.fence, sign = !!cfg.signs, ang = cfg.angle ?? 20; flex(stage);
    const out = h("div", { class: "viz-caption" });
    const winner = (pts, a) => pts.reduce((b, p) => (p[0] * Math.cos(a) + p[1] * Math.sin(a) > b[0] * Math.cos(a) + b[1] * Math.sin(a) + 1e-9 ? p : b));
    function draw() {
      const c = C(), W = Math.min(widthOf(stage), 560), H = 400, cx = W / 2, cy = 204, k = Math.min(W / 2 - 34, 158), D = BEH()[R]; stage.innerHTML = "";
      const P = (p) => [cx + p[0] * k, cy - p[1] * k], okp = D.pts.filter((p) => !fence || p[3]), hu = hull(okp), a = (ang * Math.PI) / 180, w = winner(okp, a), v = canvas(W, H);
      v.append(s("circle", { cx, cy, r: k * 1.06, fill: "none", stroke: c.border, "stroke-width": 1.2 }), txt(8, 16, L("Average feature of every possible behaviour", "每种可能行为的平均特征"), { size: 13 }), txt(cx, H - 6, L("→ ", "横轴：") + D.ax[0], { anchor: "middle", size: 12, weight: 500, fill: c.fg2 }), txt(12, cy, L("↑ ", "纵轴：") + D.ax[1], { anchor: "middle", size: 12, weight: 500, fill: c.fg2, attrs: { transform: `rotate(-90 12 ${cy})` } }));
      v.append(s("path", { d: "M" + hu.map((p) => P(p).join(",")).join("L") + "Z", fill: c.p[0], "fill-opacity": 0.14, stroke: c.p[0], "stroke-width": 2 }));
      if (sign) { // names pinned to the directions of three reference behaviours that the current set can reach
        const seen = new Set(); for (let d = 0; d < 360; d += 2) { const q = winner(okp, (d * Math.PI) / 180); if (seen.has(q)) continue; seen.add(q); const e = (d1) => winner(okp, (d1 * Math.PI) / 180) === q; let lo = d, hi = d; while (e(hi + 2) && hi - d < 358) hi += 2; while (e(lo - 2) && d - lo < 358) lo -= 2; const m = (((lo + hi) / 2) * Math.PI) / 180; v.append(s("path", { d: `M${cx + k * 1.06 * Math.cos((lo * Math.PI) / 180)},${cy - k * 1.06 * Math.sin((lo * Math.PI) / 180)}A${k * 1.06},${k * 1.06} 0 ${hi - lo > 180 ? 1 : 0} 0 ${cx + k * 1.06 * Math.cos((hi * Math.PI) / 180)},${cy - k * 1.06 * Math.sin((hi * Math.PI) / 180)}`, fill: "none", stroke: c.p[(seen.size - 1) % 6], "stroke-width": 6 })); }
      }
      for (const p of D.pts) { const q = P(p), on = !fence || p[3], win = p === w; v.append(dot(q[0], q[1], win ? 8 : 4.5, win ? c.p[1] : on ? c.p[0] : c.muted, { opacity: on ? 1 : 0.35 })); }
      const u = [Math.cos(a), Math.sin(a)], wp = P(w); v.append(arrow(cx, cy, cx + u[0] * k * 0.55, cy - u[1] * k * 0.55, c.p[1], 3.4), ln(wp[0] - u[1] * 70, wp[1] - u[0] * 70, wp[0] + u[1] * 70, wp[1] + u[0] * 70, c.p[1], 1.6, { "stroke-dasharray": "5 5" }));
      const tag = (p) => { const q = P(p), top = hu.includes(p) ? p[1] >= 0.15 : p[1] >= 0; const side = Math.abs(p[0]) > 0.6 && Math.abs(p[1]) < 0.5; v.append(s("text", { x: clamp(q[0], 62, W - 62), y: q[1] + (side ? 22 : top ? -11 : 20), "text-anchor": "middle", "font-size": 12, "font-weight": 600, fill: hu.includes(p) ? c.fg2 : c.muted, stroke: c.surface, "stroke-width": 3.5, "paint-order": "stroke" }, p[2])); };
      const inner = R === "posture" ? 5 : 4; for (const p of D.pts) if (p !== w && okp.includes(p) && (hu.includes(p) || D.pts.indexOf(p) === inner || D.pts.indexOf(p) === 6)) tag(p);
      const lx = clamp(wp[0], 74, W - 74), ly = wp[1] + (u[1] >= 0 ? -14 : 24); v.append(s("text", { x: lx, y: ly, "text-anchor": "middle", "font-size": 14, "font-weight": 800, fill: c.p[1], stroke: c.surface, "stroke-width": 4, "paint-order": "stroke" }, w[2]));
      stage.append(v);
      const names = new Set(); for (let d = 0; d < 360; d++) names.add(winner(okp, (d * Math.PI) / 180)[2]);
      out.textContent = L(`This direction executes "${w[2]}"${sign ? "" : " (its number has no name yet)"}. Turning z through the full circle can only ever reach: ${[...names].join(", ")}.`, `这个方向执行的是“${w[2]}”${sign ? "" : "（编号还没有名字）"}。z 转一整圈，能选到的只有：${[...names].join("、")}。`);
    }
    const tog = (name, get, set) => { const b = btn(name, () => { set(!get()); b.classList.toggle("on", get()); draw(); }, "r3-toggle" + (get() ? " on" : "")); return b; };
    ctrls.append(label(L("ruler", "尺子")), seg([["posture", L("body pose", "身体姿态")], ["velocity", L("pelvis velocity", "骨盆速度")]], R, (v) => { R = v; draw(); }), tog(L("fence: human-like only", "围栏：只许像人"), () => fence, (v) => (fence = v)), tog(L("signposts: name the directions", "路标：给方向命名"), () => sign, (v) => (sign = v)), slider(L("skill direction z (°)", "技能方向 z（°）"), { min: 0, max: 360, step: 5, value: ang }, (v) => { ang = v; draw(); }));
    foot.append(out, capOf(foot, L("Illustrative coordinates, not measured data.", "坐标是示意，不是实验数据。"))); draw();
  }

  // ------------------------------------------------------------------ names
  function names({ stage, ctrls, foot }, cfg) {
    let hyp = pick(cfg.split, ["speed", "swap", "arms", "same"], "speed"), n = clamp(Math.round(cfg.labels || 0), 0, 2); flex(stage);
    const HY = () => [["speed", L("split by speed", "按快慢分"), (f, a) => (f ? 1 : 0)], ["swap", L("by speed, numbers swapped", "按快慢分，编号对调"), (f, a) => (f ? 0 : 1)], ["arms", L("split by arm height", "按手臂高低分"), (f, a) => (a ? 1 : 0)], ["same", L("both skills do everything", "两个技能都什么都做"), () => 0.5]];
    const LAB = [[0, 0, 0], [1, 0, 1]], out = h("div", { class: "viz-caption" });
    const like = (g) => LAB.slice(0, n).reduce((p, [f, a, k]) => { const q = g(f, a); return p * (q === 0.5 ? 0.5 : q === k ? 1 : 0); }, 1);
    function draw() {
      const c = C(), total = widthOf(stage), nar = total < 560, w1 = nar ? total : 330, w2 = nar ? total : total - 350; stage.innerHTML = "";
      const g = HY().find((q) => q[0] === hyp)[2], v = canvas(w1, 290), cw = (w1 - 60) / 2;
      v.append(txt(8, 16, L("The motion data: four kinds, equally often", "动作数据：四类，各占四分之一"), { size: 13 }));
      for (const f of [0, 1]) for (const a of [0, 1]) {
        const x = 50 + f * cw, y = 28 + (1 - a) * 112, q = g(f, a), col = q === 0.5 ? c.muted : c.p[q]; v.append(s("rect", { x: x + 3, y: y + 3, width: cw - 6, height: 106, rx: 9, fill: col, "fill-opacity": 0.17, stroke: col, "stroke-width": 2.4 }));
        const fx = x + cw / 2, gy = y + 84, k = 38; v.append(figure(fx, gy, k, "walk", f ? 0.25 : 0.1, c.fg, 2.8, !!a)); if (f) for (const d of [0, 9, 18]) v.append(ln(fx - 48, gy - 30 - d, fx - 30, gy - 30 - d, c.fg2, 2));
        v.append(txt(fx, y + 101, q === 0.5 ? L("skill 1 and 2", "技能 1 和 2") : L("skill ", "技能 ") + (q + 1), { anchor: "middle", size: 12.5, fill: q === 0.5 ? c.fg2 : c.p[q], weight: 800 }));
        const lb = LAB.slice(0, n).find((l) => l[0] === f && l[1] === a); if (lb) { v.append(s("rect", { x: x + 8, y: y + 8, width: 62, height: 20, rx: 5, fill: c.p[2] }), txt(x + 39, y + 22, L("label: ", "标签：") + (lb[2] + 1), { anchor: "middle", size: 12, fill: c.surface, weight: 800 })); }
      }
      v.append(txt(50 + cw / 2, 270, L("slow", "慢"), { anchor: "middle", fill: c.fg2 }), txt(50 + cw * 1.5, 270, L("fast", "快"), { anchor: "middle", fill: c.fg2 }), txt(24, 88, L("arms up", "举手"), { anchor: "middle", size: 12, fill: c.fg2, attrs: { transform: "rotate(-90 24 88)" } }), txt(24, 200, L("arms down", "垂手"), { anchor: "middle", size: 12, fill: c.fg2, attrs: { transform: "rotate(-90 24 200)" } }));
      const b = canvas(w2, 290), Z = HY().reduce((q, y) => q + like(y[2]), 0); b.append(txt(6, 16, L("How plausible is each split, given the labels?", "给定标签后，每种分法还有多可信？"), { size: 13 }));
      HY().forEach(([key, name, fn], i) => { const y = 44 + i * 60, p = like(fn) / Z, on = key === hyp, bw = w2 - 74; b.append(txt(6, y, name, { size: 13, weight: on ? 800 : 500, fill: on ? c.fg : c.fg2 }), s("rect", { x: 6, y: y + 8, width: bw, height: 16, rx: 4, fill: c.border, "fill-opacity": 0.35 }), s("rect", { x: 6, y: y + 8, width: Math.max(1, bw * p), height: 16, rx: 4, fill: p < 0.001 ? c.muted : c.p[2] }), txt(bw + 14, y + 21, Math.round(p * 100) + "%", { size: 14, weight: 800 })); });
      stage.append(v, b);
      const I = hyp === "same" ? 0 : Math.log(2), pr = like(g) / Z;
      out.textContent = L(`Mixing the two skills reproduces the data exactly in all four cases. Mutual information here: ${nf(I)} nat. With ${n} label${n === 1 ? "" : "s"}, this split keeps ${Math.round(pr * 100)}% of the belief.`, `四种分法里，两个技能混在一起都恰好等于原数据。当前分法的互信息：${nf(I)} nat。给了 ${n} 个标签后，这种分法还剩 ${Math.round(pr * 100)}% 的可信度。`);
    }
    const sl = seg(HY().map(([k, t]) => [k, t]), hyp, (v) => { hyp = v; draw(); }); sl.style.flexWrap = "wrap";
    ctrls.append(sl, slider(L("labelled clips", "带标签的片段数"), { min: 0, max: 2, step: 1, value: n }, (v) => { n = v; draw(); })); foot.append(out); draw();
  }

  // --------------------------------------------------------------------- fb
  // Corridor of N cells, moves left / stay / right. Features: the first d cosine modes (orthogonal under uniform data).
  const N = 16, GF = 0.9, RW = { goal: (i) => (i === 13 ? 1 : 0), two: (i) => (i === 14 ? 1 : i === 3 ? 0.6 : 0), slope: (i) => i / 15 };
  const mode1 = (j, i) => (j === 0 ? Math.sqrt(1 / N) : Math.sqrt(2 / N) * Math.cos((Math.PI * j * (i + 0.5)) / N));
  const project = (r, d) => { const z = Array.from({ length: d }, (_, j) => r.reduce((a, x, i) => a + x * mode1(j, i), 0)); return r.map((_, i) => z.reduce((a, q, j) => a + q * mode1(j, i), 0)); };
  function plan(r) { let V = Array(N).fill(0); const nb = (i) => [i, i - 1, i + 1].filter((q) => q >= 0 && q < N); for (let k = 0; k < 400; k++) V = V.map((_, i) => Math.max(...nb(i).map((q) => r[q] + GF * V[q]))); return V.map((_, i) => nb(i).reduce((b, q) => (r[q] + GF * V[q] > r[b] + GF * V[b] + 1e-9 ? q : b), i)); }
  const value = (r, pol) => { let V = Array(N).fill(0); for (let k = 0; k < 400; k++) V = V.map((_, i) => r[pol[i]] + GF * V[pol[i]]); return V; };
  function fb({ stage, ctrls, foot }, cfg) {
    let R = pick(cfg.reward, Object.keys(RW), "goal"), d = clamp(Math.round(cfg.d || 4), 1, N); stage.style.display = "block"; const out = h("div", { class: "viz-caption" }), st = 6;
    function draw() {
      const c = C(), W = widthOf(stage), v = canvas(W, 330), r = Array.from({ length: N }, (_, i) => RW[R](i)), q = project(r, d), pol = plan(q), Vs = value(r, plan(r)), Vp = value(r, pol), cw = (W - 24) / N, y0 = 196, k = 128; stage.innerHTML = "";
      v.append(txt(12, 16, L("Reward along a corridor: asked for (bars) and heard (line)", "走廊上的奖励：你要的（柱）和它听到的（线）"), { size: 13 }), ln(12, y0, W - 12, y0, c.border, 2));
      r.forEach((x, i) => { if (x) v.append(s("rect", { x: 14 + i * cw, y: y0 - x * k, width: cw - 4, height: x * k, rx: 3, fill: c.p[2], opacity: 0.75 })); });
      v.append(poly(q.map((x, i) => [12 + (i + 0.5) * cw, y0 - x * k]), c.p[1], 3)); q.forEach((x, i) => v.append(dot(12 + (i + 0.5) * cw, y0 - x * k, 3.5, c.p[1])));
      const path = [st]; for (let t = 0; t < 40; t++) path.push(pol[path[path.length - 1]]); const end = path[path.length - 1];
      pol.forEach((p, i) => { const x = 12 + (i + 0.5) * cw, y = 252; v.append(s("rect", { x: 14 + i * cw, y: y - 15, width: cw - 4, height: 30, rx: 5, fill: i === st ? c.p[0] : i === end ? c.p[1] : c.border, "fill-opacity": i === st || i === end ? 0.35 : 0.3 })); if (p === i) v.append(dot(x, y, 4, c.fg)); else v.append(arrow(x - (p - i) * cw * 0.24, y, x + (p - i) * cw * 0.24, y, c.fg, 2)); });
      v.append(txt(12, 230, L("The policy it retrieves (dot = stay)", "它取出的策略（圆点 = 停住）"), { size: 13 }), txt(12 + (st + 0.5) * cw, 286, L("start", "起点"), { anchor: "middle", size: 12.5, fill: c.p[0], weight: 800 }));
      if (end !== st) v.append(txt(12 + (end + 0.5) * cw, 286, L("ends here", "停在这"), { anchor: "middle", size: 12.5, fill: c.p[1], weight: 800 }));
      const pct = Math.round((100 * Vp[st]) / Vs[st]); v.append(txt(12, 316, L(`Return from the start: ${pct}% of the best possible`, `从起点出发的回报：最优值的 ${pct}%`), { size: 15, weight: 800, fill: pct > 98 ? c.p[2] : c.fg })); stage.append(v);
      out.textContent = L(`${d} feature${d > 1 ? "s" : ""}: the reward is compressed to ${d} number${d > 1 ? "s" : ""} (the prompt z). No training happens when you change the reward.`, `${d} 个特征：奖励被压缩成 ${d} 个数（提示向量 z）。换奖励时没有任何训练。`);
    }
    const c = C(); ctrls.append(seg([["goal", L("one goal", "一个目标")], ["two", L("near small, far big", "近处小、远处大")], ["slope", L("the further the better", "越远越好")]], R, (v) => { R = v; draw(); }), slider(L("features d", "特征数 d"), { min: 1, max: N, step: 1, value: d }, (v) => { d = v; draw(); }));
    foot.append(legend([[L("reward asked for", "你要的奖励"), c.p[2], "box"], [L("reward after projection on d features", "投影到 d 个特征后的奖励"), c.p[1]]]), out); draw();
  }

  // ----------------------------------------------------------------- events
  function events({ stage, ctrls, foot }, cfg) {
    const SK = ["LR", "RL", "LL", "RR"]; let sk = pick(cfg.skill, SK, "LR"), judge = pick(cfg.judge, ["order", "end"], "order"), t = clamp(Math.round(cfg.t ?? 4), 0, 4); stage.style.display = "block"; const out = h("div", { class: "viz-caption" });
    const nm = (k) => k.split("").map((q) => (q === "L" ? L("left", "左") : L("right", "右"))).join(" → ");
    const seen = (k, q) => (judge === "end" ? "" : k.slice(0, Math.ceil(q / 2))); // lifts happen at t = 1 and t = 3; feet are down at 0, 2, 4
    const bel = (q) => { const y = seen(sk, q), m = SK.map((k) => (seen(k, q) === y ? 1 : 0)), Z = m.reduce((a, b) => a + b); return m.map((x) => x / Z); };
    function draw() {
      const c = C(), W = widthOf(stage), v = canvas(W, 336), cw = (W - 16) / 5, me = SK.indexOf(sk); stage.innerHTML = "";
      v.append(txt(8, 16, L("The robot steps in place (seen from behind)", "机器人原地踏步（从背后看）"), { size: 13 }));
      let tot = 0; for (let q = 0; q <= 4; q++) {
        const x = 8 + cw * (q + 0.5), on = q <= t, pose = q % 2 ? (sk[(q - 1) / 2] === "L" ? "legL" : "legR") : "stand", g = figure(x, 116, 48, pose, 0, q % 2 ? c.p[0] : c.fg); g.setAttribute("opacity", on ? 1 : 0.15); v.append(ln(x - cw * 0.36, 118, x + cw * 0.36, 118, c.border, 2), g);
        v.append(txt(x, 138, q === 0 ? L("start", "开始") : q % 2 ? (pose === "legL" ? L("left up", "抬左脚") : L("right up", "抬右脚")) : L("both down", "双脚着地"), { anchor: "middle", size: 12, weight: 600, fill: on ? c.fg : c.muted }));
        if (q) { const r = Math.log(bel(q)[me] / bel(q - 1)[me]); if (on) tot += r; v.append(txt(x, 160, on ? "+" + nf(r) : "·", { anchor: "middle", size: 14, weight: 800, fill: on && r > 0 ? c.p[2] : c.muted })); } else v.append(txt(x, 160, L("reward", "奖励"), { anchor: "middle", size: 12.5, fill: c.fg2 }));
      }
      const B = bel(t), y0 = 304, k = 84, bw = (W - 40) / 4; v.append(txt(8, 192, L("The judge's belief: which skill is this?", "裁判的判断：这是哪个技能？"), { size: 13 }), ln(12, y0, W - 12, y0, c.border, 2));
      SK.forEach((q, i) => { const x = 20 + bw * i, H = B[i] * k; v.append(s("rect", { x: x + 8, y: y0 - H, width: bw - 16, height: Math.max(1, H), rx: 4, fill: i === me ? c.p[2] : c.p[0], opacity: i === me ? 1 : 0.5 }), txt(x + bw / 2, y0 - H - 6, Math.round(B[i] * 100) + "%", { anchor: "middle", size: 13, weight: 800 }), txt(x + bw / 2, y0 + 18, nm(q), { anchor: "middle", size: W < 480 ? 11.5 : 13, weight: i === me ? 800 : 500 })); }); stage.append(v);
      out.textContent = L(`Reward so far ${nf(tot)} of at most log 4 = 1.39. ${judge === "end" ? "Every skill ends with both feet down, so the last pose tells the judge nothing." : t < 4 && t < 3 ? "One lift leaves two candidates." : "The order of the lifts identifies the skill, although the last pose is the same for all four."}`, `目前累计奖励 ${nf(tot)}，上限是 log 4 = 1.39。${judge === "end" ? "四个技能最后都是双脚着地，最后一个姿势什么也说明不了。" : t < 3 ? "抬过一次脚，还剩两个候选。" : "抬脚的顺序认出了技能，虽然四个技能的最后姿势完全一样。"}`);
    }
    const sl = slider(L("time step", "时间步"), { min: 0, max: 4, step: 1, value: t }, (v) => { t = v; draw(); });
    ctrls.append(label(L("judge sees", "裁判看")), seg([["order", L("ordered foot lifts", "抬脚的顺序")], ["end", L("last pose only", "只看最后姿势")]], judge, (v) => { judge = v; draw(); }), seg(SK.map((q) => [q, nm(q)]), sk, (v) => { sk = v; draw(); }), sl); foot.append(out); draw();
  }

  const MODES = { map, mi, ruler, circle, knobs, names, fb, events };
  Viz.register("skills", (root, cfg) => MODES[cfg.mode](shell(root, cfg), cfg));
})();
