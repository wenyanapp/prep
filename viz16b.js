"use strict";
// Course `arm` (PLAN R20) figures, part 2: `motor` — a Damiao DM-J43xx joint motor in 3-D.
//
//   ```viz
//   {"type": "motor", "model": "4340P", "show": "foc", "current": 2.5}
//   ```
//
// Outside: the dimensions of the motor parts `DM-J4310` / `DM-J4340P` in the official B601 STEP
// (Ø57 mm, 46.0 / 56.5 mm long, output boss Ø35 / Ø37.5, 6 × M3 on Ø27 and on Ø50, 4 rear holes) and
// the manuals' drawings. Inside: a labelled SCHEMATIC — the manuals show no cross-section, so the
// slot count, the gear-stage split and the place of the output-side encoder are drawn, not measured.
// Electrical and gear numbers come from the manuals and the Damiao table (research §4.1); the thermal
// model is illustrative and says so. Fields: model, explode, show, current, title, caption, height, view.
(() => {
  if (!window.Viz || !Viz.g3) return;
  const { h, math, shell, slider, btn, seg, clamp, mathNodes, s, cssv } = Viz.util;
  const zh = () => (document.documentElement.lang || "").startsWith("zh");
  const L = (en, cn) => (zh() ? cn : en);
  const nz = (t) => (/^-0(\.0*)?$/.test(t) ? t.slice(1) : t);
  const fx = (v, d = 2) => nz((+v).toFixed(d)).replace(/^-/, "−");
  const DEG = Math.PI / 180, MM = 0.001;
  // ---------------------------------------------------------- the two motors
  // manual = sources/arm/manuals/*.txt|pdf; DS = Damiao table quoted in content/arm/_research.md §4.1; STEP = B601 v1.1 STEP
  const MODELS = {
    "4310": { name: "DM-J4310-2EC", len: 46.0, flangeR: 17.5, boss: 1.1, N: 10, stages: [10], p: 14, R: 0.65, Lph: 340e-6, psi: 0.0045, Jr: 1.8e-5, rated: 3, peak: 7, iRated: 2.5, iPeak: 7.5, iDrive: 10.26, rpmRated: 120, rpmMax: 200, mass: 300, backCover: 7.5 },
    "4340P": { name: "DM-J4340P-2EC", len: 56.5, flangeR: 18.75, boss: 1.75, N: 40, stages: [5, 8], p: 14, R: 0.88, Lph: 360e-6, psi: 0.00485, Jr: 2.0e-5, rated: 9, peak: 27, iRated: 2.5, iPeak: 8, iDrive: 10.26, rpmRated: 36, rpmMax: 52, mass: 375, backCover: 6.5 },
  };
  // torque constant at the output, ideal (no gear losses): K_t = (3/2) p ψ N  → 0.945 / 4.074 N·m/A (= DS)
  const Kt = (m) => 1.5 * m.p * m.psi * m.N;
  // Illustrative two-node thermal model (coil → housing → air at 25 °C): no source gives thermal data.
  // Coil 40 J/K and 1.0 K/W to the housing; housing C = mass × 600 J/(kg·K); copper R rises 0.393 %/K.
  // The housing-to-air resistance is CHOSEN so that the manual's rated current (2.5 A) settles at 90 °C
  // (rated = continuous, below the recommended 100 °C): 5.3 K/W (4340P), 7.5 K/W (4310) — the same order as
  // natural convection from the ≈ 0.014 m² outside of the can (h ≈ 10 W/(m²·K) → ≈ 7 K/W).
  const THERM = { Cw: 40, Rwh: 1.0, cHousing: 600, alpha: 0.00393, Tamb: 25, Trated: 90 };
  const Rha = (m) => { const P25 = 1.5 * m.R * m.iRated * m.iRated, x = THERM.Trated - THERM.Tamb; return x / (P25 * (1 + THERM.alpha * x)) - THERM.Rwh; };
  // steady coil temperature: x = P25 R_tot (1 + α x)  →  x = P25 R_tot / (1 − α P25 R_tot); none if the copper runs away
  const steadyT = (m, iq) => { const k = 1.5 * m.R * iq * iq * (THERM.Rwh + Rha(m)), d = 1 - THERM.alpha * k; return d > 0 ? THERM.Tamb + k / d : Infinity; };
  function thermalRun(m, iq, tEnd = 3600, dt = 0.5) {
    const Ch = (m.mass / 1000) * THERM.cHousing, Rh = Rha(m);
    let Tw = THERM.Tamb, Th = THERM.Tamb;
    const out = [[0, Tw, Th]];
    let t100 = null;
    for (let t = dt; t <= tEnd + 1e-9; t += dt) {
      const Pcu = 1.5 * m.R * (1 + THERM.alpha * (Tw - 25)) * iq * iq;
      const qwh = (Tw - Th) / THERM.Rwh, qha = (Th - THERM.Tamb) / Rh;
      Tw += ((Pcu - qwh) / THERM.Cw) * dt;
      Th += ((qwh - qha) / Ch) * dt;
      if (t100 == null && Tw >= 100) t100 = t;
      if (Math.round(t / dt) % 4 === 0) out.push([t, Tw, Th]);
    }
    return { pts: out, t100, Tend: out[out.length - 1][1] };
  }
  window.ArmMotor = { MODELS, Kt, thermalRun, THERM, Rha, steadyT };

  // ---------------------------------------------------------- colours of the schematic
  const COL = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    return { housing: dark ? "#6b7078" : "#5a5a5a", alu: dark ? "#a9adb3" : "#c4c8ce", iron: dark ? "#7d8aa0" : "#8e9bb0", copper: "#c27a3a", magN: "#d93025", magS: "#1a5fd0", pcb: "#1f6f43", chip: "#23262b", steel: dark ? "#b7bec7" : "#a3abb5", ring: dark ? "#8b939d" : "#7c858f", carrier: "#e09b2d", enc: "#7b3ff2", sel: "#e8a100", xt: "#e6b422", phaseA: "#d93025", phaseB: "#1f8354", phaseC: "#0056d2" };
  };
  const PARTS = () => [
    ["cover", L("back cover + connectors", "后盖与接口")],
    ["pcb", L("driver board (MOSFET bridge)", "驱动板（MOSFET 桥）")],
    ["encM", L("motor-side encoder", "电机端编码器")],
    ["stator", L("stator: teeth and coils", "定子：齿与线圈")],
    ["rotor", L("rotor with magnets", "转子与磁钢")],
    ["gear", L("planetary gear", "行星齿轮")],
    ["encO", L("output-side encoder", "输出端编码器")],
    ["flange", L("output flange", "输出法兰")],
    ["housing", L("housing", "外壳")],
  ];
  const PART_INFO = () => ({
    cover: [L("Back cover with two XT30 (2+2) sockets — VCC, GND, CAN_L, CAN_H — either one powers the motor and carries CAN, the other passes both on (daisy chain); plus a GH1.25 3-pin debug port (GND, RX, TX) for the Damiao tool. Rear holes: 4 × M3 on Ø38 (4310) or 4 × M2.5 on Ø38 (4340P).", "后盖：两个 XT30 (2+2) 插座——VCC、GND、CAN_L、CAN_H——任一个都可给电机供电并走 CAN，另一个把两者传给下一个电机（菊花链）；还有一个 GH1.25 3 针调试口（GND、RX、TX），接达妙调试工具。后端安装孔：4 × M3 在 Ø38 上（4310）或 4 × M2.5 在 Ø38 上（4340P）。"), "manual"],
    pcb: [L("Driver board: a microcontroller runs FOC; a three-phase MOSFET bridge (6 switches) chops the 24 V bus into the three phase voltages; shunts measure the currents; a CAN transceiver talks to the bus. Driver over-temperature protection at 120 °C (manual).", "驱动板：单片机跑 FOC；三相 MOSFET 桥（6 个开关）把 24 V 母线斩成三相电压；分流电阻测电流；CAN 收发器连接总线。驱动过温保护 120 °C（手册）。"), "schematic"],
    encM: [L("Motor-side encoder: a magnet on the rotor shaft and a 14-bit magnetic sensor on the board. It measures the rotor angle $\\theta_m$; FOC needs the electrical angle $\\theta_e = p\\,\\theta_m$ ($p$ = 14) to place the field 90° ahead of the magnets.", "电机端编码器：转子轴端的磁钢加板上的 14 位磁编码芯片。它测转子角 $\\theta_m$；FOC 需要电角度 $\\theta_e = p\\,\\theta_m$（$p$ = 14）才能把磁场放在磁钢前面 90°。"), "schematic"],
    stator: [L("Stator: laminated iron teeth wound with copper coils in three phases A, B, C. Currents in the coils make the rotating magnetic field. Phase resistance 0.65 Ω (4310) / 0.88 Ω (4340P), inductance 340 / 360 µH (manuals). Slot count not stated — 24 drawn.", "定子：叠片铁芯齿上绕铜线圈，分 A、B、C 三相。线圈电流产生旋转磁场。相电阻 0.65 Ω（4310）/ 0.88 Ω（4340P），电感 340 / 360 µH（手册）。槽数未给出——图中画 24 个。"), "schematic"],
    rotor: [L("Rotor: 14 pole pairs (manuals), i.e. 28 magnets with alternating north (red) and south (blue) faces. The stator field pulls on them; that pull is the torque $\\tau_m = \\tfrac{3}{2} p\\,\\psi\\, i_q$ at the rotor.", "转子：14 对极（手册），即 28 块磁钢，N（红）S（蓝）交替。定子磁场拉动它们，这个拉力就是转子上的力矩 $\\tau_m = \\tfrac{3}{2} p\\,\\psi\\, i_q$。"), "schematic"],
    gear: [L("Planetary gear: the sun turns with the rotor, the planets roll inside the fixed ring, the carrier that holds the planets is the output. Ratio $N$ = 10 (4310) / 40 (4340P, drawn as two stages 5 × 8 — the split is not stated).", "行星齿轮：太阳轮随转子转，行星轮在固定的内齿圈里滚动，托住行星轮的行星架就是输出。减速比 $N$ = 10（4310）/ 40（4340P，图中画成 5 × 8 两级——实际如何分配未给出）。"), "schematic"],
    encO: [L("Output-side encoder: a second 14-bit magnetic encoder that measures the output after the gearbox — single-turn absolute, so the joint angle is known at power-up (manuals: 'dual encoders, output-shaft absolute position'). Where it sits inside is not shown in the manuals.", "输出端编码器：第二个 14 位磁编码器，测减速器之后的输出角——单圈绝对值，所以上电就知道关节角（手册：“双编码器，输出轴单圈绝对位置”）。它在电机里面的具体位置手册没有画。"), "schematic"],
    flange: [L("Output flange: Ø35 (4310) / Ø37.5 (4340P) boss with 6 × M3 on Ø27; the link bolts here. Housing mount: 6 × M3 on Ø50. The 4340P 'P' version has a crossed-roller bearing for radial and axial loads (Damiao).", "输出法兰：Ø35（4310）/ Ø37.5（4340P）凸台，6 × M3 分布在 Ø27 上，连杆就固定在这里。外壳安装：6 × M3 在 Ø50 上。4340P 的“P”版带交叉滚子轴承，可承受径向和轴向载荷（达妙）。"), "manual + STEP"],
    housing: [L("Housing: Ø57 mm, 46.0 mm (4310) / 56.5 mm (4340P) long, about 300 g / 375 g (STEP, manuals). It carries the stator and the fixed ring gear.", "外壳：Ø57 mm，长 46.0 mm（4310）/ 56.5 mm（4340P），约 300 g / 375 g（STEP、手册）。定子和固定内齿圈都装在它上面。"), "STEP"],
  });

  Viz.register("motor", (root, cfg) => {
    const { stage, ctrls, foot } = shell(root, cfg);
    if (!Viz.g3.ok) { stage.append(h("div", { class: "viz-caption" }, L("This 3-D figure needs WebGL, which is not available on this device.", "这个 3D 图需要 WebGL，这台设备不支持。"))); return; }
    const st = {
      model: cfg.model === "4310" ? "4310" : "4340P",
      show: ["parts", "foc", "gear", "encoder", "thermal"].includes(cfg.show) ? cfg.show : "parts",
      explode: 0, // set below: cfg.explode, or the mode's default
      current: null, sel: null, gamma: 90, play: false, thM: 0, tCur: 0, encOnly: false,
    };
    const EXPLODE = { parts: 0.75, foc: 0, gear: 0.3, encoder: 0.55, thermal: 0.25 };
    const CAM = { parts: { dist: 0.3, yaw: 0.62, pitch: 0.42 }, foc: { dist: 0.19, yaw: 0.62, pitch: 0.4 }, gear: { dist: 0.17, yaw: 1.05, pitch: 0.38 }, encoder: { dist: 0.25, yaw: 0.7, pitch: 0.4 }, thermal: { dist: 0.21, yaw: 0.62, pitch: 0.4 } };
    st.explode = typeof cfg.explode === "number" && Number.isFinite(cfg.explode) ? clamp(cfg.explode, 0, 1) : EXPLODE[st.show];
    const M = () => MODELS[st.model];
    st.current = clamp(Number.isFinite(+cfg.current) ? +cfg.current : M().iRated, 0, M().iDrive);
    const C = COL(), P = Viz.g3.palette();
    // layout: the 3-D view, and for foc / gear / thermal a 2-D panel beside it (under it on a phone)
    stage.style.display = "block";
    const row = h("div", { style: "display:flex;flex-wrap:wrap;gap:10px;align-items:flex-start" });
    const vbox = h("div", { style: "flex:1 1 340px;min-width:0;position:relative" });
    const panel = h("div", { style: "flex:1 1 300px;min-width:0" });
    row.append(vbox, panel); stage.append(row);
    const status = h("div", { class: "r3-status" }), read = h("div", { class: "r3-read" }), lg = h("div", { class: "viz-legend" }), cap = h("div", { class: "viz-caption" });
    foot.append(read, lg, cap);
    const say = (lines) => { lines = lines.filter(Boolean); const k = lines.join("\n"); if (read._t === k) return; read._t = k; read.replaceChildren(...lines.map((t) => math(h("div", {}), t))); };
    const setStatus = (t, kind = "info") => { const k = kind + t; if (status._t !== k) { math(status, t); status.className = "r3-status " + kind; status._t = k; } };
    const legend = (items) => { const k = JSON.stringify(items); if (lg._t === k) return; lg._t = k; lg.replaceChildren(...items.map(([col, label]) => h("span", {}, h("i", { style: `background:${col};border-color:${col}` }), h("span", { class: "viz-lg" }, ...mathNodes(label))))); };
    const capSet = (t) => math(cap, cfg.caption || t);

    // ---------------------------------------------------------- geometry (motor-local: x along the axis from the back face, mm)
    const ZC = 0.0295; // the motor lies on the floor, axis along world x
    const Rx = (a) => [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
    const W = (x, y = 0, z = 0) => [x * MM, y * MM, ZC + z * MM];
    // where each part sits (mm) for a model, and how far it flies out in the exploded view
    function layout(m) {
      const bc = m.backCover, Ls = 16, two = m.stages.length > 1;
      const sta = bc + 4.0, gear0 = sta + Ls + 2.0, gearW = two ? 7 : 8, gearEnd = gear0 + gearW * m.stages.length + (two ? 1 : 0);
      return { bc, pcb: [bc - 1.6, bc], encM: bc + 2.0, sta: [sta, sta + Ls], gear0, gearW, gearEnd, encO: gearEnd + 0.8, flange: [m.len - 3.2 - m.boss, m.len], len: m.len };
    }
    const ORDER = ["cover", "pcb", "encM", "stator", "rotor", "gear", "encO", "flange"];
    const shiftOf = (part) => { const i = ORDER.indexOf(part); if (i < 0) return 0; return st.explode * (i - 3.5) * 22; };
    const view = Viz.g3.view(vbox, {
      height: clamp(cfg.height || 360, 240, 640), target: [M().len * 0.5 * MM, 0, ZC], ...CAM[st.show], grid: 0.01, groundSize: 0.25,
      ...(cfg.view || {}), draw: (g, dt) => drawMotor(g, dt),
    });
    view.wrap.append(status);
    const hl = (part) => st.sel === part || (st.show === "encoder" && (part === "encM" || part === "encO")) || (st.show === "gear" && part === "gear") || (st.show === "foc" && (part === "stator" || part === "rotor" || part === "encM")) || (st.show === "thermal" && part === "stator");
    // a tube made of n boxes (housing ribs, ring gear, rings): radial thickness t
    function tube(g, x0, x1, r, t, color, n, opt = {}, phase = 0) { const w = (2 * Math.PI * r) / n + 0.25; for (let k = 0; k < n; k++) { const a = phase + (k / n) * 2 * Math.PI; g.box(W((x0 + x1) / 2, r * Math.cos(a), r * Math.sin(a)), Rx(a), [(x1 - x0) * MM, t * MM, w * MM], color, opt); } }
    function gearWheel(g, x0, x1, r, teeth, color, rot, cx = 0, cz = 0, opt = {}) {
      g.cyl(W(x0, cx, cz), W(x1, cx, cz), (r - 0.6) * MM, color, opt);
      const tw = Math.max(0.5, ((2 * Math.PI * r) / teeth) * 0.45);
      for (let k = 0; k < teeth; k++) { const a = rot + (k / teeth) * 2 * Math.PI; g.box(W((x0 + x1) / 2, cx + r * Math.cos(a), cz + r * Math.sin(a)), Rx(a), [(x1 - x0) * MM, 1.4 * MM, tw * MM], color, opt); }
    }
    let phaseI = [0, 0, 0];
    function drawMotor(g, dt) {
      const m = M(), Lo = layout(m), N = m.N;
      if (st.play) { st.thM += dt * (st.show === "foc" ? 0.25 : st.show === "encoder" ? 2 * Math.PI * 0.8 * (m.N / 10) : 2 * Math.PI * 1.2); updatePanel(); if (outSlider) outSlider.set(((((st.thM / m.N) / DEG) % 360) + 360) % 360); }
      const thM = st.thM, thOut = thM / N;
      const focus = st.show === "encoder" ? ["encM", "encO", "pcb", "flange"] : st.show === "gear" ? ["gear", "flange", "rotor"] : null;
      const op = (part, base = 1) => ({ alpha: (st.sel && st.sel !== part) || (focus && !focus.includes(part)) ? 0.3 * base : base });
      const sx = (part) => shiftOf(part);
      const vis = (part) => st.show !== "gear" || part === "gear" || part === "rotor";
      // housing: a see-through can (the internals are a schematic)
      // housing: a see-through can (the internals are a schematic); in an exploded view it would hide the parts
      if (vis("housing") && (st.explode < 0.25 || st.sel === "housing")) {
        g.cyl(W(Lo.bc, 0, 0), W(Lo.flange[0], 0, 0), 28.5 * MM, st.sel === "housing" ? C.sel : C.housing, { alpha: st.sel === "housing" ? 0.45 : 0.14 });
        // housing mount on the front: 6 × M3 on Ø50
        for (let k = 0; k < 6; k++) { const a = (k / 6) * 2 * Math.PI + Math.PI / 6; g.cyl(W(Lo.flange[0] - 0.3, 25 * Math.cos(a), 25 * Math.sin(a)), W(Lo.flange[0] + 0.05, 25 * Math.cos(a), 25 * Math.sin(a)), 1.4 * MM, C.chip, { alpha: 0.6 }); }
      }
      // back cover + connectors
      if (vis("cover")) { const d = sx("cover"), o = op("cover"); const col = st.sel === "cover" ? C.sel : C.housing;
        g.cyl(W(d, 0, 0), W(Lo.bc - 1.6 + d, 0, 0), 28.5 * MM, col, { alpha: o.alpha * (st.show === "parts" ? 0.9 : 0.35) });
        for (const [a, nm] of [[62, 1], [118, 2]]) { const r = 28.5, aa = a * DEG; g.box(W(4 + d, (r + 3) * Math.cos(aa), (r + 3) * Math.sin(aa)), Rx(aa), [6.5 * MM, 7 * MM, 10.5 * MM], C.xt, o); void nm; }
        g.box(W(3 + d, 30 * Math.cos(90 * DEG), 30 * Math.sin(90 * DEG)), Rx(90 * DEG), [3 * MM, 3 * MM, 5 * MM], "#f2f2f2", o);
        for (const [y, z] of [[18, 18], [-18, 18], [18, -18], [-18, -18]]) g.cyl(W(-0.05 + d, y, z), W(0.4 + d, y, z), 1.5 * MM, C.chip, o);
        if (st.show === "parts" || st.sel === "cover") g.label(W(4 + d, 0, 34), L("XT30 (2+2) ×2 · GH1.25", "XT30 (2+2) ×2 · GH1.25"), { small: true, anchor: "center", color: st.sel === "cover" ? C.sel : undefined });
      }
      // driver board with the 6 MOSFETs and the motor-side encoder chip
      if (vis("pcb")) { const d = sx("pcb"), o = op("pcb"); const x0 = Lo.pcb[0] + d, x1 = Lo.pcb[1] + d;
        g.cyl(W(x0, 0, 0), W(x1, 0, 0), 26 * MM, st.sel === "pcb" ? C.sel : C.pcb, o);
        for (let k = 0; k < 6; k++) { const a = (k / 6) * 2 * Math.PI + 0.3; g.box(W(x0 - 0.8, 17 * Math.cos(a), 17 * Math.sin(a)), Rx(a), [1.6 * MM, 5 * MM, 5 * MM], C.chip, o); }
        g.box(W(x0 - 0.6, 9, -6), Rx(0), [1.2 * MM, 6 * MM, 6 * MM], C.chip, o);
        const lit = st.show === "foc" || st.show === "thermal";
        if (lit) for (let k = 0; k < 3; k++) { const a = (k / 3) * 2 * Math.PI + 0.3; const I = phaseI[k]; if (Math.abs(I) > 0.05) g.sphere(W(x0 - 2.2, 17 * Math.cos(a), 17 * Math.sin(a)), 1.4 * MM, [C.phaseA, C.phaseB, C.phaseC][k], { alpha: clamp(Math.abs(I) / m.iDrive, 0.2, 1) }); }
      }
      // motor-side encoder: magnet on the shaft end + chip on the board
      if (vis("encM")) { const d = sx("encM"), o = op("encM", 1), sel = hl("encM");
        g.box(W(Lo.pcb[1] + sx("pcb") + 0.6, 0, 0), Rx(0), [1.0 * MM, 3.2 * MM, 3.2 * MM], sel ? C.enc : C.chip, o);
        const mx = Lo.encM + d;
        g.cyl(W(mx, 0, 0), W(mx + 1.5, 0, 0), 3 * MM, sel ? C.enc : C.iron, o);
        g.box(W(mx + 0.75, 1.5 * Math.cos(thM), 1.5 * Math.sin(thM)), Rx(thM), [1.6 * MM, 3 * MM, 6 * MM], C.magN, o);
        g.box(W(mx + 0.75, -1.5 * Math.cos(thM), -1.5 * Math.sin(thM)), Rx(thM), [1.6 * MM, 3 * MM, 6 * MM], C.magS, o);
      }
      // stator: 24 teeth with coils (phase colour in foc / heat colour in thermal)
      if (vis("stator")) { const d = sx("stator"), o = op("stator"), x0 = Lo.sta[0] + d, x1 = Lo.sta[1] + d;
        tube(g, x0, x1, 25.2, 2.4, st.sel === "stator" ? C.sel : C.iron, 36, o);
        const heat = st.show === "thermal" ? heatCol(curTemp()) : null;
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * 2 * Math.PI, ph = k % 3;
          g.box(W((x0 + x1) / 2, 20.5 * Math.cos(a), 20.5 * Math.sin(a)), Rx(a), [(x1 - x0) * MM, 7 * MM, 2.6 * MM], C.iron, o);
          let col = C.copper;
          if (st.show === "foc") { const I = phaseI[ph] * (Math.floor(k / 3) % 2 ? -1 : 1); col = I >= 0 ? [C.phaseA, C.phaseB, C.phaseC][ph] : [C.phaseA, C.phaseB, C.phaseC][ph]; }
          if (heat) col = heat;
          const foc = st.show === "foc", amp = foc ? clamp(Math.abs(phaseI[ph]) / Math.max(0.5, st.current), 0.25, 1) : 1;
          g.box(W((x0 + x1) / 2, 20.5 * Math.cos(a), 20.5 * Math.sin(a)), Rx(a), [(x1 - x0 + 2.4) * MM, 5 * MM, 4.6 * MM], col, { alpha: o.alpha * (foc ? amp : 1) });
        }
      }
      // rotor: 28 magnets, N and S alternating, turning with thM
      { const d = sx("rotor"), o = op("rotor"), x0 = Lo.sta[0] + d + 0.5, x1 = Lo.sta[1] + d - 0.5;
        g.cyl(W(x0, 0, 0), W(x1, 0, 0), 14.6 * MM, st.sel === "rotor" ? C.sel : C.iron, o);
        if (st.show === "gear") g.box(W(x1 + 0.3, 8 * Math.cos(thM), 8 * Math.sin(thM)), Rx(thM), [0.6 * MM, 14 * MM, 2 * MM], P.target, {});
        g.cyl(W(Lo.encM + sx("encM") + 1.5, 0, 0), W(Lo.gear0 + sx("gear") + 0.5, 0, 0), 2.2 * MM, C.steel, o); // shaft
        for (let k = 0; k < 28; k++) { const a = thM + (k / 28) * 2 * Math.PI; g.box(W((x0 + x1) / 2, 15.6 * Math.cos(a), 15.6 * Math.sin(a)), Rx(a), [(x1 - x0) * MM, 2 * MM, 2.9 * MM], k % 2 ? C.magS : C.magN, o); }
      }
      // planetary gear stage(s): sun on the rotor shaft, planets on the carrier, fixed ring
      { const d = sx("gear"), o = op("gear"), sel = st.sel === "gear";
        let wIn = thM; // angle of this stage's sun
        m.stages.forEach((ratio, si) => {
          const x0 = Lo.gear0 + d + si * (Lo.gearW + 1), x1 = x0 + Lo.gearW - 1.2;
          // ring radius 19 mm; sun S and ring R from the stage ratio 1 + R/S
          const Rr = 19, Sr = Rr / (ratio - 1), Pr = (Rr - Sr) / 2, carrierA = wIn / ratio;
          // planet spin (absolute): ω_p = ω_c − (ω_s − ω_c) S/P
          const planetA = carrierA - (wIn - carrierA) * (Sr / Pr);
          tube(g, x0, x1, Rr + 1.6, 2.6, sel ? C.sel : C.ring, 40, st.show === "gear" ? { alpha: 0.35 } : o);
          gearWheel(g, x0, x1, Sr, Math.max(6, Math.round(Sr * 2.4)), C.steel, wIn, 0, 0, o);
          for (let k = 0; k < 3; k++) { const a = carrierA + (k / 3) * 2 * Math.PI, cx = (Sr + Pr) * Math.cos(a), cz = (Sr + Pr) * Math.sin(a); gearWheel(g, x0, x1, Pr - 0.3, Math.max(8, Math.round(Pr * 2.4)), C.steel, planetA, cx, cz, o); }
          // carrier: a hub and three arms to the planet axles (it is the output of this stage)
          g.cyl(W(x1 + 0.2, 0, 0), W(x1 + 1.6, 0, 0), (Sr + 1.2) * MM, C.carrier, o);
          for (let k = 0; k < 3; k++) { const a = carrierA + (k / 3) * 2 * Math.PI, rr = Sr + Pr; g.box(W(x1 + 0.9, (rr / 2) * Math.cos(a), (rr / 2) * Math.sin(a)), Rx(a), [1.4 * MM, rr * MM, 3 * MM], C.carrier, o); g.cyl(W(x0 - 0.3, rr * Math.cos(a), rr * Math.sin(a)), W(x1 + 1.6, rr * Math.cos(a), rr * Math.sin(a)), 1.1 * MM, C.carrier, o); }
          if (st.show === "gear" && si === m.stages.length - 1) g.box(W(x1 + 1.8, (Sr + Pr) * 0.5 * Math.cos(carrierA), (Sr + Pr) * 0.5 * Math.sin(carrierA)), Rx(carrierA), [0.5 * MM, (Sr + Pr) * MM, 1.8 * MM], P.target, {});
          wIn = carrierA;
        });
      }
      // output-side encoder: a ring magnet that turns with the output, a sensor fixed to the housing
      if (vis("encO")) { const d = sx("encO"), o = op("encO"), sel = hl("encO"), x = Lo.encO + d;
        for (let k = 0; k < 8; k++) { const a = thOut + (k / 8) * 2 * Math.PI; g.box(W(x, 9 * Math.cos(a), 9 * Math.sin(a)), Rx(a), [1.2 * MM, 2.4 * MM, 6.4 * MM], k % 2 ? C.magS : C.magN, o); }
        g.box(W(x, 0, 13.5), Rx(Math.PI / 2), [1.4 * MM, 2.2 * MM, 4 * MM], sel ? C.enc : C.chip, o);
      }
      // output flange (the carrier's face): boss, 6 × M3 on Ø27, a marker line that turns with the output
      if (vis("flange")) { const d = sx("flange"), o = op("flange"), x0 = Lo.flange[0] + d, x1 = Lo.flange[1] + d;
        g.cyl(W(x0, 0, 0), W(x1, 0, 0), m.flangeR * MM, st.sel === "flange" ? C.sel : C.alu, st.show === "gear" ? { alpha: 0.3 } : o);
        for (let k = 0; k < 6; k++) { const a = thOut + (k / 6) * 2 * Math.PI; g.cyl(W(x1 - 0.4, 13.5 * Math.cos(a), 13.5 * Math.sin(a)), W(x1 + 0.05, 13.5 * Math.cos(a), 13.5 * Math.sin(a)), 1.3 * MM, C.chip, o); }
        g.cyl(W(x1 - 0.4, 0, 0), W(x1 + 0.05, 0, 0), 4.75 * MM, C.chip, o);
        g.box(W(x1 + 0.1, 0.5 * (m.flangeR + 6) * Math.cos(thOut), 0.5 * (m.flangeR + 6) * Math.sin(thOut)), Rx(thOut), [0.4 * MM, (m.flangeR - 6) * MM, 1.6 * MM], P.target, { ...o });
        if (st.encOnly && st.show === "encoder") for (let k = 0; k < N; k++) { const a = thOut + (k / N) * 2 * Math.PI; g.sphere(W(x1 + 0.6, (m.flangeR - 2) * Math.cos(a), (m.flangeR - 2) * Math.sin(a)), 1.0 * MM, P.target, { alpha: k ? 0.45 : 1, onTop: true }); }
      }
      // labels
      if (st.show === "parts") {
        const lab = (part, x, y, z, text) => g.label(W(x + sx(part), y, z), text, { small: true, color: st.sel === part ? C.sel : undefined, bg: st.sel === part });
        lab("pcb", Lo.pcb[0], 0, -30, L("driver board", "驱动板"));
        lab("stator", (Lo.sta[0] + Lo.sta[1]) / 2, 0, 31, L("stator + coils", "定子 + 线圈"));
        lab("rotor", (Lo.sta[0] + Lo.sta[1]) / 2, 0, -22, L("rotor, 28 magnets", "转子，28 块磁钢"));
        lab("gear", Lo.gear0 + 3, 0, -26, L("planetary gear", "行星齿轮"));
        lab("encO", Lo.encO, 0, 16, L("output encoder", "输出端编码器"));
        lab("encM", Lo.encM, 0, 12, L("motor encoder", "电机端编码器"));
        lab("flange", Lo.flange[1], 0, -22, L("output flange", "输出法兰"));
      } else if (st.show === "encoder") {
        g.label(W(Lo.encM + sx("encM"), 0, 10), L(`motor side: ${fx((((thM / DEG) % 360) + 360) % 360, 0)}°`, `电机端：${fx((((thM / DEG) % 360) + 360) % 360, 0)}°`), { color: C.enc, bg: true });
        g.label(W(Lo.flange[1], 0, m.flangeR + 6), L(`output: ${fx((((thOut / DEG) % 360) + 360) % 360, 1)}°`, `输出端：${fx((((thOut / DEG) % 360) + 360) % 360, 1)}°`), { color: C.enc, bg: true });
      } else if (st.show === "thermal") {
        g.label(W((Lo.sta[0] + Lo.sta[1]) / 2 + sx("stator"), 0, -33), L(`coil ${fx(curTemp(), 0)} °C`, `线圈 ${fx(curTemp(), 0)} °C`), { bg: true, color: heatCol(curTemp()).map((v) => v * 0.8) });
      } else if (st.show === "gear") {
        g.label(W(Lo.sta[1] + sx("rotor"), 0, 20), L(`rotor: ${fx(thM / (2 * Math.PI), 2)} turns`, `转子：${fx(thM / (2 * Math.PI), 2)} 圈`), { small: true, bg: true });
        g.label(W(Lo.gearEnd + sx("gear") + 2, 0, -24), L(`output (carrier): ${fx(thOut / (2 * Math.PI), 3)} turns`, `输出（行星架）：${fx(thOut / (2 * Math.PI), 3)} 圈`), { small: true, bg: true });
      }
    }

    // ---------------------------------------------------------- the 2-D panel (FOC, gearing, thermal)
    const svg = s("svg", { class: "viz-svg" });
    panel.append(svg);
    const pc = () => ({ fg: cssv("--fg"), fg2: cssv("--fg-2"), muted: cssv("--muted"), border: cssv("--border-2"), A: C.phaseA, B: C.phaseB, Cc: C.phaseC, torque: P.torque, red: cssv("--v4"), blue: cssv("--v1") });
    const T = (x, y, t, o = {}) => s("text", { x, y, "font-size": o.size || 12, fill: o.fill, "font-weight": o.w ?? 600, "text-anchor": o.anchor || "start" }, t);
    const Ln = (x1, y1, x2, y2, c, w = 1.4, ex = {}) => s("line", { x1, y1, x2, y2, stroke: c, "stroke-width": w, ...ex });
    const Ar = (x1, y1, x2, y2, c, w = 2.2) => s("path", { d: Viz.util.arrowPath(x1, y1, x2, y2, 8), stroke: c, "stroke-width": w, fill: "none", "stroke-linecap": "round" });
    const panelW = () => clamp(Math.round(panel.clientWidth || 320), 280, 520);
    function curTemp() { const th = thermalRun(M(), st.current); let best = th.pts[0]; for (const q of th.pts) if (q[0] <= st.tCur) best = q; return best[1]; }
    function heatCol(Tw) { const u = clamp((Tw - 25) / 100, 0, 1); const a = [0.75, 0.48, 0.23], b = [0.85, 0.1, 0.05]; return a.map((v, i) => v + (b[i] - v) * u); }
    function updatePanel() {
      const m = M(), k = Kt(m), Wp = panelW(), c = pc();
      if (st.show === "foc") {
        // electrical angle of the rotor and the current vector γ ahead of its d axis
        const thE = m.p * st.thM, I = st.current, gm = st.gamma * DEG, id = I * Math.cos(gm), iq = I * Math.sin(gm);
        const ang = thE + gm; // current vector angle in the stator frame (α axis = phase A)
        const ia = I * Math.cos(ang), ib = I * Math.cos(ang - (2 * Math.PI) / 3), ic = I * Math.cos(ang + (2 * Math.PI) / 3);
        phaseI = [ia, ib, ic];
        const ial = ia, ibe = (ia + 2 * ib) / Math.sqrt(3); // Clarke (amplitude invariant)
        const R = Math.min(96, Wp / 2 - 34), cx = Wp / 2, cy = R + 34, sc = (0.85 * R) / Math.max(1, I), Hh = cy + R + 140;
        svg.setAttribute("viewBox", `0 0 ${Wp} ${Hh}`); svg.replaceChildren();
        svg.append(T(4, 14, L("current vector in the stator plane (electrical angles)", "定子平面里的电流矢量（电角度）"), { fill: c.muted, size: 11.5 }));
        // a, b, c axes
        [[0, "a", c.A], [120, "b", c.B], [240, "c", c.Cc]].forEach(([a, nm, col]) => { const x = cx + R * Math.cos(a * DEG), y = cy - R * Math.sin(a * DEG); svg.append(Ln(cx, cy, x, y, col, 1, { "stroke-dasharray": "3 3" }), T(x + (a === 0 ? 4 : -4), y + (a === 0 ? 4 : a === 120 ? -4 : 12), nm, { fill: col, anchor: a === 0 ? "start" : "end" })); });
        // phase current components along their axes
        [[0, ia, c.A], [120, ib, c.B], [240, ic, c.Cc]].forEach(([a, v, col]) => { const x = cx + v * sc * Math.cos(a * DEG), y = cy - v * sc * Math.sin(a * DEG); if (Math.abs(v) > 0.02) svg.append(Ar(cx, cy, x, y, col, 2)); });
        // d and q axes of the rotor
        const dx = Math.cos(thE), dy = Math.sin(thE);
        svg.append(Ln(cx - dx * R, cy + dy * R, cx + dx * R, cy - dy * R, C.magN, 1.2), T(cx + dx * (R + 10), cy - dy * (R + 10) + 4, "d", { fill: C.magN, anchor: "middle", size: 13 }));
        svg.append(Ln(cx + dy * R, cy + dx * R, cx - dy * R, cy - dx * R, P.torque, 1.2), T(cx - dy * (R + 10), cy - dx * (R + 10) + 4, "q", { fill: P.torque, anchor: "middle", size: 13 }));
        // the current vector and its d / q parts
        const vx = cx + I * sc * Math.cos(ang), vy = cy - I * sc * Math.sin(ang);
        svg.append(Ar(cx, cy, vx, vy, c.fg, 3));
        svg.append(Ln(vx, vy, cx + id * sc * dx, cy - id * sc * dy, c.muted, 1, { "stroke-dasharray": "2 3" }));
        svg.append(T(cx + 0.55 * I * sc * Math.cos(ang) + 10 * Math.sin(ang), cy - 0.55 * I * sc * Math.sin(ang) + 10 * Math.cos(ang) + 4, "$i_s$", { fill: c.fg, size: 13, anchor: "middle" }));
        // phase currents over one electrical turn, with the present angle
        const y0 = cy + R + 78, hh = 32, x0 = 30, x1 = Wp - 8, X = (a) => x0 + (a / (2 * Math.PI)) * (x1 - x0), Y = (v) => y0 - (v / Math.max(1, I)) * hh;
        svg.append(Ln(x0, y0, x1, y0, c.border, 1), T(4, y0 - hh - 10, L(`$i_a, i_b, i_c$ over one electrical turn (peak ${fx(I, 2)} A)`, `一个电周期内的 $i_a, i_b, i_c$（峰值 ${fx(I, 2)} A）`), { fill: c.muted, size: 11.5 }));
        [[0, c.A], [-2 * Math.PI / 3, c.B], [2 * Math.PI / 3, c.Cc]].forEach(([sh, col]) => { let d = ""; for (let j = 0; j <= 60; j++) { const a = (j / 60) * 2 * Math.PI; d += (j ? "L" : "M") + X(a).toFixed(1) + "," + Y(I * Math.cos(a + gm + sh)).toFixed(1); } svg.append(s("path", { d, stroke: col, "stroke-width": 1.8, fill: "none" })); });
        const thw = ((thE % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        svg.append(Ln(X(thw), y0 - hh - 2, X(thw), y0 + hh + 2, c.fg, 1.2));
        svg.append(T(x0, y0 + hh + 18, L(`$\\theta_e$ = ${fx(thw / DEG, 0)}° = 14 × ${fx(((((st.thM / DEG) % 360) + 360) % 360), 1)}° of the rotor`, `$\\theta_e$ = ${fx(thw / DEG, 0)}° = 14 × 转子的 ${fx(((((st.thM / DEG) % 360) + 360) % 360), 1)}°`), { fill: c.fg2, size: 11.5 }));
        const tau = k * iq, Pcu = 1.5 * m.R * (id * id + iq * iq);
        setStatus(st.gamma === 90 ? L(`field 90° (electrical) ahead of the magnets: all ${fx(I, 1)} A make torque, $\\tau$ = ${fx(tau, 2)} N·m`, `磁场超前磁钢 90°（电角度）：${fx(I, 1)} A 全部产生力矩，$\\tau$ = ${fx(tau, 2)} N·m`) : L(`field ${fx(st.gamma, 0)}° ahead: only $i_q$ = ${fx(iq, 2)} A makes torque, $i_d$ = ${fx(id, 2)} A only heats`, `磁场超前 ${fx(st.gamma, 0)}°：只有 $i_q$ = ${fx(iq, 2)} A 产生力矩，$i_d$ = ${fx(id, 2)} A 只发热`), st.gamma === 90 ? "ok" : "warn");
        say([
          `${L("Clarke", "Clarke 变换")}: $i_\\alpha = i_a$ = ${fx(ial, 2)} A, $i_\\beta = (i_a + 2 i_b)/\\sqrt{3}$ = ${fx(ibe, 2)} A · ${L("Park", "Park 变换")}: $i_d = i_\\alpha \\cos\\theta_e + i_\\beta \\sin\\theta_e$ = ${fx(id, 2)} A, $i_q = -i_\\alpha \\sin\\theta_e + i_\\beta \\cos\\theta_e$ = ${fx(iq, 2)} A`,
          L(`torque at the output $\\tau = K_t i_q$ = ${fx(k, 3)} × ${fx(iq, 2)} = ${fx(tau, 2)} N·m ($K_t = \\tfrac{3}{2} p \\psi N$ = 1.5 × 14 × ${m.psi} × ${m.N}, ideal; rated ${m.rated}, peak ${m.peak} N·m)`, `输出力矩 $\\tau = K_t i_q$ = ${fx(k, 3)} × ${fx(iq, 2)} = ${fx(tau, 2)} N·m（$K_t = \\tfrac{3}{2} p \\psi N$ = 1.5 × 14 × ${m.psi} × ${m.N}，理想值；额定 ${m.rated}，峰值 ${m.peak} N·m）`),
          L(`copper loss $P = \\tfrac{3}{2} R (i_d^2 + i_q^2)$ = 1.5 × ${m.R} × ${fx(I * I, 2)} = ${fx(Pcu, 1)} W — heat whether or not it makes torque`, `铜损 $P = \\tfrac{3}{2} R (i_d^2 + i_q^2)$ = 1.5 × ${m.R} × ${fx(I * I, 2)} = ${fx(Pcu, 1)} W——不管有没有产生力矩，都会发热`),
        ]);
        legend([[C.phaseA, L("phase a", "a 相")], [C.phaseB, L("phase b", "b 相")], [C.phaseC, L("phase c", "c 相")], [C.magN, L("rotor $d$ axis (a north magnet)", "转子 $d$ 轴（一块 N 极磁钢）")], [P.torque, L("$q$ axis / stator field", "$q$ 轴 / 定子磁场")]]);
        capSet(L(`Do: press play, move the current and the current angle. Notice: the three phase currents are sinusoids of the rotor's electrical angle; Clarke and Park turn them into two steady numbers $i_d$, $i_q$; torque needs the field 90° (electrical) ahead of the magnets, so FOC keeps $i_d = 0$ and $\\tau = K_t i_q$. Inside of the motor: schematic.`, `操作：按播放，拖动电流和电流角。注意：三相电流是转子电角度的正弦函数；Clarke 和 Park 变换把它们变成两个恒定的数 $i_d$、$i_q$；要产生力矩，磁场必须超前磁钢 90°（电角度），所以 FOC 让 $i_d = 0$，$\\tau = K_t i_q$。电机内部为示意图。`));
      } else if (st.show === "gear") {
        phaseI = [0, 0, 0];
        const N = m.N, Jr = m.Jr, tauF = 0.005, lever = 0.3;
        const rows = [[10, L("10:1 (DM-J4310)", "10:1（DM-J4310）")], [40, L("40:1 (DM-J4340P)", "40:1（DM-J4340P）")], [100, L("100:1 (a servo)", "100:1（舵机）")]];
        const Hh = 70 + rows.length * 64, Wq = Wp;
        svg.setAttribute("viewBox", `0 0 ${Wq} ${Hh}`); svg.replaceChildren();
        svg.append(T(4, 14, L(`same rotor (${MODELS[st.model].name}, $J_m$ = ${Jr.toExponential(1)} kg·m²), three ratios`, `同一个转子（${MODELS[st.model].name}，$J_m$ = ${Jr.toExponential(1)} kg·m²），三种减速比`), { fill: c.muted, size: 11.5 }));
        const maxJ = 100 * 100 * Jr, x0 = 110, x1 = Wq - 70;
        rows.forEach(([n, name], i) => {
          const y = 40 + i * 64, J = n * n * Jr, tb = n * tauF, F = tb / lever;
          const wJ = Math.max(2, ((x1 - x0) * J) / maxJ), wF = Math.max(2, ((x1 - x0) * F) / ((100 * tauF) / lever));
          svg.append(T(4, y + 12, name, { fill: n === N ? c.fg : c.fg2, size: 12, w: n === N ? 700 : 500 }));
          svg.append(s("rect", { x: x0, y: y + 2, width: wJ, height: 12, rx: 2, fill: c.blue, opacity: n === N ? 1 : 0.55 }), T(x0 + wJ + 4, y + 12, `${fx(J * 1000, J < 0.01 ? 1 : 0)} g·m²`, { fill: c.fg2, size: 11.5 }));
          svg.append(s("rect", { x: x0, y: y + 22, width: wF, height: 12, rx: 2, fill: c.red, opacity: n === N ? 1 : 0.55 }), T(x0 + wF + 4, y + 32, `${fx(F, 2)} N`, { fill: c.fg2, size: 11.5 }));
        });
        svg.append(T(4, Hh - 8, L("blue: reflected inertia $N^2 J_m$ · red: force at 0.3 m to back-drive, $N \\tau_f / 0.3$", "蓝：折算惯量 $N^2 J_m$ · 红：在 0.3 m 处反向驱动所需的力 $N \\tau_f / 0.3$"), { fill: c.muted, size: 11 }));
        const wNoLoad = (m.rpmMax * N * 2 * Math.PI) / 60, emf = Math.sqrt(3) * m.psi * m.p * wNoLoad;
        setStatus(L(`the rotor turns ${N} times for one output turn: ${N}× the torque, 1/${N} the speed, ${N * N}× the inertia`, `输出转一圈，转子转 ${N} 圈：力矩 ${N} 倍，速度 1/${N}，惯量 ${N * N} 倍`), "info");
        say([
          L(`torque: at $i_q$ = ${fx(st.current, 2)} A the rotor makes $\\tau_m = \\tfrac{3}{2} p \\psi i_q$ = ${fx(Kt(m) / N * st.current, 3)} N·m, the output $\\tau = N \\tau_m$ = ${fx(Kt(m) * st.current, 2)} N·m (ideal, gear losses not included; rated ${m.rated}, peak ${m.peak} N·m)`, `力矩：$i_q$ = ${fx(st.current, 2)} A 时转子产生 $\\tau_m = \\tfrac{3}{2} p \\psi i_q$ = ${fx(Kt(m) / N * st.current, 3)} N·m，输出 $\\tau = N \\tau_m$ = ${fx(Kt(m) * st.current, 2)} N·m（理想值，未计齿轮损耗；额定 ${m.rated}，峰值 ${m.peak} N·m）`),
          L(`speed: no-load ${m.rpmMax} rpm at the output = ${m.rpmMax * N} rpm at the rotor; there the back-EMF $\\sqrt{3}\\,\\psi\\, p\\, \\omega_m$ = ${fx(emf, 1)} V reaches the 24 V bus — that is the speed limit`, `速度：输出空载 ${m.rpmMax} rpm = 转子 ${m.rpmMax * N} rpm；此时反电动势 $\\sqrt{3}\\,\\psi\\, p\\, \\omega_m$ = ${fx(emf, 1)} V，已到 24 V 母线——这就是速度上限`),
          L(`reflected inertia: $N^2 J_m$ = ${N}² × ${Jr.toExponential(1)} = ${fx(N * N * Jr, 4)} kg·m² at the output — compare the B601 forearm + wrist + gripper about J3, 0.26 kg·m²`, `折算惯量：$N^2 J_m$ = ${N}² × ${Jr.toExponential(1)} = ${fx(N * N * Jr, 4)} kg·m²——对比 B601 小臂 + 手腕 + 夹爪绕 J3 的 0.26 kg·m²`),
          L(`back-driving: friction at the rotor $\\tau_f$ is multiplied by $N$ at the output (here $\\tau_f$ = 5 mN·m, illustrative); a low ratio lets the joint feel and pass on force — that is what force control needs`, `反向驱动：转子上的摩擦 $\\tau_f$ 在输出端被放大 $N$ 倍（这里 $\\tau_f$ = 5 mN·m，示意值）；减速比低，关节才能“感到”并传递力——力控正需要这一点`),
        ]);
        legend([[C.steel, L("sun (on the rotor) and planets", "太阳轮（在转子上）与行星轮")], [C.ring, L("ring gear (fixed in the housing)", "内齿圈（固定在外壳上）")], [C.carrier, L("carrier = output", "行星架 = 输出")], [P.target, L("markers on rotor and output", "转子与输出上的标记")]]);
        capSet(L(`Do: press play and count: the sun turns ${N} times while the output marker turns once. Notice: the gear multiplies torque by $N$ but also the rotor's inertia by $N^2$ and its friction by $N$, so a 100:1 servo feels stiff when you push it and a 10:1 or 40:1 quasi-direct drive can be back-driven by hand. Gear stages: schematic.`, `操作：按播放，数一数：输出标记转一圈，太阳轮转 ${N} 圈。注意：齿轮把力矩放大 $N$ 倍，同时也把转子惯量放大 $N^2$ 倍、摩擦放大 $N$ 倍，所以 100:1 的舵机推起来很“死”，10:1 或 40:1 的准直驱可以用手反推。齿轮级为示意图。`));
      } else if (st.show === "thermal") {
        phaseI = [0, 0, 0];
        const runs = [[st.current, c.red, 2.4], [m.iRated, c.blue, 1.2], [m.iPeak, c.muted, 1.2]].map(([i, col, w]) => ({ i, col, w, r: thermalRun(m, i) }));
        const Hh = 250, x0 = 40, x1 = Wp - 10, y0 = 24, y1 = 200, tMax = 3600, TM = 160;
        const X = (t) => x0 + (t / tMax) * (x1 - x0), Y = (Tc) => y1 - ((clamp(Tc, 20, TM) - 20) / (TM - 20)) * (y1 - y0);
        svg.setAttribute("viewBox", `0 0 ${Wp} ${Hh}`); svg.replaceChildren();
        svg.append(s("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: "none", stroke: c.border }));
        for (const Tc of [25, 60, 100, 120, 160]) svg.append(Ln(x0, Y(Tc), x1, Y(Tc), Tc === 100 || Tc === 120 ? c.red : c.border, Tc === 100 || Tc === 120 ? 1.2 : 0.8, { "stroke-dasharray": Tc === 100 || Tc === 120 ? "5 4" : "2 4" }), T(x0 - 4, Y(Tc) + 4, String(Tc), { fill: c.muted, size: 10.5, anchor: "end", w: 400 }));
        svg.append(T(x1 - 2, Y(100) - 4, L("100 °C: recommended coil limit", "100 °C：建议线圈上限"), { fill: c.red, size: 11, anchor: "end" }), T(x1 - 2, Y(120) - 4, L("120 °C: driver protection", "120 °C：驱动保护"), { fill: c.red, size: 11, anchor: "end" }));
        for (let t = 0; t <= 60; t += 10) svg.append(T(X(t * 60), y1 + 15, String(t), { fill: c.muted, size: 10.5, anchor: "middle", w: 400 }));
        svg.append(T((x0 + x1) / 2, y1 + 32, L("time (min)", "时间（min）"), { fill: c.muted, size: 11, anchor: "middle" }), T(4, 14, L("coil temperature (°C)", "线圈温度（°C）"), { fill: c.muted, size: 11.5 }));
        // each curve stops where it leaves the axis (TM) and ends in an arrowhead there, instead of running flat along the top
        for (const r of runs.slice().reverse()) {
          const pts = [];
          let out = null;
          for (const q of r.r.pts) {
            if (q[1] <= TM) { pts.push([X(q[0]), Y(q[1])]); continue; }
            const pv = pts.length ? r.r.pts[pts.length - 1] : q, f = pv === q ? 0 : (TM - pv[1]) / (q[1] - pv[1]);
            out = [X(pv[0] + f * (q[0] - pv[0])), Y(TM)]; pts.push(out); break;
          }
          svg.append(s("path", { d: pts.map((q, j) => `${j ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(""), stroke: r.col, "stroke-width": r.w, fill: "none", "stroke-dasharray": r === runs[0] ? null : "5 4" }));
          if (out) svg.append(s("path", { d: `M${(out[0] - 4.5).toFixed(1)},${(out[1] + 3).toFixed(1)} L${out[0].toFixed(1)},${(out[1] - 5).toFixed(1)} L${(out[0] + 4.5).toFixed(1)},${(out[1] + 3).toFixed(1)} Z`, fill: r.col, stroke: "none" }));
        }
        svg.append(Ln(X(st.tCur), y0, X(st.tCur), y1, c.fg, 1));
        const r0 = runs[0].r, Tnow = curTemp(), Pcu = 1.5 * m.R * st.current * st.current, k = Kt(m), Tss = steadyT(m, st.current);
        const t100 = r0.t100;
        setStatus(t100 != null ? L(`${fx(st.current, 1)} A: the coil passes 100 °C after ${t100 < 120 ? fx(t100, 0) + " s" : fx(t100 / 60, 1) + " min"} — that much current is for short bursts only`, `${fx(st.current, 1)} A：${t100 < 120 ? fx(t100, 0) + " s" : fx(t100 / 60, 1) + " min"} 后线圈超过 100 °C——这么大的电流只能短时用`) : Tss > 100 ? L(`${fx(st.current, 1)} A: the coil would end near ${Number.isFinite(Tss) ? fx(Tss, 0) : "∞"} °C after more than an hour — too much for continuous use`, `${fx(st.current, 1)} A：一小时以后线圈会到约 ${Number.isFinite(Tss) ? fx(Tss, 0) : "∞"} °C——不适合连续运行`) : L(`${fx(st.current, 1)} A can run continuously: the coil settles near ${fx(Tss, 0)} °C`, `${fx(st.current, 1)} A 可以长时间运行：线圈最终稳定在约 ${fx(Tss, 0)} °C`), t100 != null ? (t100 < 300 ? "bad" : "warn") : Tss > 100 ? "warn" : "ok");
        say([
          L(`$i_q$ = ${fx(st.current, 2)} A → $\\tau = K_t i_q$ = ${fx(k * st.current, 2)} N·m; copper loss $\\tfrac{3}{2} R i_q^2$ = 1.5 × ${m.R} × ${fx(st.current, 2)}² = ${fx(Pcu, 1)} W at 25 °C (R grows 0.39 %/K as the copper warms)`, `$i_q$ = ${fx(st.current, 2)} A → $\\tau = K_t i_q$ = ${fx(k * st.current, 2)} N·m；铜损 $\\tfrac{3}{2} R i_q^2$ = 1.5 × ${m.R} × ${fx(st.current, 2)}² = ${fx(Pcu, 1)} W（25 °C；铜线变热后电阻每度增加 0.39 %）`),
          L(`at ${fx(st.tCur / 60, 1)} min: coil ${fx(Tnow, 0)} °C · twice the torque → 4 × the heat: rated ${m.iRated} A (blue) vs peak ${m.iPeak} A (grey), from the manual`, `${fx(st.tCur / 60, 1)} min 时：线圈 ${fx(Tnow, 0)} °C · 力矩翻倍 → 发热 ×4：手册的额定 ${m.iRated} A（蓝）与峰值 ${m.iPeak} A（灰）`),
          L(`illustrative thermal model (no source gives thermal data): coil 40 J/K, 1 K/W to the housing; housing ${fx((m.mass / 1000) * THERM.cHousing, 0)} J/K, ${fx(Rha(m), 1)} K/W to air at 25 °C, chosen so the rated ${m.iRated} A settles at 90 °C`, `示意热模型（没有资料给出热参数）：线圈 40 J/K，到外壳 1 K/W；外壳 ${fx((m.mass / 1000) * THERM.cHousing, 0)} J/K，到 25 °C 空气 ${fx(Rha(m), 1)} K/W——取值使额定 ${m.iRated} A 稳定在 90 °C`),
        ]);
        legend([[c.red, L("coil temperature at the chosen current", "所选电流下的线圈温度")], [c.blue, L("at rated current", "额定电流下")], [c.muted, L("at peak current", "峰值电流下")]]);
        capSet(L(`Do: move the current, press “run the clock” (one hour in one minute). Notice: heat grows with the square of the current, so the peak torque can only be held for tens of seconds to minutes while the rated torque can be held for long; the driver leaves enabled mode when it overheats.`, `操作：拖动电流，按“时钟”让时间快进（一分钟走完一小时）。注意：发热与电流平方成正比，所以峰值力矩只能维持几十秒到几分钟，额定力矩可以长时间维持；过热时驱动会退出使能模式。`));
      } else {
        phaseI = [0, 0, 0];
        svg.replaceChildren(); svg.setAttribute("viewBox", "0 0 10 1");
        if (st.show === "encoder") {
          const N = m.N, thO = (((st.thM / N / DEG) % 360) + 360) % 360, thMw = (((st.thM / DEG) % 360) + 360) % 360, turn = Math.floor((((st.thM / (2 * Math.PI)) % N) + N) % N) + 1;
          setStatus(st.encOnly ? L(`motor encoder only: after power-up the output could be at any of ${N} angles ${fx(360 / N, 1)}° apart`, `只有电机端编码器：上电后输出可能在 ${N} 个角度中的任何一个，相隔 ${fx(360 / N, 1)}°`) : L(`two encoders: rotor ${fx(thMw, 0)}° (turn ${turn} of ${N}) and output ${fx(thO, 1)}°`, `两个编码器：转子 ${fx(thMw, 0)}°（第 ${turn}/${N} 圈），输出 ${fx(thO, 1)}°`), st.encOnly ? "warn" : "ok");
          say([
            L(`motor side: 14 bits per rotor turn → ${fx(360 / 16384, 3)}° of the rotor, ${fx(14 * 360 / 16384, 2)}° electrical — FOC needs $\\theta_e = 14\\,\\theta_m$ to commutate`, `电机端：每圈转子 14 位 → 转子 ${fx(360 / 16384, 3)}°，电角度 ${fx(14 * 360 / 16384, 2)}°——FOC 换相需要 $\\theta_e = 14\\,\\theta_m$`),
            L(`output side: 14 bits per output turn → ${fx(360 / 16384, 3)}° of the joint, absolute over one turn — known at power-up and measured after the gears (backlash included)`, `输出端：每圈输出 14 位 → 关节 ${fx(360 / 16384, 3)}°，一圈内绝对——上电即知，而且是在齿轮之后测的（包含回差）`),
            L(`the rotor alone would give the joint angle ${N}× finer (${fx(360 / 16384 / N, 4)}°) but only up to which of the ${N} rotor turns it is in`, `只用转子编码器，关节角分辨率细 ${N} 倍（${fx(360 / 16384 / N, 4)}°），却不知道是 ${N} 圈中的哪一圈`),
          ]);
          legend([[C.enc, L("encoder sensors", "编码器芯片")], [C.magN, L("magnet north", "磁钢 N 极")], [C.magS, L("magnet south", "磁钢 S 极")], [P.target, L("output marker", "输出标记")]]);
          capSet(L(`Do: press play, then switch to “motor encoder only”. Notice: the rotor encoder wraps ${N} times per joint turn, so alone it cannot tell the joint angle after power-up (pink dots: all ${N} candidates); the output encoder reads the joint directly. Positions inside: schematic (the manuals state two 14-bit single-turn magnetic encoders).`, `操作：按播放，再切到“只有电机端编码器”。注意：关节转一圈，转子编码器绕了 ${N} 圈，所以单靠它上电后无法知道关节角（粉点：全部 ${N} 个可能位置）；输出端编码器直接读关节角。内部位置为示意（手册说明有两个 14 位单圈磁编码器）。`));
        } else {
          const part = st.sel, info = part ? PART_INFO()[part] : null;
          setStatus(part ? (PARTS().find((x) => x[0] === part) || [0, ""])[1] : L(`${m.name}: Ø57 × ${fx(m.len, 1)} mm, ≈ ${m.mass} g — tap a part name below`, `${m.name}：Ø57 × ${fx(m.len, 1)} mm，约 ${m.mass} g——点下面的零件名`), "info");
          say([
            info ? info[0] : L(`From the back: cover with connectors → driver board → motor encoder → stator and rotor → planetary gear (ratio ${m.N}) → output encoder → output flange. Outside dimensions from the official STEP; inside: schematic.`, `从后往前：带接口的后盖 → 驱动板 → 电机端编码器 → 定子与转子 → 行星减速器（减速比 ${m.N}）→ 输出端编码器 → 输出法兰。外形尺寸取自官方 STEP；内部为示意。`),
            info ? L(`source: ${info[1]}`, `来源：${info[1]}`) : L(`${m.name}: rated ${m.rated} N·m / peak ${m.peak} N·m, ${m.N}:1, 14 pole pairs, 24 V (manual)`, `${m.name}：额定 ${m.rated} N·m / 峰值 ${m.peak} N·m，${m.N}:1，14 对极，24 V（手册）`),
          ]);
          legend([[C.copper, L("copper coils", "铜线圈")], [C.magN, L("magnet N", "磁钢 N")], [C.magS, L("magnet S", "磁钢 S")], [C.pcb, L("driver board", "驱动板")], [C.ring, L("ring gear", "内齿圈")], [C.carrier, L("carrier (output)", "行星架（输出）")], [C.xt, "XT30 (2+2)"]]);
          capSet(L("Do: drag to orbit, move “explode”, tap a part name. Notice: the motor, its gearbox, both encoders and its driver are one unit, so a single cable brings power and CAN in and passes them on. Outside from the official STEP; the inside is a schematic (the manuals show no cross-section).", "操作：拖动旋转视角，拖“爆炸”滑块，点零件名。注意：电机、减速器、两个编码器和驱动器是一个整体，所以一根线就把电源和 CAN 接进来并传下去。外形取自官方 STEP；内部为示意图（手册没有剖面图）。"));
        }
      }
    }

    // ---------------------------------------------------------- controls
    let partChips = null, outSlider = null;
    function controls() {
      ctrls.replaceChildren();
      ctrls.append(seg([["parts", L("parts", "零件")], ["foc", "FOC"], ["gear", L("gear", "减速")], ["encoder", L("encoders", "编码器")], ["thermal", L("heat", "发热")]], st.show, (v) => { st.show = v; st.sel = null; st.explode = EXPLODE[v]; view.setView({ ...CAM[v], target: [M().len * 0.5 * MM, 0, ZC], ...(cfg.view || {}) }, true); panel.style.display = ["foc", "gear", "thermal"].includes(v) ? "" : "none"; controls(); updatePanel(); view.redraw(); }));
      ctrls.append(seg([["4310", "DM-J4310"], ["4340P", "DM-J4340P"]], st.model, (v) => { st.model = v; st.current = Math.min(st.current, M().iDrive); view.setView({ target: [M().len * 0.5 * MM, 0, ZC] }); controls(); updatePanel(); view.redraw(); }));
      if (st.show !== "parts" && st.show !== "thermal") { const b = btn(st.play ? "❚❚ " + L("pause", "暂停") : "▶ " + L("play", "播放"), () => { st.play = !st.play; view.animate(st.play); b.textContent = st.play ? "❚❚ " + L("pause", "暂停") : "▶ " + L("play", "播放"); }, "primary"); ctrls.append(b); }
      if (st.show === "thermal") { const b = btn("▶ " + L("run the clock ×60", "时钟 ×60"), () => { if (tRun) { tRun = false; b.textContent = "▶ " + L("run the clock ×60", "时钟 ×60"); return; } if (st.tCur >= 3600) st.tCur = 0; tRun = true; b.textContent = "❚❚ " + L("pause", "暂停"); clock(b); }, "primary"); ctrls.append(b); }
      ctrls.append(slider(L("explode", "爆炸"), { min: 0, max: 1, value: st.explode, step: 0.01 }, (v) => { st.explode = v; view.redraw(); }));
      if (st.show === "encoder" || st.show === "gear") { const N = M().N; const sl = slider(L("turn the output by hand (°)", "用手转输出端（°）"), { min: 0, max: 360, value: ((((st.thM / N) / DEG) % 360) + 360) % 360, step: 0.5 }, (v) => { st.thM = v * DEG * N; updatePanel(); view.redraw(); }); outSlider = sl; ctrls.append(sl); }
      if (st.show === "foc" || st.show === "thermal" || st.show === "gear") ctrls.append(slider(L(`current $i_q$ (A) — rated ${M().iRated}, peak ${M().iPeak}, drive max ${M().iDrive}`, `电流 $i_q$（A）——额定 ${M().iRated}，峰值 ${M().iPeak}，驱动最大 ${M().iDrive}`), { min: 0, max: M().iDrive, value: st.current, step: 0.05 }, (v) => { st.current = v; updatePanel(); view.redraw(); }));
      if (st.show === "foc") ctrls.append(slider(L("current angle ahead of the rotor (° electrical)", "电流超前转子的角度（电角度 °）"), { min: 0, max: 180, value: st.gamma, step: 1 }, (v) => { st.gamma = v; updatePanel(); view.redraw(); }));
      if (st.show === "thermal") ctrls.append(slider(L("time (min)", "时间（min）"), { min: 0, max: 60, value: st.tCur / 60, step: 0.1 }, (v) => { st.tCur = v * 60; updatePanel(); view.redraw(); }));
      if (st.show === "encoder") { const b = btn("", () => { st.encOnly = !st.encOnly; b.classList.toggle("on", st.encOnly); updatePanel(); view.redraw(); }, "r3-toggle" + (st.encOnly ? " on" : "")); b.textContent = L("motor encoder only (after power-up)", "只有电机端编码器（上电后）"); ctrls.append(b); }
      if (st.show === "parts") {
        partChips = h("div", { style: "display:flex;flex-wrap:wrap;gap:6px;flex:1 1 100%" });
        for (const [id, name] of PARTS()) partChips.append(btn(name, () => { st.sel = st.sel === id ? null : id; controls(); updatePanel(); view.redraw(); }, "r3-toggle" + (st.sel === id ? " on" : "")));
        ctrls.append(partChips);
      }
    }
    let tRun = false;
    function clock(b) {
      let last = 0;
      const loop = (t) => {
        if (!tRun || !root.isConnected) return;
        const dt = last ? Math.min(0.1, (t - last) / 1000) : 0; last = t;
        st.tCur = Math.min(3600, st.tCur + dt * 60);
        updatePanel(); view.redraw();
        if (st.tCur >= 3600) { tRun = false; b.textContent = "▶ " + L("run the clock ×60", "时钟 ×60"); return; }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
    panel.style.display = ["foc", "gear", "thermal"].includes(st.show) ? "" : "none";
    if (st.show === "foc") st.thM = 0.35; // open on a rotor angle where all three phases carry current
    if (st.show === "gear" || st.show === "encoder") st.thM = 2 * Math.PI * 2.3;
    if (st.show === "thermal") st.tCur = 600;
    controls();
    updatePanel();
    view.redraw();
    if ("ResizeObserver" in window) new ResizeObserver(() => { if (root.isConnected) updatePanel(); }).observe(panel);
  });
})();
