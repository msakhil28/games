// 8-Ball Pool — 2 players, or 4 as two pairs taking turns.
//   POOL       : table geometry and the physics (no DOM). Lengths are millimetres, speeds mm/s.
//   PoolGame   : rules engine and computer player — runs on this phone, or on the room host for online play
//   PoolView   : canvas table, aiming, power, spin; plays a shot by running the same physics
//   Pool       : the single-phone screen (against the computer, or two people sharing one phone)
// The physics uses only + - * / and square roots, which every phone computes to the last bit. So a shot is sent as
// "these balls, this push" and every phone rolls it out to exactly the same end.
const POOL = (() => {
  const W = 2000, H = 1000, R = 28, HZ = 600, DT = 1 / HZ;
  const VMAX = 7000, CURVE = 1.35, SLIDE = 2000, ROLL = 210, TWIST = 900;   // decelerations: sliding on the cloth, rolling, side spin
  const E_B = 0.95, E_C = 0.78, MU_C = 0.16, KEEP = 0.35;      // bounce off a ball, off a cushion; cushion grip; how much roll a cushion turns round
  const HEAD = 500, FOOT = 1500, CM = 90, SM = 72, MAX_T = 25 * HZ;
  // the holes: a ball drops as soon as its centre is over the edge
  const HOLES = [[-24, -24, 62], [W / 2, -40, 60], [W + 24, -24, 62], [W + 24, H + 24, 62], [W / 2, H + 40, 60], [-24, H + 24, 62]];
  // the six cushions, each with an angled end (jaw) at both pockets: polylines of the nose
  const CUSHIONS = [
    [[CM - 63, -50], [CM, 0], [W / 2 - SM, 0], [W / 2 - SM + 12, -50]], [[W / 2 + SM - 12, -50], [W / 2 + SM, 0], [W - CM, 0], [W - CM + 63, -50]],
    [[W + 50, CM - 63], [W, CM], [W, H - CM], [W + 50, H - CM + 63]], [[W - CM + 63, H + 50], [W - CM, H], [W / 2 + SM, H], [W / 2 + SM - 12, H + 50]],
    [[W / 2 - SM + 12, H + 50], [W / 2 - SM, H], [CM, H], [CM - 63, H + 50]], [[-50, H - CM + 63], [0, H - CM], [0, CM], [-50, CM - 63]],
  ];
  const SEGS = CUSHIONS.flatMap(c => c.slice(1).map((b, i) => { const a = c[i], dx = b[0] - a[0], dy = b[1] - a[1]; return [a[0], a[1], dx, dy, dx * dx + dy * dy]; }));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), r3 = v => Math.round(v * 1000) / 1000;
  const kind = n => (n === 0 ? 'c' : n === 8 ? '8' : n < 8 ? 's' : 't');   // cue, eight, solids 1–7, stripes 9–15

  // 15 balls in a triangle: the 8 in the middle, one solid and one stripe in the back corners, the rest at random
  function rack(rnd = Math.random) {
    const mix = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const s = mix([1, 2, 3, 4, 5, 6, 7]), t = mix([9, 10, 11, 12, 13, 14, 15]), back = mix([s.pop(), t.pop()]), rest = mix([...s, ...t]), balls = [{ n: 0, x: HEAD, y: H / 2, in: false }];
    for (let row = 0, i = 0; row < 5; row++) for (let k = 0; k <= row; k++, i++) {
      const n = i === 4 ? 8 : i === 10 ? back[0] : i === 14 ? back[1] : rest.pop(), j = () => (rnd() - 0.5) * 0.4;
      balls.push({ n, x: r3(FOOT + row * (2 * R + 0.8) * 0.8661 + j()), y: r3(H / 2 + (k - row / 2) * (2 * R + 0.8) + j()), in: false });
    }
    return balls.sort((a, b) => a.n - b.n);
  }

  // A shot in motion. balls: [[n, x, y]…]; push: { vx, vy, sx, sy, w } of the cue ball.
  // s is the spin written as "the speed it would roll at": the ball slides while s and v differ, and grips when they agree. w is side spin.
  function begin(balls, push) {
    const b = balls.map(([n, x, y]) => ({ n, x, y, vx: 0, vy: 0, sx: 0, sy: 0, w: 0, on: false, in: false }));
    const c = b.find(q => q.n === 0); if (c) { Object.assign(c, push); c.on = true; }
    return { b, t: 0, first: -1, railAfter: false, pots: [], done: !c };
  }
  // the cue hits the ball at angle a with strength p (0–1), off-centre by side and top (-1–1)
  function push({ a, p, side = 0, top = 0 }) {
    const v = 260 + (VMAX - 260) * Math.pow(clamp(p, 0, 1), CURVE), m = Math.hypot(side, top), k = m > 1 ? 1 / m : 1, dx = Math.cos(a), dy = Math.sin(a), q = 2.5 * 0.5 * v * top * k;
    return { vx: dx * v, vy: dy * v, sx: dx * q, sy: dy * q, w: -2.5 * 0.5 * v * side * k };
  }
  const energy = S => S.b.reduce((e, q) => (q.in ? e : e + 0.5 * (q.vx * q.vx + q.vy * q.vy) + 0.2 * (q.sx * q.sx + q.sy * q.sy + q.w * q.w)), 0);

  // one 1/600 s step. hear(type, strength, n) for sounds.
  function step(S, hear) {
    if (S.done) return;
    const B = S.b, N = B.length, u0 = SLIDE * DT;
    S.t++;
    for (let i = 0; i < N; i++) {
      const q = B[i]; if (!q.on) continue;
      const ux = q.vx - q.sx, uy = q.vy - q.sy, u = Math.sqrt(ux * ux + uy * uy);
      if (u > 3.5 * u0) { const k = u0 / u; q.vx -= ux * k; q.vy -= uy * k; q.sx += 2.5 * ux * k; q.sy += 2.5 * uy * k; }
      else {   // it grips and rolls
        q.vx = (5 * q.vx + 2 * q.sx) / 7; q.vy = (5 * q.vy + 2 * q.sy) / 7;
        const v = Math.sqrt(q.vx * q.vx + q.vy * q.vy), d = ROLL * DT;
        if (v <= d) { q.vx = q.vy = q.sx = q.sy = q.w = 0; q.on = false; continue; }
        const k = 1 - d / v; q.vx *= k; q.vy *= k; q.sx = q.vx; q.sy = q.vy;
      }
      const t = TWIST * DT; q.w = q.w > t ? q.w - t : q.w < -t ? q.w + t : 0;
      q.x += q.vx * DT; q.y += q.vy * DT;
    }
    for (let i = 0; i < N; i++) {
      const a = B[i]; if (a.in) continue;
      for (let j = i + 1; j < N; j++) {
        const b = B[j]; if (b.in || !(a.on || b.on)) continue;
        let dx = b.x - a.x; if (dx > 2 * R || dx < -2 * R) continue;
        let dy = b.y - a.y, d2 = dx * dx + dy * dy; if (d2 >= 4 * R * R) continue;
        const vx = b.vx - a.vx, vy = b.vy - a.vy, dv = dx * vx + dy * vy;
        let back = 0;
        if (dv < 0) {   // go back to the moment they touched, so the angle is exact
          const V = vx * vx + vy * vy; back = Math.min(DT, (Math.sqrt(Math.max(0, dv * dv - V * (d2 - 4 * R * R))) + dv) / V);
          if (!(back > 0)) back = 0;
          a.x -= a.vx * back; a.y -= a.vy * back; b.x -= b.vx * back; b.y -= b.vy * back; dx = b.x - a.x; dy = b.y - a.y;
        }
        const d = Math.sqrt(dx * dx + dy * dy) || 1, nx = dx / d, ny = dy / d, vn = vx * nx + vy * ny;
        if (vn < 0) {
          const J = 0.5 * (1 + E_B) * vn; a.vx += J * nx; a.vy += J * ny; b.vx -= J * nx; b.vy -= J * ny; a.on = b.on = true;
          if (S.first < 0 && a.n === 0) S.first = b.n;
          if (hear && vn < -60) hear('ball', Math.min(1, -vn / 3500));
        }
        a.x += a.vx * back; a.y += a.vy * back; b.x += b.vx * back; b.y += b.vy * back;
        const ex = b.x - a.x, ey = b.y - a.y, e = Math.sqrt(ex * ex + ey * ey), ov = 2 * R - e;   // never left overlapping
        if (ov > 0 && e > 0) { const k = ov / e / 2; a.x -= ex * k; a.y -= ey * k; b.x += ex * k; b.y += ey * k; }
      }
    }
    let on = false;
    for (let i = 0; i < N; i++) {
      const q = B[i]; if (q.in) continue;
      if (q.x < R || q.x > W - R || q.y < R || q.y > H - R) edge(S, q, hear);
      if (q.on && !q.in) on = true;
    }
    if (!on || S.t >= MAX_T) { S.done = true; for (const q of B) { q.vx = q.vy = q.sx = q.sy = q.w = 0; q.on = false; } }
  }
  function edge(S, q, hear) {
    let near = 0, nd = 1e18;
    for (let h = 0; h < 6; h++) {
      const dx = q.x - HOLES[h][0], dy = q.y - HOLES[h][1], d = dx * dx + dy * dy, r = HOLES[h][2];
      if (d < r * r) return drop(S, q, h, hear);
      if (d < nd) { nd = d; near = h; }
    }
    for (const g of SEGS) {
      const k = clamp(((q.x - g[0]) * g[2] + (q.y - g[1]) * g[3]) / g[4], 0, 1), dx = q.x - g[0] - k * g[2], dy = q.y - g[1] - k * g[3], d2 = dx * dx + dy * dy;
      if (d2 >= R * R || d2 === 0) continue;
      const d = Math.sqrt(d2), nx = dx / d, ny = dy / d; q.x += nx * (R - d); q.y += ny * (R - d);
      const vn = q.vx * nx + q.vy * ny; if (vn >= 0) continue;
      // along the cushion, side spin and rubber grip each other: at most as much as stops them slipping
      const J = -(1 + E_C) * vn, tx = ny, ty = -nx, slip = q.vx * tx + q.vy * ty + q.w, f = clamp(-slip * 2 / 7, -MU_C * J, MU_C * J);
      q.vx += J * nx + f * tx; q.vy += J * ny + f * ty; q.w += 2.5 * f;
      const sn = q.sx * nx + q.sy * ny; if (sn < 0) { q.sx -= (1 + KEEP) * sn * nx; q.sy -= (1 + KEEP) * sn * ny; }
      if (S.first >= 0) S.railAfter = true;
      if (q.n > 0) (S.rails ||= {})[q.n] = 1;
      if (hear && vn < -90) hear('rail', Math.min(1, -vn / 4000));
    }
    if (q.x < -R || q.x > W + R || q.y < -R || q.y > H + R) drop(S, q, near, hear);   // past the jaws: it can only be in the pocket
  }
  function drop(S, q, h, hear) { const v = Math.sqrt(q.vx * q.vx + q.vy * q.vy); q.in = true; q.on = false; q.vx = q.vy = q.sx = q.sy = q.w = 0; q.at = S.t; q.hole = h; S.pots.push(q.n); hear?.('pot', Math.min(1, 0.3 + v / 3000), q.n); }
  function run(balls, push) { const S = begin(balls, push); while (!S.done) step(S); return S; }
  const free = (balls, x, y) => balls.every(q => q.in || q.n === 0 || (q.x - x) * (q.x - x) + (q.y - y) * (q.y - y) > 4 * R * R + 1);
  const inside = (x, y, kitchen) => [clamp(x, R + 1, kitchen ? HEAD : W - R - 1), clamp(y, R + 1, H - R - 1)];
  return { W, H, R, HZ, DT, HEAD, FOOT, VMAX, CURVE, HOLES, CUSHIONS, CM, SM, clamp, kind, rack, begin, push, step, run, energy, free, inside, r3 };
})();

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update(), decide(pi, 'shoot', {}) → Promise<shot>, shot(info), fx(name, pi) }
//   shot = { a: direction (radians), p: power 0–1, side, top: spin -1–1, x, y: where the cue ball is put down (ball in hand only) }
class PoolGame {
  constructor({ players, level = 1 }, io) {
    this.io = io; this.gen = 0;
    this.st = {
      players: players.map((p, i) => ({ id: p.id || 'p' + i, name: p.name, kind: p.kind, team: i % 2 })),
      balls: POOL.rack(), turn: Math.random() < 0.5 ? 0 : 1, groups: [null, null], hand: 2, brk: true, level,   // hand: 0 = play it where it lies, 1 = anywhere, 2 = behind the line
      msg: '', log: [], over: false, winner: -1, left: 0, seq: 0, shots: 0, pend: null,
    };
    this.st.msg = `${this.P(this.st.turn).name} to break`; GameLog.add(this.st, this.st.msg);
  }
  static restore(st, io) { const g = Object.create(PoolGame.prototype); g.io = io; g.gen = 0; g.st = st; return g; }
  sleep(ms) { const g = this.gen; return new Promise((res, rej) => setTimeout(() => (g === this.gen ? res() : rej(PoolGame.ABORT)), ms)); }
  up() { this.st.seq++; this.io.update(); }
  stop() { this.gen++; }
  P(pi) { return this.st.players[pi]; }
  names(t) { return this.st.players.filter(p => p.team === t).map(p => p.name).join(' & '); }
  ball(n) { return this.st.balls.find(b => b.n === n); }
  // the balls this side may hit first
  targets(t = this.P(this.st.turn).team, st = this.st) { return PoolGame.legal(st, t); }
  static legal(st, t) {
    const on = st.balls.filter(b => !b.in && b.n > 0), g = st.groups[t]; if (!g) return on.filter(b => b.n !== 8);
    const own = on.filter(b => POOL.kind(b.n) === g); return own.length ? own : on.filter(b => b.n === 8);
  }

  async run() { try { await this.loop(); } catch (e) { if (e !== PoolGame.ABORT) console.error(e); } }
  async loop() {
    const st = this.st;
    this.up();
    while (!st.over) {
      const pi = st.turn, p = this.P(pi);
      if (!st.pend) {   // (a shot that was still rolling when the game was closed is played out again)
        let shot;
        if (p.kind === 'cpu') { await this.sleep(500); shot = await this.think(pi); }
        else { const g = this.gen; shot = await this.io.decide(pi, 'shoot', {}); if (g !== this.gen) throw PoolGame.ABORT; }
        st.pend = this.clean(shot) || this.clean(this.aiShot(pi)) || { a: 0, p: 0.4, side: 0, top: 0, x: this.ball(0).x, y: this.ball(0).y };
      }
      const { info, sim } = this.roll(pi, st.pend);
      this.io.shot(info);
      this.up();
      await this.sleep(PoolGame.WIND + sim.t / POOL.HZ * 1000 + 350);
      this.apply(pi, sim);
      this.up();
      await this.sleep(st.over ? 0 : 250);
    }
  }
  // a shot from anywhere (another phone included): made safe, or null
  clean(s) {
    const st = this.st, c = this.ball(0); if (!s || !Number.isFinite(s.a) || !Number.isFinite(s.p)) return null;
    const n = v => (Number.isFinite(v) ? POOL.clamp(v, -1, 1) : 0), out = { a: s.a, p: POOL.clamp(s.p, 0, 1), side: n(s.side), top: n(s.top), x: c.x, y: c.y };
    if (st.hand && Number.isFinite(s.x) && Number.isFinite(s.y)) { const [x, y] = POOL.inside(s.x, s.y, st.hand === 2); if (!POOL.free(st.balls, x, y)) return null; out.x = POOL.r3(x); out.y = POOL.r3(y); }
    return out;
  }
  layout(x, y) { return this.st.balls.filter(b => !b.in).map(b => (b.n ? [b.n, b.x, b.y] : [0, x ?? b.x, y ?? b.y])); }
  roll(pi, shot) {
    const balls = this.layout(shot.x, shot.y), push = POOL.push(shot), sim = POOL.run(balls, push);
    return { sim, info: { seq: this.st.shots + 1, who: pi, balls, push, a: shot.a, p: shot.p } };
  }

  // the rules: what a finished shot means. Changes nothing.
  judge(sim, t, st = this.st) {
    const opp = 1 - t, g = st.groups[t], own = this.targets(t, st).map(b => b.n), scratch = sim.pots.includes(0), pots = sim.pots.filter(n => n > 0), eight = pots.includes(8);
    const foul = scratch ? 'the white ball went in' : sim.first < 0 ? 'no ball was hit' : !st.brk && !own.includes(sim.first) ? (g ? (own[0] === 8 ? 'the 8 has to be hit first' : `a ${g === 's' ? 'solid' : 'stripe'} has to be hit first`) : 'the 8 may not be hit first') : !pots.length && !sim.railAfter ? 'nothing reached a cushion' : null;
    let groups = null;
    if (!g && !st.brk && !foul && !eight && pots.length) { const k = POOL.kind(pots[0]); groups = []; groups[t] = k; groups[opp] = k === 's' ? 't' : 's'; }   // the first ball to drop decides
    const mine = (groups || st.groups)[t], good = pots.filter(n => n !== 8 && (!mine || POOL.kind(n) === mine)).length;
    const win = eight && !st.brk ? (g && own[0] === 8 && !foul ? t : opp) : -1;
    return { foul, scratch, pots, eight, groups, win, keep: !foul && (good > 0 || (eight && st.brk)), respot: eight && st.brk };
  }
  apply(pi, sim) {
    const st = this.st, p = this.P(pi), t = p.team, j = this.judge(sim, t), wasBreak = st.brk;
    for (const q of sim.b) { const b = this.ball(q.n); b.x = POOL.r3(q.x); b.y = POOL.r3(q.y); if (q.in) b.in = true; }
    st.pend = null; st.shots++; st.brk = false; st.hand = 0;
    const word = n => (n === 8 ? 'the 8' : `${n}`), notes = [];
    if (j.pots.length) notes.push(`${j.pots.map(word).join(', ')} in`);
    if (j.respot) { const b = this.ball(8); b.in = false; [b.x, b.y] = this.spot(POOL.FOOT, POOL.H / 2, 8); notes.push('the 8 goes back on its spot'); }
    if (j.groups) { st.groups = j.groups; notes.push(`${this.names(t)} ${p.name === 'You' || this.st.players.length > 2 ? 'play' : 'plays'} ${j.groups[t] === 's' ? 'solids' : 'stripes'}`); }
    if (j.foul) notes.push(`foul: ${j.foul}`);
    const line = `${p.name}: ${notes.length ? notes.join(', ') : wasBreak ? 'break' : 'nothing in'}`;
    st.msg = line; GameLog.add(st, line);
    if (j.win >= 0) {
      st.over = true; st.winner = j.win; st.left = st.balls.filter(b => !b.in && b.n > 0 && b.n !== 8 && (!st.groups[1 - j.win] || POOL.kind(b.n) === st.groups[1 - j.win])).length;
      const w = this.names(j.win), why = j.win === t ? 'the 8 is in' : j.foul ? 'the 8 went in on a foul' : 'the 8 went in too early';
      st.msg = `${w} ${w === 'You' || w.includes(' & ') ? 'win' : 'wins'} — ${why}`; GameLog.add(st, st.msg);
      this.io.fx('winner', st.players.findIndex(q => q.team === j.win)); return;
    }
    const c = this.ball(0);
    if (j.foul) {
      st.hand = 1; if (c.in) { c.in = false; [c.x, c.y] = this.spot(POOL.HEAD, POOL.H / 2, 0); }
      st.msg = `${line} — ball in hand`;
    }
    if (!j.keep) st.turn = (pi + 1) % st.players.length;
    else if (!st.over) GameLog.add(st, `${p.name} keeps the turn`);
  }
  spot(x, y, n) {   // the nearest free place along the long string
    const ok = (a, b) => this.st.balls.every(q => q.in || q.n === n || Math.hypot(q.x - a, q.y - b) > 2 * POOL.R + 0.5);
    for (let r = 0; r < 900; r += 6) for (const [a, b] of [[x + r, y], [x - r, y], [x, y + r], [x, y - r]]) if (a > 40 && a < POOL.W - 40 && b > 40 && b < POOL.H - 40 && ok(a, b)) return [a, b];
    return [x, y];
  }

  /* ---- computer player: lines up real pots, tries them on a copy of the table, plays the best with a human wobble ---- */
  // every straight pot: how far off the aim may be (radians) before it misses
  static pots(balls, cx, cy, targets) {
    const { R, W, H, HOLES } = POOL, out = [], live = balls.filter(b => !b.in && b.n > 0);
    const clear = (x0, y0, x1, y1, skip, r = 2 * R) => { const dx = x1 - x0, dy = y1 - y0, L = dx * dx + dy * dy || 1; return live.every(b => { if (b.n === skip) return true; const k = POOL.clamp(((b.x - x0) * dx + (b.y - y0) * dy) / L, 0, 1), ex = b.x - x0 - k * dx, ey = b.y - y0 - k * dy; return ex * ex + ey * ey > r * r; }); };
    for (const b of targets) HOLES.forEach((h, i) => {
      const mid = i === 1 || i === 4, hx = mid ? W / 2 : h[0] < 0 ? 14 : W - 14, hy = mid ? (h[1] < 0 ? -4 : H + 4) : h[1] < 0 ? 14 : H - 14, dx = hx - b.x, dy = hy - b.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
      const open = mid ? Math.abs(uy) : (Math.abs(ux) + Math.abs(uy)) / 1.4142, tol = mid ? 40 * open - 14 : 34 * open - 3; if (tol < 4) return;
      const gx = b.x - ux * 2 * R, gy = b.y - uy * 2 * R, vx = gx - cx, vy = gy - cy, D = Math.hypot(vx, vy) || 1, cut = (vx * ux + vy * uy) / D; if (cut < 0.17) return;
      if (gx < R - 1 || gx > W - R + 1 || gy < R - 1 || gy > H - R + 1 || !clear(b.x, b.y, hx - ux * 20, hy - uy * 20, b.n) || !clear(cx, cy, gx, gy, b.n)) return;
      out.push({ n: b.n, h: i, a: Math.atan2(vy, vx), D, d, cut, tol: tol * 2 * R * cut / (Math.max(D, 60) * Math.max(d, 40)) });
    });
    return out.sort((p, q) => q.tol - p.tol);
  }
  *plan(pi) {
    const st = this.st, t = this.P(pi).team, lv = POOL.clamp(st.level ?? 1, 0, 2), rnd = k => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5 * k, c = this.ball(0), want = this.targets(t);
    if (st.brk) {
      const y = POOL.H / 2 + (lv ? rnd(200) : 0), x = POOL.HEAD - 20; return { a: Math.atan2(POOL.H / 2 - y, POOL.FOOT - x) + rnd([0.02, 0.008, 0.003][lv]), p: [0.72, 0.88, 0.97][lv], side: 0, top: lv ? -0.1 : 0, x, y };
    }
    let spots = [[c.x, c.y]];
    if (st.hand) {   // behind each ball, in line with each pocket
      spots = [];
      for (const b of want) for (const h of POOL.HOLES) { const d = Math.hypot(h[0] - b.x, h[1] - b.y) || 1, ux = (h[0] - b.x) / d, uy = (h[1] - b.y) / d; for (const back of [200, 340]) for (const off of [0, 0.35, -0.35]) { const vx = ux * Math.cos(off) - uy * Math.sin(off), vy = ux * Math.sin(off) + uy * Math.cos(off), x = b.x - vx * back, y = b.y - vy * back, [ix, iy] = POOL.inside(x, y, st.hand === 2); if (ix === x && iy === y && POOL.free(st.balls, x, y)) spots.push([x, y]); } }
      if (!spots.length) for (let i = 0; i < 40; i++) { const [x, y] = POOL.inside(Math.random() * POOL.W, Math.random() * POOL.H, st.hand === 2); if (POOL.free(st.balls, x, y)) spots.push([x, y]); }
    }
    let cands = spots.flatMap(([x, y]) => PoolGame.pots(st.balls, x, y, want).map(q => ({ ...q, x, y }))).sort((p, q) => q.tol - p.tol).slice(0, [4, 6, 9][lv]);
    if (lv === 0 && cands.length > 1 && Math.random() < 0.45) cands = cands.slice(1);   // a beginner doesn't always see the easiest ball
    const sigma = [0.03, 0.0125, 0.0022][lv]; let best = null, bv = -1e9;
    const judge = (shot, tol) => {
      const sim = POOL.run(this.layout(shot.x, shot.y), POOL.push(shot)), j = this.judge(sim, t); let v = j.foul ? -60 : 0;
      if (j.win === t) v += 1000; else if (j.win >= 0) v -= 1000;
      if (j.keep) v += 100 * (tol ? 1 - Math.exp(-Math.pow(tol / sigma, 2) * 1.5) : 0.25);
      if (j.win < 0 && !j.foul && lv) {   // what does it leave?
        const left = { balls: sim.b.concat(st.balls.filter(b => b.in)), groups: j.groups || st.groups }, q = left.balls.find(b => b.n === 0), side = j.keep ? t : 1 - t, next = PoolGame.pots(left.balls, q.x, q.y, this.targets(side, left))[0], ch = next ? 1 - Math.exp(-Math.pow(next.tol / 0.008, 2)) : 0;
        v += j.keep ? ch * [0, 15, 40][lv] : -ch * [0, 8, 25][lv];
      }
      v += Math.random() * 3 - shot.p * 4; if (v > bv) { bv = v; best = shot; }
    };
    const spins = [[[0, 0]], [[0, 0], [0, -0.5]], [[0, 0], [0, -0.7], [0, 0.6], [0.5, 0], [-0.5, 0]]][lv];
    for (const q of cands) {
      const need = POOL.clamp(Math.pow(Math.sqrt(2 * 210 * (q.D + q.d / (q.cut * q.cut)) * 1.5) / (POOL.VMAX - 260), 1 / POOL.CURVE) + 0.05, 0.16, 0.8);
      for (const k of lv === 2 ? [1, 1.35] : [1.2]) for (const [side, top] of spins) { judge({ a: q.a, p: Math.min(1, need * k), side, top, x: q.x, y: q.y }, q.tol); yield; }
    }
    if (bv < 20) for (let i = 0; i < [10, 24, 44][lv]; i++) {   // no pot worth it: any legal hit, straight or off a cushion, that leaves little
      const [x, y] = spots[Math.floor(Math.random() * spots.length)], b = want[Math.floor(Math.random() * want.length)], k = i % 3, bx = k === 1 && i % 2 ? 2 * (i % 4 === 1 ? 28 : POOL.W - 28) - b.x : b.x, by = k === 2 ? 2 * (i % 2 ? 28 : POOL.H - 28) - b.y : b.y;
      judge({ a: Math.atan2(by - y, bx - x) + rnd(0.05), p: 0.25 + Math.random() * 0.4, side: 0, top: 0, x, y }, 0); yield;
    }
    best ||= { a: Math.random() * 6.28, p: 0.4, side: 0, top: 0, x: spots[0][0], y: spots[0][1] };
    return { ...best, a: best.a + rnd(sigma * 1.7), p: POOL.clamp(best.p * (1 + rnd([0.14, 0.07, 0.025][lv])), 0.08, 1) };
  }
  aiShot(pi) { const it = this.plan(pi); for (;;) { const r = it.next(); if (r.done) return r.value; } }
  async think(pi) {   // in small bites, so the screen never freezes
    const it = this.plan(pi), t0 = Date.now(); for (;;) { const s = Date.now(); let r; do { r = it.next(); if (r.done) { await this.sleep(Math.max(0, 600 - (Date.now() - t0))); return r.value; } } while (Date.now() - s < 10); await this.sleep(0); }
  }
  auto(pi) { return this.aiShot(pi); }   // a person whose time ran out
  forfeit(pi) { const p = this.P(pi); if (p && p.kind === 'human') { p.kind = 'cpu'; GameLog.add(this.st, `${p.name} left — a computer plays on`); } }
}
PoolGame.ABORT = Symbol('abort');
PoolGame.WIND = 550;   // the cue draws back and strikes before the ball moves

/* ======================================================================================= */
/*  View                                                                                   */
/* ======================================================================================= */
const PoolView = (() => {
  const esc = s => UI.esc(s), { W, H, R, HOLES } = POOL, M = 122, TW = W + 2 * M, TH = H + 2 * M, still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const HUE = ['#fbf7ec', '#f2b51d', '#2456c4', '#d8322a', '#6a35a8', '#ee7420', '#15803f', '#8c1f2b', '#17181c'];
  const colour = n => HUE[n > 8 ? n - 8 : n], sideName = g => (g === 's' ? 'Solids' : g === 't' ? 'Stripes' : 'Open');
  const isMine = (st, me, t) => st.players[me]?.team === t;

  function hudHTML(st, me) {
    const box = t => {
      const g = st.groups[t], nums = g === 's' ? [1, 2, 3, 4, 5, 6, 7] : g === 't' ? [9, 10, 11, 12, 13, 14, 15] : [], left = nums.filter(n => !st.balls[n].in).length, up = !st.over && st.players[st.turn].team === t;
      return `<div class="pool-team t${t}${isMine(st, me, t) ? ' me' : ''}${up ? ' up' : ''}"><strong>${st.players.filter(p => p.team === t).map(p => esc(p.name)).join(' &amp; ')}</strong><span class="pool-g">${sideName(g)}${g ? ` · ${left ? left + ' left' : 'on the 8'}` : ''}</span>`
        + `<span class="pool-dots" aria-hidden="true">${nums.map(n => `<i class="${n > 8 ? 'st' : ''}${st.balls[n].in ? ' in' : ''}" style="--b:${colour(n)}"></i>`).join('') + (g ? `<i class="e${left ? ' wait' : ''}" style="--b:${colour(8)}"></i>` : '')}</span></div>`;
    };
    return box(0) + box(1);
  }

  // o: { canShoot(), onShoot(shot), onAim?(shot), reserve('beside' | 'stack') → px kept free below }
  function mount(root, o) {
    root.innerHTML = `<div class="pool-hud"></div><p class="pool-msg"></p>
      <div class="pool-table"><canvas tabindex="0" role="application"></canvas>
        <div class="pool-spin" role="dialog" aria-label="Spin" hidden><div class="pool-big" tabindex="0" role="application"><i></i></div><p>Where the cue hits the white ball</p><div><button type="button" class="b b-ghost" data-s="0">Centre</button><button type="button" class="b b-raise" data-s="1">Done</button></div></div></div>
      <div class="pool-pow" tabindex="0" role="slider" aria-label="Power" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span>Pull</span><div class="pool-fill"></div><div class="pool-stick"></div><b></b></div>
      <div class="pool-bar"><button type="button" class="pool-sb" aria-haspopup="dialog" aria-expanded="false"><i><u></u></i><span>Spin</span></button>
        <button type="button" class="pool-n" data-n="-1" aria-label="Aim a little to the left">‹</button><div class="pool-fine" tabindex="0" role="slider" aria-label="Fine aim" aria-valuemin="0" aria-valuemax="360" aria-valuenow="0"><span>Fine aim</span></div><button type="button" class="pool-n" data-n="1" aria-label="Aim a little to the right">›</button></div>`;
    const $ = s => root.querySelector(s), cv = $('canvas'), ctx = cv.getContext('2d'), hud = $('.pool-hud'), msg = $('.pool-msg'), box = $('.pool-table'), pow = $('.pool-pow'), fill = $('.pool-fill'), stick = $('.pool-stick'), pct = pow.querySelector('b'), bar = $('.pool-bar'), fine = $('.pool-fine'), pop = $('.pool-spin'), big = $('.pool-big'), sb = $('.pool-sb');
    let st = null, me = -1, land = false, dpr = 1, bg = null, dead = false, raf = 0, hudH = '', width = 0, height = 0;
    let ang = 0, p = 0, side = 0, top = 0, cue = { x: 0, y: 0 }, turnOf = -1, fineAt = 0, away = null, sentAt = 0;
    let play = null, rest = null, queue = null, look = [], dirty = true;
    const mine = () => !!(st && !st.over && !play && st.turn === me && o.canShoot() && st.shots >= (rest?.seq ?? 0));

    /* ---- table picture ---- */
    // table → canvas: lying down as it is, or standing with the breaking end at the bottom
    const base = (g, k) => (land ? g.setTransform(k, 0, 0, k, M * k, M * k) : g.setTransform(0, -k, k, 0, M * k, (W + M) * k));
    const scr = (x, y) => (land ? [x, y] : [-y, x]);   // a direction on the screen, in table terms
    // Painted once per size: a lit tournament table with polished rails, brass corners, leather pockets and woven cloth.
    function paint() {
      bg = document.createElement('canvas'); bg.width = cv.width; bg.height = cv.height;
      const g = bg.getContext('2d'), k = cv.width / (land ? TW : TH); base(g, k);
      const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
      const lin = (x0, y0, x1, y1, ...c) => { const l = g.createLinearGradient(x0, y0, x1, y1); c.forEach(([at, col]) => l.addColorStop(at, col)); return l; };
      const rad = (x, y, r0, r1, ...c) => { const l = g.createRadialGradient(x, y, r0, x, y, r1); c.forEach(([at, col]) => l.addColorStop(at, col)); return l; };
      let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;   // the same grain every time
      const IN = 40, RAIL = M - IN;                        // the rails end where the cushions begin

      /* polished rails, lit along the middle, with a fine grain that runs their length */
      g.save(); rr(-M, -M, TW, TH, 92); g.clip(); g.fillStyle = '#8a3f1c'; g.fillRect(-M, -M, TW, TH);
      const across = [[0, '#5e2510'], [.16, '#a14f22'], [.42, '#d98445'], [.6, '#b4602b'], [.88, '#7c3516'], [1, '#48190a']];
      const rail = (len, place) => {
        g.save(); place(); g.beginPath(); g.moveTo(0, 0); g.lineTo(len, 0); g.lineTo(len - M, M); g.lineTo(M, M); g.closePath(); g.clip();
        g.fillStyle = lin(0, 0, 0, RAIL, ...across); g.fillRect(0, 0, len, M);
        for (let i = 0; i < 46; i++) { const y = rnd() * RAIL, a = rnd() * 9, x = rnd() * len, w = 200 + rnd() * 900; g.strokeStyle = rnd() < .55 ? `rgba(62,20,6,${.1 + rnd() * .2})` : `rgba(255,205,150,${.05 + rnd() * .12})`; g.lineWidth = 1 + rnd() * 2.6; g.beginPath(); g.moveTo(x - w, y); g.bezierCurveTo(x - w * .4, y + a, x + w * .3, y - a, x + w, y + a / 2); g.stroke(); }
        g.fillStyle = lin(0, RAIL * .22, 0, RAIL * .52, [0, 'rgba(255,255,255,0)'], [.5, 'rgba(255,240,220,.34)'], [1, 'rgba(255,255,255,0)']); g.fillRect(0, 0, len, RAIL);
        g.restore();
      };
      rail(TW, () => g.translate(-M, -M)); rail(TW, () => { g.translate(W + M, H + M); g.rotate(Math.PI); });
      rail(TH, () => { g.translate(W + M, -M); g.rotate(Math.PI / 2); }); rail(TH, () => { g.translate(-M, H + M); g.rotate(-Math.PI / 2); });
      g.restore();
      g.lineWidth = 6; g.strokeStyle = 'rgba(255,214,160,.5)'; rr(-M + 5, -M + 5, TW - 10, TH - 10, 88); g.stroke();
      g.lineWidth = 7; g.strokeStyle = '#e2b659'; rr(-IN - 5, -IN - 5, W + 2 * IN + 10, H + 2 * IN + 10, 14); g.stroke();   // brass line round the cloth

      /* cloth: bright, warm in the middle under two lamps, with a visible weave */
      const CL = ['#2fd393', '#14b277', '#07895a'];
      g.fillStyle = CL[2]; g.fillRect(-IN, -IN, W + 2 * IN, H + 2 * IN);
      g.fillStyle = rad(W / 2, H / 2, 60, W * .6, [0, CL[0]], [.55, CL[1]], [1, CL[2]]); g.fillRect(0, 0, W, H);
      for (const x of [W * .27, W * .73]) { g.fillStyle = rad(x, H / 2, 10, H * .62, [0, 'rgba(225,255,215,.3)'], [.5, 'rgba(200,255,215,.1)'], [1, 'rgba(200,255,215,0)']); g.fillRect(0, 0, W, H); }
      const n = 128, t = document.createElement('canvas'); t.width = t.height = n; const q = t.getContext('2d'), px = q.createImageData(n, n);
      for (let i = 0; i < n * n; i++) { const v = rnd() < .5 ? 0 : 255, weave = ((i % n) + (i / n | 0)) % 4 < 2 ? 5 : 0; px.data[i * 4] = px.data[i * 4 + 1] = px.data[i * 4 + 2] = v; px.data[i * 4 + 3] = rnd() * 13 + weave; }
      q.putImageData(px, 0, 0); g.save(); g.beginPath(); g.rect(0, 0, W, H); g.clip(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = g.createPattern(t, 'repeat'); g.fillRect(0, 0, bg.width, bg.height); g.restore();
      g.strokeStyle = 'rgba(255,255,255,.42)'; g.lineWidth = 3.5; g.beginPath(); g.moveTo(POOL.HEAD, 0); g.lineTo(POOL.HEAD, H); g.stroke();
      for (const x of [POOL.HEAD, POOL.FOOT]) { g.fillStyle = 'rgba(255,255,255,.6)'; g.beginPath(); g.arc(x, H / 2, 7, 0, 7); g.fill(); }

      /* pockets: leather collar, brass rim, then down into the dark */
      for (const [x, y, r] of HOLES) {
        g.fillStyle = rad(x, y, r, r + 24, [0, '#1b0d07'], [.55, '#4a2a19'], [1, '#26120a']); g.beginPath(); g.arc(x, y, r + 22, 0, 7); g.fill();
        g.lineWidth = 6; g.strokeStyle = lin(x - r, y - r, x + r, y + r, [0, '#fff0bd'], [.35, '#d9a441'], [.65, '#8f6320'], [1, '#f3d27e']); g.beginPath(); g.arc(x, y, r + 20, 0, 7); g.stroke();
        g.fillStyle = rad(x, y, r * .2, r + 7, [0, '#000'], [.72, '#060404'], [.9, '#1d120c'], [1, '#3a2417']); g.beginPath(); g.arc(x, y, r + 7, 0, 7); g.fill();
      }

      /* cushions: a soft shadow on the cloth, then rubber that catches the light on its nose */
      POOL.CUSHIONS.forEach(c => {
        const path = () => { g.beginPath(); c.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); }, [ax, ay] = c[1], [bx, by] = c[2], flat = Math.abs(ay - by) < 1;
        const nx = flat ? 0 : ax < W / 2 ? 1 : -1, ny = flat ? (ay < H / 2 ? 1 : -1) : 0;   // from the rail towards the cloth
        g.save(); g.shadowColor = 'rgba(0,45,25,.6)'; g.shadowBlur = 20 * k; { const v = land ? [nx, ny] : [ny, -nx]; g.shadowOffsetX = (v[0] * 9 + 3) * k; g.shadowOffsetY = (v[1] * 9 + 4) * k; } path(); g.fillStyle = CL[2]; g.fill(); g.restore();
        g.fillStyle = lin(ax - nx * IN, ay - ny * IN, ax, ay, [0, '#056644'], [.45, '#0c9a65'], [.85, '#2fcf90'], [1, '#6ff0bb']); path(); g.fill();
        g.lineWidth = 4; g.lineCap = 'round'; g.strokeStyle = 'rgba(200,255,228,.75)'; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
      });

      /* mother-of-pearl diamonds */
      const gem = (x, y) => { const d = 13, e = 8.5; g.save(); g.translate(x, y); g.fillStyle = 'rgba(40,12,2,.55)'; g.beginPath(); g.moveTo(0, -d - 3); g.lineTo(e + 3, 0); g.lineTo(0, d + 3); g.lineTo(-e - 3, 0); g.fill(); g.fillStyle = lin(-e, -d, e, d, [0, '#fff'], [.5, '#f7e9ff'], [1, '#c9f0ea']); g.beginPath(); g.moveTo(0, -d); g.lineTo(e, 0); g.lineTo(0, d); g.lineTo(-e, 0); g.fill(); g.restore(); };
      const mid = IN + RAIL / 2 + 2;
      for (let i = 1; i < 8; i++) if (i !== 4) for (const y of [-mid, H + mid]) gem(W * i / 8, y);
      for (let i = 1; i < 4; i++) for (const x of [-mid, W + mid]) gem(x, H * i / 4);
    }

    /* ---- balls: a real little sphere that turns as it rolls ---- */
    // each ball remembers two directions fixed to it: q through its number, a through the ends of its stripe (z points at us)
    const face = n => (look[n] ||= { q: [0, 0, 1], a: [...scr(0, -1), 0] });
    function spinBall(f, dx, dy, dw) {   // turned as if the top moved by dx, dy (mm), and by dw about the upright axis
      const d = Math.hypot(dx, dy);
      const turn = (v, ux, uy, t) => { const c = Math.cos(t), s = Math.sin(t), l = v[0] * ux + v[1] * uy, nl = l * c + v[2] * s, nz = v[2] * c - l * s; return [v[0] + (nl - l) * ux, v[1] + (nl - l) * uy, nz]; };
      for (const k of ['q', 'a']) { let v = f[k]; if (d > 1e-4) v = turn(v, dx / d, dy / d, d / R); if (dw) { const c = Math.cos(dw / R), s = Math.sin(dw / R); v = [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; } const m = Math.hypot(...v) || 1; f[k] = v.map(x => x / m); }
    }
    // the outline of a round patch (half-angle t) about direction v; what lies round the back is folded onto the rim
    function patchPath(g, v, t) {
      const s = Math.abs(v[2]) < .9 ? [0, 0, 1] : [1, 0, 0]; let u = [v[1] * s[2] - v[2] * s[1], v[2] * s[0] - v[0] * s[2], v[0] * s[1] - v[1] * s[0]]; const m = Math.hypot(...u); u = u.map(x => x / m);
      const w = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]], ct = Math.cos(t), sn = Math.sin(t); let seen = false; g.beginPath();
      for (let i = 0; i < 28; i++) {
        const c = Math.cos(i * Math.PI / 14) * sn, e = Math.sin(i * Math.PI / 14) * sn; let x = v[0] * ct + u[0] * c + w[0] * e, y = v[1] * ct + u[1] * c + w[1] * e; const z = v[2] * ct + u[2] * c + w[2] * e;
        if (z < 0) { const l = Math.hypot(x, y) || 1; x /= l; y /= l; } else seen = true;
        i ? g.lineTo(x * R, y * R) : g.moveTo(x * R, y * R);
      }
      g.closePath(); return seen;
    }
    function drawBall(g, n, x, y, scale = 1) {
      const f = face(n), [sx, sy] = scr(5, 9), [hx, hy] = scr(-.36, -.42);
      g.save(); g.translate(x, y); if (scale !== 1) g.scale(scale, scale);
      const sh = g.createRadialGradient(sx, sy, R * .55, sx, sy, R * 1.4); sh.addColorStop(0, 'rgba(0,30,15,.62)'); sh.addColorStop(1, 'rgba(0,30,15,0)'); g.fillStyle = sh; g.beginPath(); g.arc(sx, sy, R * 1.4, 0, 7); g.fill();
      g.fillStyle = colour(n); g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
      if (n > 8) { g.fillStyle = HUE[0]; for (const s of [1, -1]) if (patchPath(g, f.a.map(v => v * s), .82)) g.fill(); }
      if (n) {
        if (f.q[2] > -.45 && patchPath(g, f.q, .56)) { g.fillStyle = HUE[0]; g.fill(); }
        if (f.q[2] > .3) {
          const [qx, qy, qz] = f.q, t = Math.atan2(qy, qx); g.save(); g.translate(qx * R, qy * R); g.rotate(t); g.scale(Math.max(.2, qz), 1); g.rotate(-t); if (!land) g.rotate(Math.PI / 2);
          g.fillStyle = '#17181c'; g.font = `800 ${n > 9 ? 17 : 20}px Inter, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n, 0, 1); g.restore();
        }
      } else if (f.q[2] > -.2 && patchPath(g, f.q, .16)) { g.fillStyle = '#d8322a'; g.fill(); }
      const s = g.createRadialGradient(hx * R, hy * R, 1, hx * R * .4, hy * R * .4, R * 1.12); s.addColorStop(0, 'rgba(255,255,255,.5)'); s.addColorStop(.25, 'rgba(255,255,255,.12)'); s.addColorStop(.65, 'rgba(0,0,0,.03)'); s.addColorStop(1, 'rgba(0,0,0,.4)');
      g.fillStyle = s; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,255,255,.88)'; g.beginPath(); g.ellipse(hx * R * 1.25, hy * R * 1.25, R * .2, R * .13, land ? -.7 : .9, 0, 7); g.fill(); g.restore();   // (the small highlight is the lamp's reflection)
    }
    function drawCue(g, x, y, a, gap) {
      g.save(); g.translate(x, y); g.rotate(a); g.translate(-R - gap, 0);
      g.fillStyle = 'rgba(0,0,0,.25)'; const [ox, oy] = scr(8, 14), c = Math.cos(-a), s = Math.sin(-a); g.save(); g.translate(ox * c - oy * s, ox * s + oy * c); g.beginPath(); g.moveTo(0, -5); g.lineTo(-1150, -13); g.lineTo(-1150, 13); g.lineTo(0, 5); g.fill(); g.restore();
      const part = (x0, x1, w0, w1, col) => { g.fillStyle = col; g.beginPath(); g.moveTo(x0, -w0); g.lineTo(x1, -w1); g.lineTo(x1, w1); g.lineTo(x0, w0); g.fill(); };
      part(0, -10, 5, 5.5, '#3f8fd0'); part(-10, -34, 5.5, 6, '#f7f1e2'); part(-34, -700, 6, 10, '#dcb274'); part(-700, -1150, 10, 13, '#5b2417'); part(-700, -716, 10, 10, '#efe3c4'); part(-1000, -1012, 12, 12, '#efe3c4');
      g.restore();
    }

    /* ---- where the aim leads ---- */
    function trace(x, y, a, balls) {
      const ux = Math.cos(a), uy = Math.sin(a); let best = 1e9, hit = null;
      for (const [n, bx, by] of balls) { if (!n) continue; const fx = bx - x, fy = by - y, t = fx * ux + fy * uy; if (t <= 0) continue; const d2 = fx * fx + fy * fy - t * t; if (d2 > 4 * R * R) continue; const k = t - Math.sqrt(4 * R * R - d2); if (k < best) { best = k; hit = [n, bx, by]; } }
      const wall = Math.min(ux > 0 ? (W - R - x) / ux : ux < 0 ? (R - x) / ux : 1e9, uy > 0 ? (H - R - y) / uy : uy < 0 ? (R - y) / uy : 1e9);
      if (wall < best) { best = Math.max(0, wall); hit = null; }
      return { x: x + ux * best, y: y + uy * best, hit, ux, uy };
    }
    function drawAim(g, x, y, a, balls, full) {
      const t = trace(x, y, a, balls); g.save(); g.lineCap = 'round'; g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,.75)'; g.setLineDash(full ? [] : [14, 16]);
      g.beginPath(); g.moveTo(x + t.ux * (R + 4), y + t.uy * (R + 4)); g.lineTo(t.x, t.y); g.stroke();
      if (full) {
        g.beginPath(); g.arc(t.x, t.y, R - 2, 0, 7); g.lineWidth = 4; g.stroke();
        if (t.hit) {
          const nx = (t.hit[1] - t.x) / (2 * R), ny = (t.hit[2] - t.y) / (2 * R), c = t.ux * nx + t.uy * ny, bad = st && !st.brk && !targets().includes(t.hit[0]), L = 60 + 300 * c;
          g.lineWidth = 6; g.strokeStyle = bad ? '#ff7a6b' : '#ffe08a'; g.beginPath(); g.moveTo(t.hit[1], t.hit[2]); g.lineTo(t.hit[1] + nx * L, t.hit[2] + ny * L); g.stroke();
          const vx = t.ux - c * nx, vy = t.uy - c * ny, l = Math.hypot(vx, vy); if (l > .03) { g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.moveTo(t.x, t.y); g.lineTo(t.x + vx * 190, t.y + vy * 190); g.stroke(); }
          if (bad) { g.strokeStyle = '#ff7a6b'; g.lineWidth = 7; const q = R * .6; for (const s of [1, -1]) { g.beginPath(); g.moveTo(t.x - q, t.y - q * s); g.lineTo(t.x + q, t.y + q * s); g.stroke(); } }
        }
      }
      g.restore(); return t;
    }
    const targets = () => PoolGame.legal(st, st.players[me]?.team ?? 0).map(b => b.n);

    /* ---- one frame ---- */
    const resting = () => (rest && st.shots < rest.seq ? rest.balls : st.balls.filter(b => !b.in).map(b => [b.n, b.x, b.y]));
    function draw(now) {
      if (!st || !cv.width) return; if (!bg) paint();
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(bg, 0, 0); base(ctx, cv.width / (land ? TW : TH));
      if (play) {
        const S = play.S, u = play.f, wind = play.wind;
        for (const q of S.b) {
          if (q.in) { const k = (S.t - q.at) / 90; if (k < 1) { const h = HOLES[q.hole]; drawBall(ctx, q.n, q.x + (h[0] - q.x) * k, q.y + (h[1] - q.y) * k, 1 - k * .75); } }
          else drawBall(ctx, q.n, q.x + q.vx * u, q.y + q.vy * u);
        }
        const c = play.info.balls.find(b => b[0] === 0); if (c && (wind < 1 || play.after < 1)) { const pull = 24 + 150 * play.info.p; ctx.save(); if (wind >= 1) ctx.globalAlpha = 1 - play.after; drawCue(ctx, c[1], c[2], play.info.a, wind >= 1 ? 0 : wind < .72 ? 10 + pull * Math.sin(wind / .72 * Math.PI / 2) : (10 + pull) * (1 - (wind - .72) / .28)); ctx.restore(); }
        return;
      }
      const on = mine(), balls = resting(), far = !on && away && !st.over && st.turn === away.who && now - away.at < 2500 ? away : null;
      const C = on ? cue : far && Number.isFinite(far.x) ? far : null;
      if (on && st.hand === 2) { ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(0, 0, POOL.HEAD, H); }
      for (const b of balls) if (b[0] || !C) drawBall(ctx, ...b);
      if (C) {
        const ok = POOL.free(st.balls, C.x, C.y); if (ok) drawAim(ctx, C.x, C.y, on ? ang : far.a, balls, on);
        drawBall(ctx, 0, C.x, C.y);
        if (on && st.hand) { ctx.lineWidth = 6; ctx.strokeStyle = ok ? 'rgba(255,255,255,.85)' : '#ff5a4d'; ctx.setLineDash([16, 12]); ctx.beginPath(); ctx.arc(C.x, C.y, R + 14, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
        if (ok) drawCue(ctx, C.x, C.y, on ? ang : far.a, 12 + 150 * (on ? p : far.p || 0));
      }
    }
    function loop(now) {
      if (dead) return; raf = requestAnimationFrame(loop);
      if (play) { advance(now); draw(now); dirty = true; } else if (dirty || (away && now - away.at < 2700)) { dirty = false; draw(now); }
    }
    raf = requestAnimationFrame(loop);

    /* ---- playing a shot: the same physics, in real time ---- */
    function start(info) {
      if (play) finish(); away = null;
      play = { info, S: POOL.begin(info.balls, info.push), wind: still() ? 1 : 0, after: still() ? 1 : 0, last: null, acc: 0, f: 0, struck: false, heard: 0, run: POOL.run(info.balls, info.push) };
      p = 0; showPow(); render();
    }
    function advance(now) {
      const y = play, gap = y.last === null ? 0 : now - y.last; y.last = now;
      if (gap > 1200) return finish();                     // the phone was asleep: straight to where the balls stopped
      let dt = Math.min(50, gap);
      if (y.wind < 1) { y.wind = Math.min(1, y.wind + dt / PoolGame.WIND); return; }
      if (!y.struck) { y.struck = true; Sfx.tock(.35 + .6 * y.info.p); }
      y.after = Math.min(1, y.after + dt / 260); y.acc += dt / 1000;
      const hear = (t, v) => { if (t === 'pot') Sfx.chip(); else if (now - y.heard > 28 && v > .03) { y.heard = now; Sfx.tock(t === 'ball' ? Math.min(1, .15 + v) : v * .35); } };
      while (y.acc >= POOL.DT && !y.S.done) {
        y.acc -= POOL.DT; POOL.step(y.S, hear);
        for (const q of y.S.b) if (q.on) { const f = face(q.n); f.dx = (f.dx || 0) + q.sx * POOL.DT; f.dy = (f.dy || 0) + q.sy * POOL.DT; f.dw = (f.dw || 0) + q.w * POOL.DT; }
      }
      for (const f of look) if (f && (f.dx || f.dy || f.dw)) { spinBall(f, f.dx, f.dy, f.dw); f.dx = f.dy = f.dw = 0; }
      y.f = y.S.done ? 0 : y.acc;                          // between two steps, so it glides
      if (y.S.done) finish();
    }
    function finish() {
      const y = play; if (!y) return; play = null;
      rest = { seq: y.info.seq, balls: y.run.b.filter(q => !q.in).map(q => [q.n, q.x, q.y]) }; for (const n of y.run.pots) look[n] = null;
      dirty = true; render(); if (queue) { const q = queue; queue = null; start(q); }
    }

    /* ---- aiming ---- */
    const pt = e => { const r = cv.getBoundingClientRect(), k = (land ? TW : TH) / r.width, x = (e.clientX - r.left) * k - M, y = (e.clientY - r.top) * k - M; return land ? [x, y] : [W - y, x]; };
    const changed = () => { dirty = true; fineAria(); share(); };
    function share() { if (!o.onAim || !mine() || performance.now() - sentAt < 110) return; sentAt = performance.now(); o.onAim({ a: POOL.r3(ang), p: Math.round(p * 100) / 100, x: POOL.r3(cue.x), y: POOL.r3(cue.y) }); }
    const fineAria = () => { const d = Math.round(((land ? ang : ang - Math.PI / 2) * 180 / Math.PI % 360 + 360) % 360); fine.setAttribute('aria-valuenow', d); fine.setAttribute('aria-valuetext', d + ' degrees'); fine.style.setProperty('--o', (fineAt % 12) + 'px'); };
    const moveCue = (x, y) => { [cue.x, cue.y] = POOL.inside(x, y, st.hand === 2); changed(); note(); };
    let drag = null;
    cv.addEventListener('pointerdown', e => {
      if (!mine() || drag || (e.pointerType === 'mouse' && e.button)) return; e.preventDefault(); cv.focus({ preventScroll: true }); try { cv.setPointerCapture(e.pointerId); } catch {}
      closeSpin(); const [x, y] = pt(e), k = (land ? TW : TH) / cv.getBoundingClientRect().width, near = Math.hypot(x - cue.x, y - cue.y);
      drag = { id: e.pointerId, x, y, sx: e.clientX, sy: e.clientY, tap: true, ball: st.hand && near < Math.max(R * 1.6, 26 * k) };
      if (drag.ball) { drag.ox = cue.x - x; drag.oy = cue.y - y; }
    });
    cv.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id || !mine()) return; const [x, y] = pt(e); if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) drag.tap = false;
      if (drag.ball) moveCue(x + drag.ox, y + drag.oy);
      else {   // the line turns with the finger round the white ball; close to the ball it is kept from whipping round
        const ax = drag.x - cue.x, ay = drag.y - cue.y, bx = x - cue.x, by = y - cue.y, d = Math.max(260, Math.hypot(bx, by));
        ang += Math.atan2(ax * by - ay * bx, Math.max(ax * bx + ay * by, 0) + 1e-6) * Math.min(1, Math.hypot(bx, by) / d); changed();
      }
      drag.x = x; drag.y = y;
    });
    const drop = e => {
      if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null;
      if (d.tap && !d.ball && e.type === 'pointerup' && mine()) { const near = Math.hypot(d.x - cue.x, d.y - cue.y); if (near > R) { ang = Math.atan2(d.y - cue.y, d.x - cue.x); changed(); } }
    };
    cv.addEventListener('pointerup', drop); cv.addEventListener('pointercancel', drop); cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('wheel', e => { if (!mine()) return; e.preventDefault(); ang += Math.sign(e.deltaY || e.deltaX) * (e.shiftKey ? .0008 : .004); changed(); }, { passive: false });

    let fd = null, hold = 0;
    fine.addEventListener('pointerdown', e => { if (!mine()) return; e.preventDefault(); fd = { id: e.pointerId, x: e.clientX }; try { fine.setPointerCapture(e.pointerId); } catch {} });
    fine.addEventListener('pointermove', e => { if (!fd || e.pointerId !== fd.id || !mine()) return; const d = e.clientX - fd.x; fd.x = e.clientX; fineAt += d; ang += d * .0009; changed(); });
    for (const t of ['pointerup', 'pointercancel']) fine.addEventListener(t, () => { fd = null; });
    const nudge = d => { if (mine()) { fineAt += d * 3; ang += d * .0012; changed(); } };
    for (const b of root.querySelectorAll('.pool-n')) {
      const d = +b.dataset.n, stop = () => { clearInterval(hold); hold = 0; };
      b.addEventListener('pointerdown', () => { stop(); let n = 0; hold = setInterval(() => { if (++n > 6) nudge(d); }, 45); });
      for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, stop);
      b.addEventListener('click', () => nudge(d));
    }

    /* ---- power: pull back, let go ---- */
    function showPow() { const h = Math.round(p * 100); fill.style.height = h + '%'; stick.style.setProperty('--p', p); pct.textContent = h ? h + '%' : ''; pow.setAttribute('aria-valuenow', h); dirty = true; }
    const setPow = v => { p = POOL.clamp(v, 0, 1); showPow(); share(); };
    function shoot() {
      if (!mine() || p < .03) return; if (!POOL.free(st.balls, cue.x, cue.y)) { p = 0; showPow(); return note(); }
      const shot = { a: ang, p, side, top, x: cue.x, y: cue.y }; closeSpin(); side = top = 0; showSpin(); o.onShoot(shot); note();
    }
    let pd = null;
    pow.addEventListener('pointerdown', e => { if (!mine() || pd) return; e.preventDefault(); closeSpin(); pd = { id: e.pointerId, y: e.clientY, h: Math.max(120, pow.clientHeight - 40) }; try { pow.setPointerCapture(e.pointerId); } catch {} setPow(0); });
    pow.addEventListener('pointermove', e => { if (pd && e.pointerId === pd.id && mine()) setPow((e.clientY - pd.y - 4) / Math.min(pd.h, 320)); });
    pow.addEventListener('pointerup', e => { if (!pd || e.pointerId !== pd.id) return; pd = null; if (p >= .03) shoot(); else setPow(0); });
    pow.addEventListener('pointercancel', () => { pd = null; setPow(0); });

    /* ---- spin ---- */
    function showSpin() { for (const n of [big.firstChild, sb.querySelector('u')]) { n.style.left = 50 + side * 36 + '%'; n.style.top = 50 - top * 36 + '%'; } big.setAttribute('aria-label', `Spin: ${top > .05 ? 'top ' + Math.round(top * 100) : top < -.05 ? 'back ' + Math.round(-top * 100) : 'no top or back spin'}, ${side > .05 ? 'right ' + Math.round(side * 100) : side < -.05 ? 'left ' + Math.round(-side * 100) : 'no side spin'}. Arrow keys change it.`); sb.classList.toggle('set', !!(side || top)); }
    const setSpin = (x, y) => { const m = Math.max(1, Math.hypot(x, y)); side = Math.abs(x / m) < .06 ? 0 : x / m; top = Math.abs(y / m) < .06 ? 0 : y / m; showSpin(); };
    function closeSpin(back) { if (pop.hidden) return; pop.hidden = true; sb.setAttribute('aria-expanded', 'false'); if (back) sb.focus(); }
    sb.addEventListener('click', () => { if (!pop.hidden) return closeSpin(true); if (!mine()) return; pop.hidden = false; sb.setAttribute('aria-expanded', 'true'); big.focus({ preventScroll: true }); });
    const spinAt = e => { const r = big.getBoundingClientRect(); setSpin(((e.clientX - r.left) / r.width - .5) / .36, -((e.clientY - r.top) / r.height - .5) / .36); };
    big.addEventListener('pointerdown', e => { e.preventDefault(); big.focus({ preventScroll: true }); try { big.setPointerCapture(e.pointerId); } catch {} spinAt(e); });
    big.addEventListener('pointermove', e => { if (e.buttons) spinAt(e); });
    pop.addEventListener('click', e => { const s = e.target.dataset.s; if (s === '0') setSpin(0, 0); else if (s === '1') closeSpin(true); });

    /* ---- keyboard ---- */
    root.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey || !st) return; const k = e.key, x = k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : 0, y = k === 'ArrowUp' ? 1 : k === 'ArrowDown' ? -1 : 0, go = k === ' ' || k === 'Enter';
      if (!pop.hidden) { if (k === 'Escape') { e.preventDefault(); return closeSpin(true); } if (e.target === big) { if (x || y) { e.preventDefault(); setSpin(side + x * .12, top + y * .12); } else if (go) { e.preventDefault(); closeSpin(true); } } return; }
      if (!mine() || ![cv, pow, fine].includes(e.target)) return;
      if (go) { e.preventDefault(); if (p < .03) { setPow(.4); UI.announce('Power 40. Up and down change it, Enter shoots.'); } else shoot(); return; }
      if (!x && !y) return; e.preventDefault();
      if (e.target === cv && e.shiftKey && st.hand) { const [dx, dy] = scr(x * 14, -y * 14); return moveCue(cue.x + dx, cue.y + dy); }
      if (y && e.target !== fine) return setPow(p + y * .05);
      ang += (x || y) * (e.target === fine ? .0015 : e.repeat ? .035 : .012); changed();
    });

    /* ---- layout ---- */
    function resize() {
      if (dead) return; const pane = root.closest('#view') || document.documentElement, wide = pane.clientWidth > pane.clientHeight * 1.05, host = root.parentElement;
      const pad = getComputedStyle(host), room = host.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), ar = wide ? TW / TH : TH / TW;
      const k = Math.min(1.4, Math.max(1, Math.min(pane.clientWidth / (wide ? 780 : 430), pane.clientHeight / (wide ? 560 : 800)))); root.style.setProperty('--k', k.toFixed(3));   // words and buttons grow with the screen
      const below = pane.clientHeight - (root.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop);   // from our top edge to the bottom of the screen
      // On its side there are two ways to lay it out: controls beside the table (short screens), or above and below it (squarer ones). Take the one with the bigger table.
      const besideW = Math.min(room - Math.min(240, Math.max(142, innerWidth * .17)) - 84, (below - o.reserve('beside')) * ar), stackW = Math.min(room - 62 * k - 12, (below - o.reserve('stack') - 128 * k) * ar), stack = wide && stackW > besideW;
      root.classList.toggle('land', wide); root.classList.toggle('stack', stack); if (wide !== land) { land = wide; bg = null; look = []; }
      const top0 = box.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop, under = land && !stack ? 0 : bar.offsetHeight + 8, h = Math.max(land ? 210 : 280, pane.clientHeight - top0 - under - o.reserve(land && !stack ? 'beside' : 'stack'));
      const w = Math.floor(Math.min(land && !stack ? box.clientWidth : room - pow.offsetWidth - 10, h * ar)); if (w < 40) return;
      dpr = Math.min(3, devicePixelRatio || 1); width = w; height = Math.round(w / ar);
      const cw = Math.round(width * dpr), ch = Math.round(height * dpr); if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; bg = null; }
      root.style.maxWidth = land && !stack ? '' : Math.max(332, width + pow.offsetWidth + 10) + 'px'; cv.style.width = width + 'px'; cv.style.height = height + 'px'; root.style.setProperty('--ph', height + 'px'); dirty = true; fineAria();
    }
    const ro = new ResizeObserver(resize); ro.observe(root); if (root.closest('#view')) ro.observe(root.closest('#view')); addEventListener('resize', resize);

    function note() {
      if (!st) return; const on = mine(), bad = on && !POOL.free(st.balls, cue.x, cue.y);
      const t = play ? '' : st.over ? '🏆 ' + st.msg : bad ? 'Another ball is in the way. Move the white ball.' : on && st.hand ? `${st.hand === 2 ? 'Break: drag the white ball behind the line,' : 'Ball in hand: drag the white ball anywhere,'} then aim and pull the power bar.` : st.msg;
      if (t && msg.textContent !== t) msg.textContent = t; msg.classList.toggle('bad', bad);
    }
    function render() {
      if (!st) return; const on = mine();
      if (!play) { const h = hudHTML(st, me); if (h !== hudH) { hud.innerHTML = h; hudH = h; resize(); } }
      if (on && turnOf !== st.shots * 8 + st.turn) {   // a new turn: the ball where it lies, aimed at the nearest ball we may hit
        turnOf = st.shots * 8 + st.turn; const c = st.balls[0]; cue = { x: c.x, y: c.y }; if (st.hand && !POOL.free(st.balls, c.x, c.y)) for (let i = 0; i < 400; i++) { const [x, y] = POOL.inside(200 + (i * 137) % 1600, 120 + (i * 89) % 760, st.hand === 2); if (POOL.free(st.balls, x, y)) { cue = { x, y }; break; } }
        const T = PoolGame.legal(st, st.players[me].team), n = st.brk ? { x: POOL.FOOT, y: H / 2 } : T.map(b => [Math.hypot(b.x - cue.x, b.y - cue.y), b]).sort((a, b) => a[0] - b[0])[0]?.[1];
        if (n) ang = Math.atan2(n.y - cue.y, n.x - cue.x); p = 0; showPow(); fineAria();
      }
      if (!on) { closeSpin(); drag = pd = fd = null; if (p && !play) { p = 0; showPow(); } }
      root.classList.toggle('off', !on); for (const b of root.querySelectorAll('.pool-bar button')) b.disabled = !on; pow.setAttribute('aria-disabled', !on);
      cv.setAttribute('aria-label', `Pool table. ${st.over ? st.msg : on ? 'Your shot. Left and right arrows aim, up and down set the power, Enter shoots' + (st.hand ? ', Shift with arrows moves the white ball' : '') + '.' : st.players[st.turn].name + ' to shoot.'}`);
      note(); dirty = true;
    }
    showPow(); showSpin();
    return {
      set(s, m) { st = s; me = m; render(); resize(); },   // (the room's turn strip may have come or gone above us)
      play(info) { if (info.aim) { if (!mine()) { away = { ...info.aim, who: info.who, at: performance.now() }; dirty = true; } return; } if (play) { queue = info; } else start(info); },
      resize, get animating() { return !!play; }, get state() { return { ang, p, side, top, cue, play, look }; },
      destroy() { dead = true; cancelAnimationFrame(raf); clearInterval(hold); ro.disconnect(); removeEventListener('resize', resize); },
    };
  }
  return { mount, hudHTML };
})();

/* ======================================================================================= */
/*  Single-phone screen                                                                    */
/* ======================================================================================= */
const Pool = (() => {
  const KEY = 'cardroom.pool';
  let el = null, game = null, waiter = null, view = null;
  let setup = { mode: 1, level: 1, ...(load('setup') || {}) };
  function load(k) { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } }
  function save() { try { if (game) localStorage.setItem(KEY + '.game', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }
  const two = () => game?.st.players[1].kind === 'human', me = () => (two() ? game.st.turn : 0);   // with two people the phone belongs to whoever is shooting
  const io = {
    update() { save(); view?.set(game.st, me()); if (el?.querySelector('.pool-foot')) foot(); },
    decide(pi) { return new Promise(r => { waiter = r; view?.set(game.st, me()); UI.announce(`${game.st.players[pi].name === 'You' ? 'Your' : game.st.players[pi].name + '’s'} shot`); Sfx.turn(); }); },
    shot(info) { view?.play(info); },
    fx(name, pi) { if (name !== 'winner') return; const w = game.st.players[pi]; if (two()) UI.burst(`${w.name} wins!`, 'big'); else if (w.team === 0) UI.burst('You win!', 'big'); else Sfx.lose(); },
  };
  function renderSetup() {
    const sel = (k, vals, f) => `<select data-o="${k}">${vals.map(v => `<option value="${v}" ${setup[k] == v ? 'selected' : ''}>${f(v)}</option>`).join('')}</select>`, saved = load('game');
    el.innerHTML = `<div class="ludo-setup">
      <div class="ludo-hero biz-hero pool-hero"><i></i></div>
      <h2 class="wordmark small">8-Ball Pool</h2>
      <p class="tagline">Aim, pull back, pot</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone — create a room and pick 8-Ball Pool</small></div><span class="go">›</span></a>
      <div class="or"><span>or play on this phone</span></div>
      <div class="opts">
        <label>Game ${sel('mode', [1, 2], v => v === 1 ? 'You vs computer' : '2 players, one phone')}</label>
        ${+setup.mode === 1 ? `<label>Computer skill ${sel('level', [0, 1, 2], v => ['Easy', 'Medium', 'Hard'][v])}</label>` : ''}
      </div>
      <p class="hint small"><b>Drag</b> on the table to aim, then <b>pull the power bar</b> back and let go. Pot all your balls — solids or stripes — and then the 8.</p>
      ${saved && !saved.over && saved.balls ? '<button class="b b-ghost wide" data-k="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-k="start">Start game</button>
    </div>`;
  }
  function foot() { const f = el.querySelector('.pool-foot'), h = game.st.over ? '<button class="b b-raise big" data-k="again">Play again</button><button class="b b-ghost wide small-b2" data-k="menu">Change setup</button>' : '<button class="b b-ghost wide small-b2" data-k="menu">Setup / quit</button>'; if (f._h !== h) { f.innerHTML = h; f._h = h; view?.resize(); } }
  function start(st) {
    game?.stop(); view?.destroy(); waiter = null;
    const players = +setup.mode === 2 ? [{ name: 'Player 1', kind: 'human' }, { name: 'Player 2', kind: 'human' }] : [{ name: 'You', kind: 'human' }, { name: 'Vikram 🤖', kind: 'cpu' }];
    game = st ? PoolGame.restore(st, io) : new PoolGame({ players, level: +setup.level }, io);
    el.innerHTML = '<div class="pool-root"></div><div class="pool-foot"></div>';
    view = PoolView.mount(el.querySelector('.pool-root'), {
      canShoot: () => !!waiter, reserve: how => (how === 'beside' ? 14 : (el?.querySelector('.pool-foot')?.offsetHeight || 48) + 20),
      onShoot: shot => { const w = waiter; if (w) { waiter = null; w(shot); } },
    });
    foot(); view.set(game.st, me()); view.resize(); game.run();
  }
  function onClick(e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return; const k = b.dataset.k;
    if (!game) { if (k === 'start') return start(); if (k === 'resume') return start(load('game')); return; }
    if (k === 'again') return start();
    if (k === 'menu') { const go = () => { game.stop(); save(); view?.destroy(); view = null; game = null; waiter = null; renderSetup(); }; if (!game.st.over) UI.ask('Leave this game? It is saved — you can resume it later.', 'Leave').then(ok => ok && game && go()); else go(); }
  }
  function onChange(e) { const o = e.target.dataset.o; if (o) { setup[o] = +e.target.value; save(); if (!game) renderSetup(); } }
  function mount(container) { el = container; el.onclick = onClick; el.onchange = onChange; game = null; renderSetup(); }
  function unmount() { game?.stop(); if (game && !game.st.over) save(); view?.destroy(); view = null; game = null; waiter = null; if (el) el.onclick = el.onchange = null; el = null; }
  return { mount, unmount, get game() { return game; }, get view() { return view; } };
})();
