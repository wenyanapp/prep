"use strict";
// armbuild, part 2 (see viz15.js): scenes "wiring" and "torque" on the real B601-DM.
//
// wiring: the XT30 (2+2) harness, power and CAN in one cable, as a daisy chain S-SEP → motor 1 → … → motor 7,
//   plugged into the connector openings found on the motor CAD (tools/arm/step2web.py PORTS); the cable path is
//   not in the CAD and is drawn as a smooth "schematic" curve; the S-SEP board, the CAN-USB board, the power
//   supply and the PC are schematic boxes. Fault modes show what the reader would observe.
//   Sources: content/arm/_research.md 3.1–3.6 and the Damiao manuals (sources/arm/manuals/).
// torque: the torque each motor must supply to hold pose q (gravity from the URDF masses), plus a payload or a
//   force at the gripper, against each motor's rated and peak torque; drag the gripper target (IK).
(() => {
  if (!window.Viz || !Viz.armbuild) return;
  const AB = Viz.armbuild, { SCENES, drawArm, pick, fit, bounds, onPick, partInfo, L, MOTORS } = AB;
  const { add, sub, scl, dot, cross, norm, unit, mv, apply, compose } = AB.math;
  const { h, clamp } = Viz.util;
  const DEG = 180 / Math.PI, f1 = (x) => (Math.abs(x) < 0.05 ? "0.0" : x.toFixed(1)), f2 = (x) => (Math.abs(x) < 0.005 ? "0.00" : x.toFixed(2));

  // ================================================================== wiring
  const CAN_ID = (k) => `0x0${k}`, FB_ID = (k) => `0x1${k}`;
  // BOM harnesses (readme): 2 × 350 mm both angled, 1 × 350 mm angled–straight, 3 × 200 mm both angled, 1 × 200 mm both straight.
  // Which cable joins which pair is not stated anywhere (_research.md 3.2): the assignment below is ours, from the port distances.
  const FAULTS = ["none", "no-termination", "loose-connector", "swapped-pair", "undervoltage", "duplicate-id"];
  SCENES.wiring = (ui, cfg, M) => {
    const K = M.kin, P = ui.P;
    const motors = [1, 2, 3, 4, 5, 6, 7].map((k) => M.inst.find((e) => e.joint === (k <= 6 ? "joint" + k : "gripper")));
    const show = new Set(Array.isArray(cfg.show) && cfg.show.length ? cfg.show : ["power", "can", "usb"]);
    const S = { fault: FAULTS.includes(cfg.fault) ? cfg.fault : "none", hi: typeof cfg.highlight === "string" ? cfg.highlight.toLowerCase() : null, q: AB.qDeg(cfg, K), sel: null, vin: cfg.fault === "undervoltage" ? 13 : 24 };
    const UV = 15; // recommended under-voltage threshold "minimum 15V" (Seeed DS); a parameter of each motor
    // off-arm parts on the table (schematic boxes, positions ours): S-SEP 30 × 20 × 9 mm and CAN-USB 39 × 18 mm (shop pages)
    // off-arm boards on the table beside the base (schematic; sizes from the shop pages: S-SEP 30 × 20 × 9 mm, CAN-USB 39 × 18 mm)
    const BOX = {
      sep: { c: [-0.03, -0.17, 0.0045], s: [0.03, 0.02, 0.009], col: "#2f6f4f", name: ["S-SEP", "S-SEP"] },
      canusb: { c: [-0.12, -0.17, 0.004], s: [0.039, 0.018, 0.008], col: "#2b4f8f", name: ["CAN-USB", "CAN-USB"] },
    };
    const OFF = { psu: [-0.07, -0.29, 0.004], pc: [-0.24, -0.2, 0.004] }; // where the leads leave the picture
    const port = (T, e, key) => { const pc = e.pieces[0], W = compose(T[pc.link], pc.L), pt = e.ports[key]; return { p: apply(W, pt.p), n: mv(W.R, pt.n) }; };
    // choose the ports: motor 1's "in" faces the S-SEP board; every next motor's "in" is the one nearer the previous "out"
    const T0 = K.fk([0, 0, 0, 0, 0, 0]).T, ins = [], outs = [];
    { let prev = BOX.sep.c; motors.forEach((e) => { const a = port(T0, e, "xt30_a"), b = port(T0, e, "xt30_b"); const ia = norm(sub(a.p, prev)) <= norm(sub(b.p, prev)); ins.push(ia ? "xt30_a" : "xt30_b"); outs.push(ia ? "xt30_b" : "xt30_a"); prev = (ia ? b : a).p; }); }
    const sepPort = { p: add(BOX.sep.c, [0, 0.01, 0.002]), n: [0, 1, 0] };
    const ends = (T) => [{ a: sepPort, b: port(T, motors[0], ins[0]) }, ...motors.slice(1).map((e, k) => ({ a: port(T, motors[k], outs[k]), b: port(T, e, ins[k + 1]) }))];
    // schematic route: cubic Bézier leaving each connector along its outward normal
    const route = (a, b, n = 18) => { const d = norm(sub(a.p, b.p)), k = Math.min(0.05, 0.35 * d + 0.01), c1 = add(a.p, scl(a.n, k)), c2 = add(b.p, scl(b.n, k)), pts = []; for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; pts.push([0, 1, 2].map((j) => u * u * u * a.p[j] + 3 * u * u * t * c1[j] + 3 * u * t * t * c2[j] + t * t * t * b.p[j])); } return pts; };
    const plen = (pts) => pts.slice(1).reduce((s, p, i) => s + norm(sub(p, pts[i])), 0);
    // port-to-port distance over each joint's range (the cable must at least span it): sample the joint between two motors
    // joints between the two motor bodies a cable joins (the cable must span the ports over their whole range)
    const bodyLink = (e) => e.pieces[0].link;
    const span = ends(T0).map((c, k) => {
      const d0 = norm(sub(c.a.p, c.b.p));
      if (k === 0) return { lo: d0, hi: d0, joints: [] };
      const la = bodyLink(motors[k - 1]), lb = bodyLink(motors[k]);
      const js = K.arm.map((n, i) => (K.below[n].has(la) !== K.below[n].has(lb) ? i : -1)).filter((i) => i >= 0);
      let lo = d0, hi = d0; const N = js.length > 1 ? 10 : 30;
      const rec = (q, m) => { if (m === js.length) { const e2 = ends(K.fk(q).T)[k], d = norm(sub(e2.a.p, e2.b.p)); lo = Math.min(lo, d); hi = Math.max(hi, d); return; } const lim = K.limits[js[m]]; for (let s_ = 0; s_ <= N; s_++) { q[js[m]] = lim.lo + ((lim.hi - lim.lo) * s_) / N; rec(q, m + 1); } q[js[m]] = 0; };
      rec([0, 0, 0, 0, 0, 0], 0);
      return { lo, hi, joints: js };
    });
    const need0 = ends(T0).map((c) => plen(route(c.a, c.b)));
    const order = [1, 2, 3, 4, 5, 6].sort((x, y) => need0[y] - need0[x]);
    const CAB = new Array(7);
    CAB[0] = { len: 350, ends: L("one angled end, one straight end", "一端弯头一端直头"), why: L("the straight end at the S-SEP board (our assignment)", "直头接 S-SEP 板（我们的分配）") };
    order.forEach((k, r) => (CAB[k] = r < 2 ? { len: 350, ends: L("both ends angled", "两端弯头") } : r < 5 ? { len: 200, ends: L("both ends angled", "两端弯头") } : { len: 200, ends: L("both ends straight", "两端直头") }));
    const cname = (k) => (k === 0 ? `S-SEP → M1` : `M${k} → M${k + 1}`);
    // ---- fault model: what each motor shows (LED from the Damiao manual: green = enabled, red = disabled, blinking red = fault)
    const LOOSE = 4; // the M4 → M5 cable: "the most common failure point (DM version)" (cn GS FAQ)
    function state() {
      const st = motors.map((e, i) => ({ k: i + 1, power: true, can: true, led: "red", id: CAN_ID(i + 1), v: S.fault === "undervoltage" ? S.vin : 24 }));
      let status, kind, obs;
      switch (S.fault) {
        case "loose-connector": for (const s of st) if (s.k > LOOSE) { s.power = false; s.can = false; s.led = "off"; s.v = 0; }
          status = L("loose plug in the M4 → M5 cable: motors 5–7 are dark and the scan finds only 4 of 7", "M4 → M5 线缆插头松动：5–7 号电机不亮，扫描只找到 7 个中的 4 个"); kind = "bad";
          obs = L("scan: 0x01–0x04 answer, 0x05–0x07 do not; LEDs of motors 5–7 off (no 24 V behind the bad plug). Power and CAN share the plug, so both are lost together. A plug that is only half in can also make a poor contact instead: it heats under load and the motors after it reset when the arm moves. Fix: power off, reseat the plug, check the pins", "扫描：0x01–0x04 应答，0x05–0x07 无应答；5–7 号电机的灯不亮（坏插头之后没有 24 V）。电源和 CAN 走同一个插头，所以一起断。插头只插了一半时也可能是接触不良：带载时发热，手臂一动后面的电机就复位。处理：断电，重新插紧，检查针脚"); break;
        case "no-termination": status = L("no 120 Ω at the ends: replies come and go, error frames on the bus", "两端没有 120 Ω：应答时有时无，总线上有错误帧"); kind = "warn";
          obs = L("the bus is a 1 Mbit/s transmission line: without its two 120 Ω ends each edge reflects, so bits get corrupted at random. Seen as motors that drop out of the scan and communication-loss faults (code D). Test with power off: CAN_H to CAN_L reads 60 Ω with both ends terminated, 120 Ω with one, open with none", "总线在 1 Mbit/s 下是一条传输线：两端没有 120 Ω 时每个跳变都会反射，比特随机出错。表现为电机在扫描中时有时无、报通信丢失故障（代码 D）。断电测量：CAN_H 与 CAN_L 之间两端都有终端时为 60 Ω，只有一端为 120 Ω，都没有则开路"); for (const s of st) s.can = "flaky"; break;
        case "swapped-pair": for (const s of st) s.can = false;
          status = L("CAN_H and CAN_L swapped at the 2-pin lead: no motor answers", "2-pin 线上 CAN_H 和 CAN_L 接反：没有电机应答"); kind = "bad";
          obs = L("power is fine (all LEDs red = powered, disabled) but the adapter sends the inverted signal, so the scan finds nothing. The same happens with any adapter whose H/L pins are reversed (Seeed warns about this for the reComputer Mini)", "电源正常（灯全红 = 有电、未使能），但适配器发出的信号是反相的，扫描什么都找不到。任何 H/L 针脚相反的适配器都会这样（Seeed 对 reComputer Mini 有此提醒）"); break;
        case "undervoltage": if (S.vin >= UV) { status = L(`supply at ${S.vin.toFixed(0)} V: above the ${UV} V under-voltage limit, the motors run`, `电源 ${S.vin.toFixed(0)} V：高于 ${UV} V 欠压阈值，电机正常`); kind = "ok"; obs = L("lower the supply below 15 V and watch every motor fault at the same moment", "把电源降到 15 V 以下，所有电机会在同一时刻报故障"); break; }
          for (const s of st) s.led = "blink";
          status = L(`supply at ${S.vin.toFixed(0)} V, below the ${UV} V under-voltage limit: every motor reports fault 9 and disables`, `电源 ${S.vin.toFixed(0)} V，低于 ${UV} V 欠压阈值：每个电机都报故障 9 并失能`); kind = "bad";
          obs = L("the motors' under-voltage protection (recommended threshold at least 15 V) trips: feedback carries error code 9, LEDs blink red, the arm goes limp. Typical causes: a weak or overloaded supply, a long thin power lead, a battery running down", "电机欠压保护（推荐阈值不低于 15 V）动作：反馈帧带错误码 9，灯红色闪烁，手臂失去力。常见原因：电源太弱或过载、电源线太细太长、电池电量不足"); break;
        case "duplicate-id": st[5].id = CAN_ID(5);
          status = L("motors 5 and 6 both have CAN ID 0x05: the scan shows 6 motors, J5 commands move both", "5 号和 6 号电机都是 CAN ID 0x05：扫描只显示 6 个电机，发给 J5 的命令两个都动"); kind = "bad";
          obs = L("0x06 is missing from the scan; frames to 0x05 are taken by two motors, and their replies (both 0x15) collide or alternate. Fix: connect one motor at a time and rewrite its ID (official FAQ: rescan and rewrite IDs one at a time)", "扫描里没有 0x06；发给 0x05 的帧被两个电机接收，它们的应答（都是 0x15）互相冲突或交替出现。处理：一次只接一个电机，重写 ID（官方 FAQ：逐个重新扫描并写 ID）"); break;
        default: status = L("bus OK: 7 motors answer, CAN IDs 0x01–0x07 (feedback 0x11–0x17)", "总线正常：7 个电机都应答，CAN ID 0x01–0x07（反馈 0x11–0x17）"); kind = "ok";
          obs = L("at power-on every LED is red (powered, disabled); after enable it turns green", "上电时所有灯为红色（有电、未使能），使能后变绿");
      }
      return { st, status, kind, obs };
    }
    const LEDC = { red: "#d93025", green: "#1f8354", blink: "#ff6b5a", off: "#9aa3ad" };
    const HI = "#d6336c", HARN = "#e8710a", PWR = "#d93025", CANC = "#0a8f8f", USB = "#6b7280";
    let drawn = [];
    const all = drawArm({ mesh() {} }, M, T0, () => ({}));
    const b0 = bounds(all); for (const c of [...Object.values(BOX).map((B) => B.c), OFF.psu]) { b0.pts.push(c); for (let j = 0; j < 3; j++) { b0.lo[j] = Math.min(b0.lo[j], c[j] - 0.02); b0.hi[j] = Math.max(b0.hi[j], c[j] + 0.02); } }
    const view = ui.view({ height: 460, groundSize: 0.45, ...fit(b0.lo, b0.hi, cfg.view?.yaw ?? 0.62, cfg.view?.pitch ?? 0.5, AB.aspect(ui, cfg), b0.pts), draw(g) {
      const Kq = K.fk(S.q), T = Kq.T, F = state();
      // the structure in its colours, the seven motors (with their ports) solid and tappable
      drawArm(g, M, T, (e) => (e.joint ? null : S.seeThrough ? { alpha: 0.3, color: P.ghost, shadow: false } : {}));
      drawn = drawArm(g, M, T, (e) => (e.joint ? { tint: S.sel === e || S.hi === "m" + (motors.indexOf(e) + 1) ? HI : null } : null));
      // harness
      const E = ends(T);
      E.forEach((c, k) => {
        const pts = route(c.a, c.b), hi = S.hi === "c" + k, broken = S.fault === "loose-connector" && k === LOOSE;
        for (let i = 1; i < pts.length; i++) g.cyl(pts[i - 1], pts[i], hi ? 0.0035 : 0.0028, hi ? HI : HARN, { shadow: false, alpha: broken && i > pts.length - 4 ? 0.35 : 1 });
        // what runs inside: power (red) and CAN (teal) dots along the same cable
        for (let i = 2; i < pts.length - 1; i += 3) { if (show.has("power") && !(S.fault === "loose-connector" && k > LOOSE)) g.sphere(pts[i], 0.0032, PWR, { shadow: false }); if (show.has("can") && !(S.fault === "loose-connector" && k > LOOSE)) g.sphere(pts[i + 1] || pts[i], 0.0032, CANC, { shadow: false }); }
        // plugs: a small box at each motor end
        g.box(c.b.p, orient(c.b.n), [0.012, 0.016, 0.007], hi ? HI : "#c9a227", { shadow: false });
        if (k > 0) g.box(c.a.p, orient(c.a.n), [0.012, 0.016, 0.007], hi ? HI : "#c9a227", { shadow: false });
        if (broken) { g.sphere(c.b.p, 0.012, P.force, { alpha: 0.35, onTop: true }); g.label(c.b.p, L("loose plug", "插头松动"), { color: P.force, small: true, bg: true, dx: 10 }); }
        if (hi) g.label(pts[Math.floor(pts.length / 2)], `${cname(k)} · ${CAB[k].len} mm`, { color: hi ? HI : P.text, small: true, bg: true });
      });
      // motor labels with CAN ID and LED
      motors.forEach((e, i) => {
        const s = F.st[i], dp = port(T, e, "debug"), led = LEDC[s.led];
        g.sphere(add(dp.p, scl(dp.n, 0.004)), 0.0042, led, { onTop: true, unlit: true });
        g.label(add(dp.p, scl(dp.n, 0.012)), `M${i + 1} ${s.id}` + (S.fault === "undervoltage" || S.fault === "loose-connector" ? ` · ${s.v ? s.v.toFixed(0) : 0} V` : ""), { color: S.fault === "duplicate-id" && i >= 4 && i <= 5 ? P.force : P.text, small: true, bg: true, dx: 8 });
      });
      // off-arm boards (schematic) and the leads that leave the picture
      for (const k of ["sep", "canusb"]) { const B = BOX[k]; g.box(B.c, null, B.s, S.hi === k ? HI : B.col, {}); g.label(add(B.c, [0, 0, 0.012]), L(B.name[0], B.name[1]), { small: true, bg: true, color: S.hi === k ? HI : P.text, anchor: "center", dy: -10 }); }
      const lead = (a, b, col, w, text) => { const pts = curve(a, b); g.polyline(pts, col, { w }); g.label(b, text, { color: col, small: true, bg: true, anchor: "center", dy: 14 }); };
      if (show.has("can")) lead(add(BOX.sep.c, [-0.015, 0, 0.004]), add(BOX.canusb.c, [0.02, 0, 0.004]), S.fault === "swapped-pair" ? P.force : CANC, 3, "");
      if (show.has("power")) lead(add(BOX.sep.c, [0, -0.01, 0.004]), OFF.psu, S.fault === "undervoltage" ? P.cone : PWR, 4, L(`to the 24 V supply${S.fault === "undervoltage" ? ` (${S.vin.toFixed(0)} V)` : ""}`, `接 24 V 电源${S.fault === "undervoltage" ? `（${S.vin.toFixed(0)} V）` : ""}`));
      if (show.has("usb")) lead(add(BOX.canusb.c, [-0.02, 0, 0.004]), OFF.pc, USB, 3, L("to the PC (USB-C)", "接电脑（USB-C）"));
      if (S.fault === "no-termination") for (const p of [BOX.canusb.c, port(T, motors[6], outs[6]).p]) { g.sphere(p, 0.011, P.cone, { alpha: 0.35, onTop: true }); g.label(p, L("120 Ω? (not documented)", "120 Ω？（未说明）"), { color: P.cone, small: true, bg: true, dy: 16 }); }
      ui.status(F.status, F.kind);
      readout(F);
    } });
    function orient(n) { const z = unit(n), x = Math.abs(z[2]) < 0.9 ? unit(cross([0, 0, 1], z)) : [1, 0, 0], y = cross(z, x); return [[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]]; }
    function curve(a, b, n = 12) { const m = add(scl(add(a, b), 0.5), [0, 0, 0.03 + 0.15 * norm(sub(a, b))]), out = []; for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; out.push([0, 1, 2].map((j) => u * u * a[j] + 2 * u * t * m[j] + t * t * b[j])); } return out; }
    const mid = (a, b) => add(scl(add(a, b), 0.5), [0, 0, 0.03 + 0.08 * norm(sub(a, b))]);
    // tap a motor for its part data, or a cable for its spec
    const cableInfo = (k) => `<b>${cname(k)}</b> · XT30 (2+2) ${CAB[k].len} mm, ${CAB[k].ends}${CAB[k].why ? " — " + CAB[k].why : ""}<br>${L("carries 24 V (VCC, GND) and CAN (CAN_H, CAN_L) in one plug; ports", "一个插头里同时走 24 V（VCC、GND）和 CAN（CAN_H、CAN_L）；两个接口")} ${(100 * span[k].lo).toFixed(0)}–${(100 * span[k].hi).toFixed(0)} cm ${L("apart (straight line)", "（直线距离）")}${span[k].joints.length ? L(` over the range of ${span[k].joints.map((j) => "J" + (j + 1)).join(" and ")}`, `，${span[k].joints.map((j) => "J" + (j + 1)).join(" 和 ")} 转动范围内`) : ""}<br>${L("which cable sits where is our assignment by port distance (the sources do not say); the route drawn is schematic", "哪根线装在哪里是我们按接口距离分配的（资料没有写）；画出的走线是示意")}`;
    onPick(view, (ray, kind) => {
      if (kind !== "tap") return;
      const hit = pick(drawn.filter((d) => d.e.joint), ray);
      // nearest cable (closest approach of the ray to the route, within ~10 px)
      let bc = null, bd = Infinity; const T = K.fk(S.q).T;
      ends(T).forEach((c, k) => { for (const p of route(c.a, c.b, 24)) { const v = sub(p, ray.o), t = dot(v, ray.d), d = norm(sub(v, scl(ray.d, t))); const px = d / view.g.pxWorld(p); if (px < 10 && px < bd && (!hit || t < hit.t + 0.005)) { bd = px; bc = k; } } });
      if (bc != null) { S.sel = null; S.hi = "c" + bc; hiSel.value = S.hi; ui.info(cableInfo(bc)); }
      else { S.sel = hit && hit.e !== S.sel ? hit.e : null; ui.info(S.sel ? partInfo(M, S.sel) : null); }
      view.redraw();
    });
    function readout(F) {
      const k = S.hi && /^c\d$/.test(S.hi) ? +S.hi[1] : null;
      const cab = (i) => L(`${cname(i)}: XT30 (2+2), ${CAB[i].len} mm, ${CAB[i].ends}; ports ${(100 * span[i].lo).toFixed(0)}–${(100 * span[i].hi).toFixed(0)} cm apart${span[i].joints.length ? ` over the range of ${span[i].joints.map((j) => "J" + (j + 1)).join(" and ")}` : ""} (straight line)`, `${cname(i)}：XT30 (2+2)，${CAB[i].len} mm，${CAB[i].ends}；${span[i].joints.length ? `在 ${span[i].joints.map((j) => "J" + (j + 1)).join(" 和 ")} 的转动范围内` : ""}两个接口直线相距 ${(100 * span[i].lo).toFixed(0)}–${(100 * span[i].hi).toFixed(0)} cm`);
      ui.say([
        L("path: PC ⇄ USB-C ⇄ CAN-USB board ⇄ GH1.25 2-pin (CAN) ⇄ S-SEP board ⇐ 24 V supply; S-SEP ⇄ XT30 (2+2) ⇄ M1 ⇄ M2 ⇄ … ⇄ M7 (daisy chain: each motor has two XT30 (2+2) ports)", "路径：电脑 ⇄ USB-C ⇄ CAN-USB 板 ⇄ GH1.25 2-pin（CAN）⇄ S-SEP 分线板 ⇐ 24 V 电源；S-SEP ⇄ XT30 (2+2) ⇄ M1 ⇄ M2 ⇄ … ⇄ M7（菊花链：每个电机有两个 XT30 (2+2) 接口）"),
        F.obs,
        k != null ? cab(k) : L(`7 harnesses (readme BOM): ${CAB.map((c, i) => `${cname(i)} ${c.len} mm`).join(" · ")} — which cable goes where is not stated in the sources; this assignment is ours, by port distance`, `7 根线束（readme 物料清单）：${CAB.map((c, i) => `${cname(i)} ${c.len} mm`).join(" · ")}——资料没写哪根接哪里，这个分配是我们按接口距离定的`),
        L("XT30 (2+2) pins: VCC and GND (the two round pins), CAN_H and CAN_L (the two small pins); GH1.25 3-pin debug port: GND, RX, TX (Damiao manuals, p. 3)", "XT30 (2+2) 针脚：VCC 和 GND（两根圆针），CAN_H 和 CAN_L（两根小针）；GH1.25 3-pin 调试口：GND、RX、TX（达妙说明书第 3 页）"),
      ]);
      bus(F);
    }
    // ---- 2-D bus view under the picture
    const svgNS = "http://www.w3.org/2000/svg", busBox = h("div", {}); ui.foot.insertBefore(busBox, ui.foot.firstChild.nextSibling);
    function bus(F) {
      const W = 300, H = 136, s = document.createElementNS(svgNS, "svg");
      s.setAttribute("viewBox", `0 0 ${W} ${H}`); s.setAttribute("class", "ab-bus"); s.style.maxWidth = "560px";
      const el = (n, a, txt) => { const e = document.createElementNS(svgNS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (txt != null) e.textContent = txt; s.append(e); return e; };
      const cs = getComputedStyle(document.documentElement), fg = cs.getPropertyValue("--fg").trim() || "#222", fg2 = cs.getPropertyValue("--fg-2").trim() || "#666";
      const node = (x, y, w, label, sub_, col, hi) => { el("rect", { x: x - w / 2, y: y - 12, width: w, height: 24, rx: 5, fill: "none", stroke: hi ? HI : col, "stroke-width": hi ? 2.2 : 1.3 }); el("text", { x, y: y - 1.5, "text-anchor": "middle", "font-size": 9.5, fill: fg, "font-weight": 650 }, label); if (sub_) el("text", { x, y: y + 8.5, "text-anchor": "middle", "font-size": 7.5, fill: fg2 }, sub_); };
      const wire = (x1, y1, x2, y2, col, dash) => el("line", { x1, y1, x2, y2, stroke: col, "stroke-width": 2, ...(dash ? { "stroke-dasharray": dash } : {}) });
      // row 1: PC — CAN-USB — S-SEP — 24 V
      if (show.has("usb")) { node(22, 20, 38, L("PC", "电脑"), "USB-C", USB); wire(41, 20, 60, 20, USB); }
      node(91, 20, 62, "CAN-USB", L("serial 921600", "串口 921600"), "#2b4f8f", S.hi === "canusb");
      wire(122, 20, 152, 20, S.fault === "swapped-pair" ? P.force : CANC); el("text", { x: 137, y: 14, "text-anchor": "middle", "font-size": 7.5, fill: S.fault === "swapped-pair" ? P.force : CANC }, S.fault === "swapped-pair" ? "H⇄L" : "CAN");
      node(180, 20, 56, "S-SEP", L("power + CAN", "电源 + CAN"), "#2f6f4f", S.hi === "sep");
      if (show.has("power")) { wire(208, 20, 232, 20, S.fault === "undervoltage" ? P.cone : PWR); node(264, 20, 62, S.fault === "undervoltage" ? `${S.vin.toFixed(0)} V` : "24 V", "LRS-350-24", PWR, S.hi === "psu"); }
      // row 2: the daisy chain of XT30 (2+2) cables
      wire(180, 32, 180, 48, HARN); wire(180, 48, 21, 48, HARN); wire(21, 48, 21, 66, HARN);
      const xs = [21, 64, 107, 150, 193, 236, 279];
      F.st.forEach((m, i) => {
        node(xs[i], 78, 38, `M${i + 1}`, m.id, m.led === "off" ? "#9aa3ad" : S.fault === "duplicate-id" && (i === 4 || i === 5) ? P.force : "#555", S.hi === "m" + (i + 1));
        el("circle", { cx: xs[i] + 13, cy: 71, r: 3, fill: LEDC[m.led] });
        if (i < 6) wire(xs[i] + 19, 78, xs[i + 1] - 19, 78, S.fault === "loose-connector" && i >= LOOSE - 1 ? "#c2c7cf" : S.hi === "c" + (i + 1) ? HI : HARN, S.fault === "loose-connector" && i === LOOSE - 1 ? "3 3" : null);
      });
      // terminations (schematic): both ends of the bus
      for (const [x, y] of [[91, 42], [279, 100]]) { const bad = S.fault === "no-termination"; el("rect", { x: x - 17, y: y - 7, width: 34, height: 12, rx: 3, fill: "none", stroke: bad ? P.force : fg2, "stroke-dasharray": "2 2" }); el("text", { x, y: y + 2.5, "text-anchor": "middle", "font-size": 7.5, fill: bad ? P.force : fg2 }, bad ? L("none", "无") : "120 Ω ?"); }
      el("text", { x: 2, y: 118, "font-size": 7.5, fill: fg2 }, L("bus view (schematic). A CAN bus needs 120 Ω at each end; where they sit on", "总线示意图。CAN 总线两端各需一个 120 Ω；它们在本机上的位置"));
      el("text", { x: 2, y: 129, "font-size": 7.5, fill: fg2 }, L("this arm is not documented — check your hardware (CAN_H–CAN_L, power off: 60 Ω).", "资料没有说明——请查看实物（断电量 CAN_H–CAN_L：60 Ω）。"));
      busBox.replaceChildren(s);
    }
    ui.slider("J1 (°)", { min: -160, max: 160, step: 1, value: Math.round(S.q[0] * DEG) }, (v) => { S.q[0] = v / DEG; view.redraw(); });
    ui.toggle(L("see-through", "透视"), false, (on) => { S.seeThrough = on; view.redraw(); });
    const vin = ui.slider(L("supply voltage (V)", "电源电压 (V)"), { min: 10, max: 30, step: 1, value: S.vin }, (v) => { S.vin = v; view.redraw(); }); vin.style.display = S.fault === "undervoltage" ? "" : "none";
    ui.select(FAULTS.map((f) => [f, { none: L("no fault", "无故障"), "no-termination": L("no termination", "无终端电阻"), "loose-connector": L("loose connector", "插头松动"), "swapped-pair": L("CAN_H / CAN_L swapped", "CAN_H / CAN_L 接反"), undervoltage: L("undervoltage", "欠压"), "duplicate-id": L("duplicate CAN ID", "CAN ID 重复") }[f]]), S.fault, (v) => { S.fault = v; vin.style.display = v === "undervoltage" ? "" : "none"; if (v === "undervoltage") { S.vin = 13; vin.set(13); } else S.vin = 24; view.redraw(); });
    const hiSel = ui.select([["", L("highlight: none", "高亮：无")], ...[0, 1, 2, 3, 4, 5, 6].map((k) => ["c" + k, cname(k)]), ...[1, 2, 3, 4, 5, 6, 7].map((k) => ["m" + k, L(`motor ${k}`, `${k} 号电机`)]), ["sep", "S-SEP"], ["canusb", "CAN-USB"], ["psu", L("power supply", "电源")]], S.hi || "", (v) => { S.hi = v || null; ui.info(/^c\d$/.test(v) ? cableInfo(+v[1]) : null); view.redraw(); });
    ui.legend([[HARN, L("XT30 (2+2) harness (path schematic, plugs at the real ports)", "XT30 (2+2) 线束（走线示意，插头在真实接口位置）")], ...(show.has("power") ? [[PWR, L("24 V power", "24 V 电源")]] : []), ...(show.has("can") ? [[CANC, "CAN (CAN_H / CAN_L)"]] : []), ...(show.has("usb") ? [[USB, "USB-C"]] : []), [LEDC.red, L("LED red: powered, disabled", "红灯：有电、未使能")], [LEDC.green, L("green: enabled", "绿灯：已使能")], [LEDC.blink, L("blinking red: fault", "红灯闪：故障")], [LEDC.off, L("off: no power", "灭：没电")]]);
    ui.caption(L("Do: pick a fault, highlight a cable or a motor, turn J1. Notice: one XT30 (2+2) cable carries both 24 V and CAN from motor to motor, so a bad plug cuts both for every motor after it; the arm is one CAN bus, every motor needs its own ID.",
      "操作：选一种故障，高亮一根线或一个电机，转动 J1。观察：一根 XT30 (2+2) 线同时把 24 V 和 CAN 从一个电机传到下一个，所以一个坏插头会让它后面的所有电机同时断电断信号；整条手臂是一条 CAN 总线，每个电机都要有自己的 ID。"));
  };

  // ================================================================== torque
  SCENES.torque = (ui, cfg, M) => {
    const K = M.kin, P = ui.P;
    const mode = ["gravity", "payload", "force"].includes(cfg.mode) ? cfg.mode : cfg.force ? "force" : cfg.payload ? "payload" : "gravity";
    const S = { q: AB.qDeg(cfg, K), payload: clamp(+cfg.payload || (mode === "payload" ? 1 : 0), 0, 3), force: Array.isArray(cfg.force) && cfg.force.length === 3 ? cfg.force.map((x) => clamp(+x || 0, -60, 60)) : mode === "force" ? [0, 0, -20] : [0, 0, 0], mode, sel: null };
    const T0 = K.fk(S.q).T;
    let drawn = [], res = null;
    const all = drawArm({ mesh() {} }, M, T0, () => ({}));
    const bb = bounds(all);
    // frame the arm at its start pose, with room around it for dragging
    const cam = fit(bb.lo, bb.hi, cfg.view?.yaw ?? 0.35, cfg.view?.pitch ?? 0.28, AB.aspect(ui, cfg), bb.pts); cam.dist *= 1.15;
    const view = ui.view({ height: 440, ...cam, draw(g) {
      res = K.torques(S.q, { payload: S.mode === "payload" ? S.payload : 0, force: S.mode === "force" ? S.force : [0, 0, 0] });
      drawn = drawArm(g, M, res.K.T, (e) => (S.sel === e ? { tint: P.target } : {}));
      // gold torque arrows at each joint, radius ∝ |τ| / peak
      K.arm.forEach((n, i) => {
        const J = res.K.J[n], t = res.tau[i], pk = MOTORS[i][2], rated = MOTORS[i][1];
        if (Math.abs(t) < 0.02) return;
        const col = Math.abs(t) > pk ? P.force : Math.abs(t) > rated ? P.cone : P.torque;
        g.turn(add(J.p, scl(J.axis, i < 3 ? 0.045 : 0.035)), J.axis, (i < 3 ? 0.03 : 0.022) + 0.025 * Math.min(1, Math.abs(t) / pk), t, col, { w: 3.5, onTop: true, sweep: 1.4 * Math.PI, label: `J${i + 1} ${f1(t)} N·m` });
      });
      const x = res.tcp;
      if (S.mode === "payload" && S.payload > 0) { g.sphere(add(x, [0, 0, -0.03]), 0.012 + 0.006 * S.payload, P.gravity, {}); g.arrow(add(x, [0, 0, -0.03]), add(x, [0, 0, -0.03 - 0.04 * S.payload]), P.gravity, { w: 4, label: `${f1(S.payload * 9.81)} N` }); }
      if (S.mode === "force" && norm(S.force) > 0.1) g.arrow(x, add(x, scl(S.force, 0.004)), P.force, { w: 4, label: `$f$ = ${f1(norm(S.force))} N` });
      const c = K.com(res.K); g.sphere(c.c, 0.012, P.com, { onTop: true }); g.line(c.c, [c.c[0], c.c[1], 0], P.com, { w: 1.5, dash: 0.02, onTop: true });
      readout();
    } });
    // the gripper target: drag it, IK moves the arm (damped least squares on the six joints, limits kept)
    view.handle({ get: () => (res ? res.tcp : K.tcp(K.fk(S.q))), set: (p) => { S.q = K.ik(S.q, p, { iters: 25 }); sync(); }, color: P.target, r: 0.016 });
    onPick(view, (ray, kind) => { if (kind !== "tap") return; const hit = pick(drawn, ray); S.sel = hit && hit.e !== S.sel ? hit.e : null; ui.info(S.sel ? partInfo(M, S.sel) : null); view.redraw(); });
    // bars under the picture: |τ| against rated (dashed tick) and peak (end of the bar)
    const bars = h("div", { class: "ab-bars" }); ui.foot.insertBefore(bars, ui.foot.firstChild.nextSibling);
    function readout() {
      const t = res.tau, worst = t.map((x, i) => Math.abs(x) / MOTORS[i][1]).reduce((b, x, i, a) => (x > a[b] ? i : b), 0);
      const over = t.map((x, i) => Math.abs(x) > MOTORS[i][2]), hot = t.map((x, i) => Math.abs(x) > MOTORS[i][1]);
      const need = (i) => L(`J${i + 1} needs ${f1(Math.abs(t[i]))} N·m`, `J${i + 1} 需要 ${f1(Math.abs(t[i]))} N·m`);
      if (over.some(Boolean)) ui.status(L(`${over.map((o, i) => (o ? need(i) : null)).filter(Boolean).join(", ")}, above the motor's peak: the arm cannot hold this`, `${over.map((o, i) => (o ? need(i) : null)).filter(Boolean).join("，")}，超过电机峰值：手臂撑不住`), "bad");
      else if (hot.some(Boolean)) ui.status(L(`${hot.map((o, i) => (o ? "J" + (i + 1) : null)).filter(Boolean).join(", ")} above rated torque: fine for seconds, the motor heats if held`, `${hot.map((o, i) => (o ? "J" + (i + 1) : null)).filter(Boolean).join("、")} 超过额定扭矩：几秒钟没问题，持续保持电机会发热`), "warn");
      else ui.status(L(`every joint within its rated torque (worst: J${worst + 1} at ${Math.round((100 * Math.abs(t[worst])) / MOTORS[worst][1])} %)`, `所有关节都在额定扭矩以内（最大：J${worst + 1}，${Math.round((100 * Math.abs(t[worst])) / MOTORS[worst][1])} %）`), "ok");
      bars.replaceChildren(...t.flatMap((x, i) => {
        const pk = MOTORS[i][2], rated = MOTORS[i][1], w = Math.min(100, (100 * Math.abs(x)) / pk), col = Math.abs(x) > pk ? P.force : Math.abs(x) > rated ? P.cone : P.torque;
        return [h("span", {}, `J${i + 1}`), h("div", { class: "ab-bar", title: `${MOTORS[i][0]}: rated ${rated} N·m, peak ${pk} N·m` }, h("i", { style: `width:${w}%;background:${col}` }), h("u", { style: `left:${(100 * rated) / pk}%;background:var(--fg-2)` })), h("span", {}, `${f2(x)} / ${rated} / ${pk} N·m`)];
      }));
      const p = res.parts, c = K.com(res.K);
      ui.say([
        L(`joint torque the motors supply to hold the pose, $\\tau = \\sum_k J_k^\\top m_k g_0 \\hat z${S.mode === "payload" ? " + J^\\top m_p g_0 \\hat z" : S.mode === "force" ? " + J^\\top f" : ""}$ (URDF masses, 4.93 kg in all); bar = $|\\tau|$, tick = rated, bar end = peak`, `电机保持该姿态需要的关节扭矩，$\\tau = \\sum_k J_k^\\top m_k g_0 \\hat z${S.mode === "payload" ? " + J^\\top m_p g_0 \\hat z" : S.mode === "force" ? " + J^\\top f" : ""}$（URDF 质量，共 4.93 kg）；条长 = $|\\tau|$，刻度 = 额定，条尾 = 峰值`),
        L(`gravity part: ${p.gravity.map((v, i) => `$\\tau_${i + 1} = ${f2(v)}$`).join(", ")} N·m`, `重力部分：${p.gravity.map((v, i) => `$\\tau_${i + 1} = ${f2(v)}$`).join("，")} N·m`),
        S.mode === "payload" ? L(`payload ${S.payload.toFixed(2)} kg at the gripper point adds ${p.payload.map((v, i) => `$${f2(v)}$`).join(", ")} N·m`, `夹爪点的负载 ${S.payload.toFixed(2)} kg 增加 ${p.payload.map((v) => `$${f2(v)}$`).join("，")} N·m`) : null,
        S.mode === "force" ? L(`the gripper pushes with $f = (${S.force.map(f1).join(", ")})$ N (base frame): $J^\\top f$ = ${p.force.map((v) => `$${f2(v)}$`).join(", ")} N·m`, `夹爪以 $f = (${S.force.map(f1).join(", ")})$ N 推（基座坐标系）：$J^\\top f$ = ${p.force.map((v) => `$${f2(v)}$`).join("，")} N·m`) : null,
        L(`pose ${S.q.map((v, i) => `$q_${i + 1} = ${Math.round(v * DEG)}°$`).join(", ")}; gripper point $(${res.tcp.map(f2).join(", ")})$ m; centre of mass $(${c.c.map(f2).join(", ")})$ m`, `姿态 ${S.q.map((v, i) => `$q_${i + 1} = ${Math.round(v * DEG)}°$`).join("，")}；夹爪点 $(${res.tcp.map(f2).join(", ")})$ m；质心 $(${c.c.map(f2).join(", ")})$ m`),
        L("ratings: DM-J4340P (J1–J3) rated 9 N·m, peak 27 N·m; DM-J4310 (J4–J6) rated 3 N·m, peak 7 N·m (Damiao / Seeed; the peaks are the URDF effort limits)", "额定值：DM-J4340P（J1–J3）额定 9 N·m、峰值 27 N·m；DM-J4310（J4–J6）额定 3 N·m、峰值 7 N·m（达妙 / Seeed；峰值即 URDF 的 effort 上限）"),
      ]);
    }
    const sl = AB.jointSliders(ui, K, S.q, () => view.redraw());
    const sync = () => { sl.forEach((s, i) => s.set(Math.round(S.q[i] * DEG))); view.redraw(); };
    let ctlP = null, ctlF = [];
    ui.ctrls.append(Viz.util.seg([["gravity", L("gravity", "重力")], ["payload", L("payload", "负载")], ["force", L("force", "推力")]], S.mode, (v) => { S.mode = v; if (v === "payload" && !S.payload) { S.payload = 1; ctlP.set(1); } if (v === "force" && !S.force.some((x) => x)) { S.force = [0, 0, -20]; ctlF[2].set(-20); } showCtl(); view.redraw(); }));
    ctlP = ui.slider(L("payload (kg)", "负载 (kg)"), { min: 0, max: 3, step: 0.05, value: S.payload }, (v) => { S.payload = v; view.redraw(); });
    ctlF = ["x", "y", "z"].map((a, i) => ui.slider(L(`push $f_${a}$ (N)`, `推力 $f_${a}$ (N)`), { min: -60, max: 60, step: 1, value: S.force[i] }, (v) => { S.force[i] = v; view.redraw(); }));
    const showCtl = () => { ctlP.style.display = S.mode === "payload" ? "" : "none"; ctlF.forEach((c) => (c.style.display = S.mode === "force" ? "" : "none")); };
    showCtl();
    ui.btn(L("stretched forward", "向前伸直"), () => { S.q = [0, K.limits[1].lo, K.limits[2].lo, 0, 0, 0]; sync(); }); // −179.9°: the URDF limit
    ui.btn(L("zero pose", "零位"), () => { S.q = [0, 0, 0, 0, 0, 0]; sync(); });
    ui.legend([[P.torque, L("joint torque (within rated)", "关节扭矩（额定以内）")], [P.cone, L("above rated", "超过额定")], [P.force, L("above peak / applied force", "超过峰值 / 施加的力")], [P.gravity, L("payload weight", "负载重力")], [P.com, L("centre of mass", "质心")], [P.target, L("gripper target (drag)", "夹爪目标（可拖动）")]]);
    ui.caption(L("Do: drag the pink gripper target or the joint sliders, add a payload or a push. Notice: J2 carries almost everything — stretched forward it needs 15.7 N·m for the arm alone, above its 9 N·m rating, and 1.5 kg brings it to the 27 N·m peak; the wrist joints stay small.",
      "操作：拖动粉色夹爪目标或关节滑块，加负载或推力。观察：几乎所有重量都压在 J2 上——向前伸直时光手臂自重就要 15.7 N·m，超过 9 N·m 额定值，再加 1.5 kg 就到 27 N·m 峰值；腕部关节的扭矩一直很小。"));
  };
})();
