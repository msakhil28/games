// Foosball — table football with the standard 1-2-5-3 rods. 2 players, or 4 as two pairs (one minds the goalkeeper and
// defence, the partner the midfield and attack). It is played in real time:
//   FOOS         : table geometry and one fixed 1/120 s physics step (no DOM, same result on every phone)
//   FoosballGame : the match — runs on this phone, or on the room host for online play
//   FoosNet      : a guest's copy of the match: applies its own moves at once and is corrected by the host's snapshots
//   FoosballView : canvas table, touch / mouse / keyboard controls
//   Foosball     : the single-phone screen
// Table coordinates: x 0–W across, y 0–H along. Side 0 defends the bottom (y = H) and attacks up; side 1 the other way.
const FOOS = (() => {
  const W = 680, H = 1200, R = 15, GOAL = 240, TPS = 120, DT = 1 / TPS;
  const HW = 18, HD = 8;                       // half the width / depth of a player's foot
  const BACK = -50, FWD = 62;                  // how far a kick swings behind and in front of the rod
  const KICK_V = 1450, SIDE_V = 620, VMAX = 1900, SLIDE = 1700, PUSH = 450, DRAG = 0.2, FRICTION = 30, CORNER = 170, E_WALL = 0.8, E_MAN = 0.4;
  const RAISE = 3, SWEEP = 10, HOLD = 20, KICK_END = 30;   // ticks: draw back, swing through, follow through, return
  const OWNER = [0, 0, 1, 0, 1, 0, 1, 1], MEN = [1, 2, 3, 5, 5, 3, 2, 1];   // the 8 rods from the bottom of the table up
  const GAP = { 1: 0, 2: 260, 3: 210, 5: 125 }, REACH = { 1: 170, 2: 190, 3: 110, 5: 70 };
  const RODS = OWNER.map((side, i) => {
    const n = MEN[i];
    return { side, n, y: H - 75 - i * 150, dir: side === 0 ? -1 : 1, max: REACH[n], men: Array.from({ length: n }, (_, k) => W / 2 + (k - (n - 1) / 2) * GAP[n]) };
  });
  const OWN = [[0, 1, 3, 5], [7, 6, 4, 2]];    // each side's rods: goalkeeper, defence, midfield, attack
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  const fresh = () => ({ ball: { x: W / 2, y: H / 2, vx: 0, vy: 0 }, rods: RODS.map(() => ({ s: 0, t: 0, k: 0 })) });
  const copy = s => ({ ball: { ...s.ball }, rods: s.rods.map(r => ({ ...r })) });
  // where the feet are, along the direction of attack, k ticks into a kick
  function foot(k) {
    if (k <= 0) return 0;
    if (k <= RAISE) return BACK * k / RAISE;
    if (k <= SWEEP) return BACK + (FWD - BACK) * (k - RAISE) / (SWEEP - RAISE);
    if (k <= HOLD) return FWD;
    return FWD * (KICK_END - k) / (KICK_END - HOLD);
  }
  // your own players lift their feet for a ball coming up quickly from behind, so you never block your own shot
  const lifted = (i, b) => { const q = RODS[i]; return (b.y - q.y) * q.dir < HD + R + 2 && b.vy * q.dir > 250; };
  const setTarget = (sim, i, s) => { sim.rods[i].t = clamp(s, -RODS[i].max, RODS[i].max); };
  function kick(sim, i) { const r = sim.rods[i]; if (r.k) return false; r.k = 1; return true; }

  // One tick. on(type, value) hears the sounds. Returns the side that scored, or -1.
  function step(sim, live = true, on = null) {
    const b = sim.ball, vs = [];
    sim.rods.forEach((r, i) => {
      const mv = clamp((r.t - r.s) * 0.35, -SLIDE * DT, SLIDE * DT);
      r.s = clamp(r.s + mv, -RODS[i].max, RODS[i].max); vs[i] = mv / DT;
      if (r.k && ++r.k > KICK_END) r.k = 0;
    });
    if (!live) return -1;
    // the cloth takes a steady bite out of the speed, so a slow ball really stops; a fast one also loses a little to drag
    const v0 = Math.hypot(b.vx, b.vy), roll = v0 > 0 ? Math.max(0, v0 * (1 - DRAG * DT) - FRICTION * DT) / v0 : 0; b.vx *= roll; b.vy *= roll;
    // raised corners (shaded on the table): no player reaches there, so the ball rolls gently back out
    const dx = b.x - W / 2, end = Math.min(b.y, H - b.y);
    if (end < 152 && Math.abs(dx) > REACH[1] + 10) { b.vx -= Math.sign(dx) * CORNER * DT; b.vy += (b.y < H / 2 ? 1 : -1) * CORNER * DT; }
    const sp = Math.hypot(b.vx, b.vy); if (sp > VMAX) { b.vx *= VMAX / sp; b.vy *= VMAX / sp; }
    b.x += b.vx * DT; b.y += b.vy * DT;
    walls(b, on);
    for (let i = 0; i < 8; i++) {
      const q = RODS[i], r = sim.rods[i]; if (Math.abs(b.y - q.y) > FWD + R + 22) continue;
      for (const m0 of q.men) {
        const mx = m0 + r.s, ox = b.x - mx; if (Math.abs(ox) > HW + R) continue;
        if (r.k > RAISE && r.k <= SWEEP) {     // swinging through
          const d = (b.y - q.y) * q.dir, f1 = foot(r.k);
          if (d >= foot(r.k - 1) - R - 6 && d <= f1 + R && b.vy * q.dir < 740) {
            b.y = q.y + q.dir * Math.max(d, Math.min(f1 + R, d + 12));
            // the foot is fastest just in front of the rod: caught there the ball flies, caught early or late it goes slower.
            // A ball coming at the foot comes off harder, and one rolling across keeps a little of that.
            const clean = Math.max(0, 1 - Math.abs(d - 22) / 60), power = clamp(750 + 750 * clean - Math.min(0, b.vy * q.dir) * 0.35, 750, 1650);
            b.vx = clamp(ox / (HW + R) * SIDE_V * power / 1500 + clamp(vs[i], -PUSH, PUSH) * 0.35 + b.vx * 0.2, -900, 900); b.vy = q.dir * Math.max(750, Math.sqrt(power * power - b.vx * b.vx * 0.5));
            on?.('kick', power / 1650);
          }
        } else if (!r.k && !lifted(i, b)) {    // standing: the ball bounces off the foot
          const nx = clamp(b.x, mx - HW, mx + HW), ny = clamp(b.y, q.y - HD, q.y + HD);
          let ux = b.x - nx, uy = b.y - ny, d = Math.hypot(ux, uy); if (d >= R) continue;
          if (d < 1e-6) { ux = 0; uy = b.vy > 0 ? -1 : 1; d = 1; b.y = q.y + uy * (HD + R); } else { ux /= d; uy /= d; b.x = nx + ux * R; b.y = ny + uy * R; }
          // Sliding into the ball nudges it along; only a kick shoots. Pinned on the side wall it stays put: the foot and the
          // wall must not bat it to and fro, faster every time. Nor may a slide ever add speed to a ball that has more already.
          const pinned = Math.abs(ux) > 0.5 && (ux < 0 ? b.x < R + 1 : b.x > W - R - 1), v = pinned ? 0 : clamp(vs[i], -PUSH, PUSH), e = pinned ? 0 : E_MAN;
          const rel = (b.vx - v) * ux + b.vy * uy, top = Math.max(Math.hypot(b.vx, b.vy), (1 + E_MAN) * Math.abs(v));
          if (rel < 0) {
            b.vx -= (1 + e) * rel * ux; b.vy -= (1 + e) * rel * uy; if (rel < -90) on?.('tap', Math.min(1, -rel / 1400));
            const now = Math.hypot(b.vx, b.vy); if (now > top) { b.vx *= top / now; b.vy *= top / now; }
          }
          // trapped between a foot and the side wall: the rod gives way, never the wall
          const lim = clamp(b.x, R, W - R); if (lim !== b.x) { r.s = clamp(r.s + lim - b.x, -q.max, q.max); b.x = lim; }
        }
      }
    }
    return b.y < -R ? 0 : b.y > H + R ? 1 : -1;
  }
  function walls(b, on) {
    if (b.x < R || b.x > W - R) { const l = b.x < R; b.x = l ? R : W - R; if ((b.vx < 0) === l) { if (Math.abs(b.vx) > 90) on?.('wall', Math.min(1, Math.abs(b.vx) / 1400)); b.vx *= -E_WALL; b.vy *= 0.97; } }
    const top = b.y < H / 2, line = top ? 0 : H, sgn = top ? 1 : -1, gl = W / 2 - GOAL / 2, gr = W / 2 + GOAL / 2, depth = (b.y - line) * sgn;
    if (depth >= R) return;
    if (b.x > gl && b.x < gr) {
      if (depth < 0) {                         // inside the goal mouth
        if (b.x < gl + R) { b.x = gl + R; b.vx = Math.abs(b.vx) * 0.5; } else if (b.x > gr - R) { b.x = gr - R; b.vx = -Math.abs(b.vx) * 0.5; }
        return;
      }
      for (const px of [gl, gr]) {             // the posts are round
        const ux = b.x - px, uy = b.y - line, d = Math.hypot(ux, uy); if (d >= R || d < 1e-6) continue;
        const nx = ux / d, ny = uy / d, v = b.vx * nx + b.vy * ny; b.x = px + nx * R; b.y = line + ny * R;
        if (v < 0) { b.vx -= (1 + E_WALL) * v * nx; b.vy -= (1 + E_WALL) * v * ny; on?.('wall', 0.7); }
      }
      return;
    }
    b.y = line + sgn * R; if (b.vy * sgn < 0) { if (Math.abs(b.vy) > 90) on?.('wall', Math.min(1, Math.abs(b.vy) / 1400)); b.vy *= -E_WALL; b.vx *= 0.97; }
  }
  // which rods a player holds: everything alone; in pairs one has goalkeeper + defence, the other midfield + attack
  const rodsOf = p => p.role === 'back' ? OWN[p.side].slice(0, 2) : p.role === 'front' ? OWN[p.side].slice(2) : OWN[p.side];
  // u is -1..1 from that player's own point of view; all their rods slide together
  const slideAll = (sim, p, u) => { const g = p.side === 0 ? 1 : -1; for (const i of rodsOf(p)) setTarget(sim, i, clamp(u, -1, 1) * g * RODS[i].max); };
  // the rod a kick should use: the player's rod closest to the ball
  const kickRod = (sim, p) => rodsOf(p).reduce((a, i) => Math.abs(RODS[i].y - sim.ball.y) < Math.abs(RODS[a].y - sim.ball.y) ? i : a);
  return { W, H, R, GOAL, HW, HD, TPS, DT, FWD, KICK_V, VMAX, RAISE, SWEEP, HOLD, KICK_END, RODS, OWN, fresh, copy, foot, lifted, setTarget, kick, step, rodsOf, slideAll, kickRod, clamp };
})();

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update() on goals and phase changes, snap(msg)? about 30 times a second, hold?() → true while the match must wait }
class FoosballGame {
  constructor({ players, to = 5, level = 1, waitForTouch = false }, io) {
    this.init(io);
    const n = players.length;
    this.st = {
      gid: Math.random().toString(36).slice(2, 10),
      players: players.map((p, i) => ({ id: p.id || 'p' + i, name: p.name, kind: p.kind, side: i % 2, team: i % 2, role: n > 2 ? (i < 2 ? 'back' : 'front') : 'all', ready: p.kind === 'cpu', away: false })),
      score: [0, 0], to, level, phase: 'wait', left: 0, sim: FOOS.fresh(), zone: 0, serve: Math.random() < 0.5 ? 0 : 1,
      paused: false, over: false, winner: -1, last: -1, msg: '', log: [], seq: 0,
    };
    if (waitForTouch) this.phase('wait', 25); else this.phase('count', 3);
  }
  init(io) { this.io = io; this.tick = 0; this.acc = 0; this.at = null; this.held = false; this.acks = {}; this.ev = []; this.ai = {}; this.timer = null; }
  static restore(st, io) {
    const g = Object.create(FoosballGame.prototype); g.init(io); g.st = st; st.paused = false; st.gid = Math.random().toString(36).slice(2, 10);   // guests start a fresh copy
    if (!st.over && st.phase !== 'wait') g.phase(st.phase === 'goal' ? 'goal' : 'count', st.phase === 'goal' ? 1 : 3);
    return g;
  }
  static now() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
  phase(name, secs) { this.st.phase = name; this.st.left = Math.round(secs * FOOS.TPS); }
  up() { this.st.seq++; this.io.update(); }
  run() { this.stop(); this.at = null; this.timer = setInterval(() => this.advance(FoosballGame.now()), 15); this.up(); }
  stop() { clearInterval(this.timer); this.timer = null; }

  // Runs as many fixed steps as real time asks for. The timer calls it, and so does the screen just before drawing.
  advance(now) {
    if (this.io.hold?.()) { this.held = true; this.at = now; return; }
    if (this.held) { this.held = false; if (this.st.phase === 'play') { this.phase('count', 2); this.up(); } }
    if (this.at === null) this.at = now;
    this.acc += Math.min(60, Math.max(0, now - this.at)) / 1000; this.at = Math.max(this.at, now);   // after a long freeze the match carries on, it does not fast-forward (the ball would seem to shoot off)
    while (this.acc >= FOOS.DT) { this.acc -= FOOS.DT; this.step(); }
  }
  step() {
    const st = this.st; this.tick++;
    if (!st.paused && !st.over) this.play();
    if (this.io.snap && this.tick % 4 === 0) { this.io.snap(this.snap()); this.ev = []; }
  }
  play() {
    const st = this.st, sim = st.sim;
    if (st.phase === 'wait') {
      if (--st.left <= 0 || st.players.every(p => p.ready || p.away)) { this.phase('count', 3); this.up(); }
    } else if (st.phase === 'count') { if (--st.left <= 0) { if (st.zone === 0) this.drop(); this.phase('play', 0); this.up(); } }
    else if (st.phase === 'goal') { if (--st.left <= 0) { this.drop(); this.phase('play', 0); this.up(); } }
    if (st.phase !== 'wait') st.players.forEach((p, pi) => { if (p.kind === 'cpu' || p.away) this.think(pi); });
    const goal = FOOS.step(sim, st.phase === 'play', (t, v) => { if (this.ev.length < 6) this.ev.push([t, Math.round(v * 100) / 100]); });
    if (st.phase !== 'play') return;
    if (goal >= 0) return this.goal(goal);
    // the same rod has had the ball for ten seconds, or nobody can move it: drop it in again
    const z = 1 + FOOS.clamp(Math.floor((FOOS.H - sim.ball.y) / 150), 0, 7);
    if (z !== Math.abs(st.zone)) { st.zone = z; st.left = 0; } else if (++st.left > 10 * FOOS.TPS) {
      st.msg = 'Ball stuck — dropped in again'; GameLog.add(st, st.msg); this.drop(); this.up();
    }
  }
  drop() {
    const st = this.st, b = st.sim.ball, r = () => Math.random() - 0.5;
    b.x = FOOS.W / 2 + r() * 120; b.y = FOOS.H / 2; b.vx = r() * 160; b.vy = (st.serve === 0 ? 1 : -1) * 170;   // rolls towards the side it is served to
    st.zone = -1; st.left = 0; st.serve = 1 - st.serve;
  }
  names(team) { return this.st.players.filter(p => p.team === team).map(p => p.name).join(' & '); }
  goal(team) {
    const st = this.st; st.score[team]++; st.last = team; st.serve = 1 - team; st.zone = 0;
    st.msg = `Goal for ${this.names(team)}! ${st.score[0]}–${st.score[1]}`;
    GameLog.add(st, st.msg);
    if (st.score[team] >= st.to) {
      st.over = true; st.winner = team; st.phase = 'over';
      st.msg = `${this.names(team)} win${st.players.length > 2 ? '' : 's'} ${st.score[team]}–${st.score[1 - team]}`;
      GameLog.add(st, st.msg);
    } else this.phase('goal', 1.5);
    this.up();
  }

  /* ---------- people ---------- */
  // m: { u: -1..1, k: rod number to kick with (or -1), s: the guest's own tick }
  input(pi, m) {
    const st = this.st, p = st.players[pi]; if (!p || p.kind !== 'human' || !m || !Number.isFinite(m.u)) return;
    if (Number.isFinite(m.s)) { const a = this.acks[pi]; if (a && m.s < a.s) return; this.acks[pi] = { s: m.s, at: this.tick }; }
    if (!p.ready) { p.ready = true; if (st.phase === 'wait') this.io.update(); }
    if (st.paused || st.over || p.away) return;
    FOOS.slideAll(st.sim, p, m.u);
    if (FOOS.rodsOf(p).includes(m.k)) FOOS.kick(st.sim, m.k);
  }
  setPaused(on) {
    const st = this.st; if (st.paused === !!on || st.over) return;
    st.paused = !!on; if (!on && st.phase === 'play') { this.phase('count', 3); }
  }
  setAway(pi, away) { const p = this.st.players[pi]; if (p && p.kind === 'human' && p.away !== away) { p.away = away; delete this.acks[pi]; this.io.update(); } }
  forfeit(pi) { const p = this.st.players[pi]; if (p && p.kind === 'human') { p.kind = 'cpu'; p.ready = true; GameLog.add(this.st, `${p.name} left — a computer plays on`); } }

  /* ---------- the computer ---------- */
  think(pi) {
    const st = this.st, p = st.players[pi], L = FoosballGame.LEVELS[p.kind === 'cpu' ? FOOS.clamp(st.level ?? 1, 0, 2) : 1], b = st.sim.ball;
    for (const i of FOOS.rodsOf(p)) {
      const q = FOOS.RODS[i], r = st.sim.rods[i], m = this.ai[i] ||= { goal: 0, next: 0, err: 0, wait: 0 };
      const d = (b.y - q.y) * q.dir;            // how far the ball is in front of this rod
      if (this.tick >= m.next) {                // look at the ball again, as often as this level's reactions allow
        m.next = this.tick + L.react + Math.floor(Math.random() * L.react * 0.5);
        if (Math.random() < 0.15) m.err = (Math.random() - 0.5) * 2 * L.err;
        let x = b.x;
        if (b.vy * q.dir < -60 && d > 0) {      // coming at us: where will it cross?
          x += b.vx * Math.min(1.2, d / -(b.vy * q.dir));
          const lo = FOOS.R, span = FOOS.W - 2 * FOOS.R; x = Math.abs(((x - lo) % (2 * span) + 2 * span) % (2 * span)); x = lo + (x > span ? 2 * span - x : x);
        }
        if (q.n === 1) x = FOOS.clamp(x, FOOS.W / 2 - FOOS.GOAL / 2, FOOS.W / 2 + FOOS.GOAL / 2);   // the goalkeeper stays home
        let best = r.s, cost = Infinity;
        for (const m0 of q.men) { const s = FOOS.clamp(x - m0, -q.max, q.max), c = Math.abs(m0 + s - x) * 20 + Math.abs(s - r.s); if (c < cost) { cost = c; best = s; } }
        m.goal = best + m.err;
      }
      const go = L.speed * (q.n === 1 ? 0.7 : 1) * FOOS.DT; FOOS.setTarget(st.sim, i, r.t + FOOS.clamp(m.goal - r.t, -go, go));
      if (st.phase !== 'play') continue;
      const near = Math.abs(d) < FOOS.FWD && q.men.some(m0 => Math.abs(b.x - m0 - r.s) < FOOS.HW + FOOS.R * 0.6);
      if (!near) m.wait = 0; else if (++m.wait > L.think && b.vy * q.dir < 400) { FOOS.kick(st.sim, i); m.wait = -Math.floor(Math.random() * 30); m.err = (Math.random() - 0.5) * 2 * Math.max(L.err, 14); }
    }
  }

  /* ---------- online ---------- */
  snap() {
    const st = this.st, r1 = v => Math.round(v * 10) / 10, b = st.sim.ball;
    const a = {}; for (const [pi, k] of Object.entries(this.acks)) a[pi] = [k.s, this.tick - k.at];
    return { t: 'fb', g: st.gid, n: this.tick, ph: st.phase, l: st.left, p: st.paused ? 1 : 0, b: [r1(b.x), r1(b.y), r1(b.vx), r1(b.vy)], r: st.sim.rods.map(q => [r1(q.s), r1(q.t), q.k]), a, e: this.ev };
  }
}
FoosballGame.LEVELS = [{ speed: 230, react: 26, err: 26, think: 34 }, { speed: 380, react: 15, err: 15, think: 18 }, { speed: 600, react: 9, err: 9, think: 9 }];

/* ======================================================================================= */
/*  A guest's copy of the match                                                            */
/* ======================================================================================= */
// Every snapshot says which of our moves the host had seen, and how long ago. We take the host's table, play our later moves
// again on top of it with the same physics step, and so show the table as it will be when our next move arrives.
class FoosNet {
  constructor(st, me, send) {
    this.me = me; this.p = st.players[me] || null; this.gid = st.gid; this.send = send;
    this.sim = FOOS.copy(st.sim); this.ph = st.phase; this.left = st.left; this.paused = st.paused;
    this.t = null; this.n = -1; this.heard = null; this.hist = []; this.u = 0; this.sentU = null; this.sentAt = -1e9; this.touched = false;
    this.off = { x: 0, y: 0, r: this.sim.rods.map(() => 0) }; this.ev = []; this.drawn = null;
  }
  static tickAt(now) { return Math.floor(now * FOOS.TPS / 1000); }
  input(u, k, now) {
    if (!this.p) return;
    this.touched = true; this.u = u;
    if (k >= 0) this.push(u, k, FoosNet.tickAt(now)); else this.flush(now);
  }
  flush(now) {   // at most 40 slides a second; an unchanged one is repeated now and then so the host's timing stays fresh
    const t = FoosNet.tickAt(now); if (!this.touched || !this.p) return;
    if ((this.u !== this.sentU && t - this.sentAt >= 3) || t - this.sentAt >= 30) this.push(this.u, -1, t);
  }
  push(u, k, s) {
    u = Math.round(u * 1000) / 1000; this.u = this.sentU = u; this.sentAt = s;
    const m = { type: 'm', s, u, k }; this.hist.push(m); if (this.hist.length > 90) this.hist.shift();
    this.send(m); if (this.t !== null && this.t >= s) this.apply(m);   // that tick is already on screen
  }
  apply(m) { if (this.paused || this.ph === 'over') return; FOOS.slideAll(this.sim, this.p, m.u); if (m.k >= 0) FOOS.kick(this.sim, m.k); }
  tick(t, after = -Infinity) {
    if (this.p) for (const m of this.hist) if (m.s > after && m.s <= t) this.apply(m);
    if (this.paused || this.ph === 'over' || (this.heard !== null && t - this.heard > FOOS.TPS)) return;   // nothing from the host for a second: hold still
    FOOS.step(this.sim, this.ph === 'play' && this.sim.ball.y > -FOOS.R && this.sim.ball.y < FOOS.H + FOOS.R);
    if (this.left > 0 && this.ph !== 'play') this.left--;
  }
  snap(m, now) {
    if (m.g !== this.gid || m.n <= this.n) return;
    this.advance(now);
    const was = this.sim, jump = m.ph !== this.ph;
    this.heard = this.t; this.n = m.n; this.ph = m.ph; this.left = m.l; this.paused = !!m.p;
    this.sim = { ball: { x: m.b[0], y: m.b[1], vx: m.b[2], vy: m.b[3] }, rods: m.r.map(r => ({ s: r[0], t: r[1], k: r[2] })) };
    const ack = m.a && m.a[this.me];
    if (ack && this.p) {
      this.hist = this.hist.filter(h => h.s > ack[0]);
      const from = Math.max(ack[0] + ack[1], this.t - 60); let seen = ack[0];
      for (let t = from + 1; t <= this.t; t++) { this.tick(t, seen); seen = Math.max(seen, t); }
    }
    const b = this.sim.ball, o = this.off; o.x += was.ball.x - b.x; o.y += was.ball.y - b.y;
    if (jump || Math.hypot(o.x, o.y) > 320) o.x = o.y = 0;
    this.sim.rods.forEach((r, i) => { o.r[i] += was.rods[i].s - r.s; });
    if (m.e && m.e.length) this.ev.push(...m.e);
  }
  advance(now) {
    const t = FoosNet.tickAt(now); if (this.t === null) this.t = t;
    if (t - this.t > 30) this.t = t - 30;       // we were asleep: the next snapshot puts it right
    const n = Math.max(0, t - this.t);
    while (this.t < t) { this.t++; this.tick(this.t, this.t - 1); }
    // rods catch up quickly; the ball more gently, and never in a rush that looks like a kick
    const k = Math.pow(0.9, n), o = this.off, d = Math.hypot(o.x, o.y), q = d > 0 ? Math.max(Math.pow(0.94, n), 1 - 700 * FOOS.DT * n / d) : 0; o.x *= q; o.y *= q; o.r = o.r.map(v => v * k);
  }
  frame(now) {
    this.flush(now); this.advance(now);
    const s = FOOS.copy(this.sim); s.ball.x += this.off.x; s.ball.y += this.off.y;
    const live = this.ph === 'play' && !this.paused && this.t - (this.heard ?? this.t) <= FOOS.TPS, a = live ? FOOS.clamp(now * FOOS.TPS / 1000 - this.t, -2, 1) * FOOS.DT : 0; s.ball.x += s.ball.vx * a; s.ball.y += s.ball.vy * a;   // between two steps, so it glides
    s.rods.forEach((r, i) => { r.s += this.off.r[i]; });
    return s;
  }
}

/* ======================================================================================= */
/*  View                                                                                   */
/* ======================================================================================= */
const FoosballView = (() => {
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = s => UI.esc(s), { W, H, R, RODS } = FOOS, MX = 52, MY = 50, TW = W + 2 * MX, TH = H + 2 * MY;
  const COL = [['#ff8d7a', '#e0402f', '#8f1c10'], ['#8fc0ff', '#2c6fdd', '#123a80']];

  // how this phone steers: 0 = drag on the table, 1 = joystick left + kick right, 2 = joystick right + kick left
  const CTL = 'cardroom.foosball.ctl', num = k => { try { return +localStorage.getItem(k) || 0; } catch { return 0; } };
  const controls = () => { const v = num(CTL); return v === 1 || v === 2 ? v : 0; };
  const setControls = v => { try { localStorage.setItem(CTL, v); if (v) localStorage.setItem(CTL + '.side', v); } catch {} };

  function hudHTML(st, me) {
    const mine = st.players[me], team = t => {
      const names = st.players.filter(p => p.team === t).map(p => esc(p.name) + (p.away ? ' <em>(away)</em>' : '')).join(' &amp; ');
      return `<div class="fb-team t${t}${mine && mine.team === t ? ' me' : ''}"><i></i><span class="fb-nm">${names}</span><b>${st.score[t]}</b></div>`;
    };
    return team(0) + `<span class="fb-to">First to ${st.to}</span>` + team(1);
  }

  // o: { frame(now) → { sim, phase, left, paused, events }, locals() → player numbers on this phone, onInput(pi, u, k), reserve() → px kept free below (short landscape screens put everything beside the table instead) }
  function mount(root, o) {
    root.innerHTML = '<div class="fb-hud"></div><div class="fb-board"><canvas tabindex="0" role="img"></canvas></div><div class="fb-bar"><p class="fb-hint"></p>'
      + '<div class="fb-stick" aria-hidden="true"><div class="fb-track"><i></i></div></div><button type="button" class="b b-ghost fb-mode"></button><button type="button" class="fb-kick">Kick</button></div>';
    const bar = root.querySelector('.fb-bar'), stickEl = root.querySelector('.fb-stick'), knob = stickEl.querySelector('i'), modeBtn = root.querySelector('.fb-mode'), kickBtn = root.querySelector('.fb-kick');
    let ctl = controls(), stickId = null, travel = 0, mid = { x: 0, y: 0 }, knobAt = '', kickBy = 0;
    const hud = root.querySelector('.fb-hud'), box = root.querySelector('.fb-board'), cv = root.querySelector('canvas'), ctx = cv.getContext('2d'), hint = root.querySelector('.fb-hint');
    let st = null, me = -1, land = false, k = 1, dpr = 1, bg = null, raf = 0, dead = false, cur = null, hudHtml = '', goals = -1, wasOver = null, trail = [], goalAt = 0, sizeKey = '';
    const us = {}, ptrs = new Map(), keys = new Set(); let keyAt = 0;
    const viewSide = () => st && st.players[me] ? st.players[me].side : 0;

    /* ---- geometry: the viewer's goal is at the bottom, or on the left when the table lies on its side ---- */
    const toView = (x, y) => { if (viewSide() === 1) { x = W - x; y = H - y; } return land ? [H - y + MY, x + MX] : [x + MX, y + MY]; };
    const vecToView = (sx, sy) => land ? [sy, -sx] : [sx, sy];                       // screen direction → viewer's own (right, back)
    const pt = e => { const r = cv.getBoundingClientRect(), z = (land ? TH : TW) / r.width, a = (e.clientX - r.left) * z, b = (e.clientY - r.top) * z; return land ? { x: b - MX, y: H - (a - MY) } : { x: a - MX, y: b - MY }; };

    function resize() {
      if (dead) return;
      const w = box.clientWidth; if (!w) return;
      const z = box.getBoundingClientRect().width / w || 1, scr = root.closest('#view') || document.documentElement, sr = scr.getBoundingClientRect();
      // joystick on a wide screen that is not short: the controls go beside the table or in one row under it, whichever leaves the bigger table
      const own = root.nextElementSibling?.matches('.fb-foot'), acts = own ? 0 : document.getElementById('g-actions')?.offsetHeight || 0, full = root.clientWidth, under = sr.height / z - (root.getBoundingClientRect().top - sr.top + scr.scrollTop) / z - hud.offsetHeight - (own ? 152 : 168) - (acts && acts + 10);
      const beside = Math.min((full - 272) / TH, (under + 152 - 72) / TW), low = padOn() && !st?.over && matchMedia('(orientation: landscape) and (min-height: 561px)').matches && Math.min(full / TH, under / TW) > beside;
      if (root.classList.contains('low') !== low) { root.classList.toggle('low', low); travel = 0; return resize(); }
      const top = (box.getBoundingClientRect().top - sr.top + scr.scrollTop) / z, side = matchMedia('(orientation: landscape) and (max-height: 560px)').matches; let room = Math.max(190, sr.height / z - top - (side ? 10 : (o.reserve?.() || 0) / z + Math.max(0, bar.offsetHeight - 17)));   // the reserve already counts one line of hint
      if (low) room = Math.max(190, under);
      const p = Math.min(w / TW, room / TH), l = Math.min(w / TH, room / TW), nl = l > p * 1.05, nk = Math.min(nl ? l : p, 1.05);
      const key = [nl, nk.toFixed(4), devicePixelRatio].join(); if (key === sizeKey) return; sizeKey = key;
      land = nl; root.classList.toggle('land', land); letGo(); travel = 0; k = nk; dpr = Math.min(2.5, devicePixelRatio || 1); bg = null; trail = [];
      const cw = Math.round((land ? TH : TW) * k), ch = Math.round((land ? TW : TH) * k);
      cv.style.width = cw + 'px'; cv.style.height = ch + 'px'; cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); renderHint();
    }
    const ro = new ResizeObserver(resize); ro.observe(box); ro.observe(bar); ro.observe(root.parentElement || root); const above = document.getElementById('mp-status'); if (above) ro.observe(above); addEventListener('resize', resize);

    // draw in table coordinates, whichever way round the table is
    function table(g, s) {
      g.setTransform(s, 0, 0, s, 0, 0);
      if (land) g.transform(0, 1, -1, 0, TH, 0);
      g.translate(MX, MY);
      if (viewSide() === 1) { g.translate(W, H); g.rotate(Math.PI); }
    }
    const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
    function paint() {
      bg = document.createElement('canvas'); bg.width = cv.width; bg.height = cv.height;
      const g = bg.getContext('2d'); table(g, cv.width / (land ? TH : TW));
      const fr = g.createLinearGradient(-MX, -MY, W + MX, H + MY); fr.addColorStop(0, '#6b4224'); fr.addColorStop(.5, '#4a2b16'); fr.addColorStop(1, '#6b4224');
      g.fillStyle = fr; rr(g, -26, -MY, W + 52, TH, 26); g.fill();
      g.strokeStyle = 'rgba(255,220,170,.35)'; g.lineWidth = 2; rr(g, -20, -MY + 6, W + 40, TH - 12, 21); g.stroke();
      g.fillStyle = '#23794a'; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(255,255,255,.045)'; for (let y = 0; y < H; y += 150) g.fillRect(0, y, W, 75);
      g.fillStyle = 'rgba(255,255,255,.07)';                                                  // raised corners
      for (const [cx, cy, sx, sy] of [[0, 0, 1, 1], [W, 0, -1, 1], [0, H, 1, -1], [W, H, -1, -1]]) { const sl = g.createLinearGradient(cx, cy, cx + sx * 150, cy + sy * 150); sl.addColorStop(0, 'rgba(255,255,255,.2)'); sl.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = sl; g.fillRect(cx, cy, sx * 160, sy * 152); }
      g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 4; g.strokeRect(2, 2, W - 4, H - 4);
      g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke(); g.beginPath(); g.arc(W / 2, H / 2, 95, 0, 7); g.stroke();
      g.beginPath(); g.arc(W / 2, H / 2, 7, 0, 7); g.fillStyle = '#fff'; g.fill();
      const gl = W / 2 - FOOS.GOAL / 2;
      for (const s of [0, 1]) {
        const y = s ? 0 : H, d = s ? 1 : -1;
        g.strokeRect(gl - 70, s ? 0 : H - 190, FOOS.GOAL + 140, 190);
        g.fillStyle = '#150d08'; g.fillRect(gl, s ? -38 : H, FOOS.GOAL, 38);
        g.fillStyle = COL[s][1]; g.fillRect(gl, y - (s ? 6 : 0), FOOS.GOAL, 6);
        g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 1.5; for (let x = gl + 14; x < gl + FOOS.GOAL; x += 16) { g.beginPath(); g.moveTo(x, y - d * 4); g.lineTo(x, y - d * 38); g.stroke(); }
        g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 4;
        g.fillStyle = '#fff'; for (const x of [gl, gl + FOOS.GOAL]) { g.beginPath(); g.arc(x, y, 6, 0, 7); g.fill(); }
      }
    }
    function drawRod(sim, i, mine) {
      const q = RODS[i], r = sim.rods[i], c = COL[q.side], up = FOOS.lifted(i, sim.ball) || (r.k > FOOS.SWEEP), f = r.k ? FOOS.foot(r.k) * q.dir : up ? 40 * q.dir : 0;
      ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(-20, q.y + 1, W + 40, 9);
      const m = ctx.createLinearGradient(0, q.y - 6, 0, q.y + 6); m.addColorStop(0, '#8b9097'); m.addColorStop(.4, '#f4f6f8'); m.addColorStop(1, '#6d727a');
      ctx.fillStyle = m; ctx.fillRect(-34, q.y - 5, W + 68, 10);
      const hx = q.side === 0 ? W + 22 : -MX + 7, hs = r.s / q.max * 5;                       // handle on its owner's right
      ctx.fillStyle = c[mine ? 1 : 2]; rr(ctx, hx + hs, q.y - 13, 23, 26, 8); ctx.fill(); if (mine) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.stroke(); }
      for (const m0 of q.men) {
        const x = m0 + r.s;
        ctx.fillStyle = 'rgba(0,0,0,.28)'; rr(ctx, x - 16 + 4, q.y - 14 + f * .6 + 7, 34, 28, 9); ctx.fill();
        if (f) { ctx.fillStyle = c[2]; rr(ctx, x - 13, Math.min(q.y, q.y + f), 26, Math.abs(f), 6); ctx.fill(); }   // legs
        ctx.fillStyle = '#1b1613'; rr(ctx, x - FOOS.HW, q.y + f - FOOS.HD - 1, FOOS.HW * 2, FOOS.HD * 2 + 2, 6); ctx.fill();   // boots
        ctx.fillStyle = c[1]; rr(ctx, x - 24, q.y - 11, 48, 22, 10); ctx.fill();                 // shoulders
        ctx.fillStyle = q.side ? '#fff' : c[0]; if (q.side) { ctx.fillRect(x - 16, q.y - 11, 5, 22); ctx.fillRect(x + 11, q.y - 11, 5, 22); } else ctx.fillRect(x - 22 + 6, q.y - 2.5, 32, 5);   // striped or banded shirt, so colour is not the only cue
        ctx.fillStyle = '#e9b98f'; ctx.beginPath(); ctx.arc(x, q.y, 11, 0, 7); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 1.5; ctx.stroke();
      }
    }
    function draw(now) {
      if (!st || !cur) return;
      if (!bg) paint();
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); ctx.drawImage(bg, 0, 0);
      const s = cv.width / (land ? TH : TW), { sim } = cur, b = sim.ball; table(ctx, s);
      const hold = new Set(o.locals().flatMap(pi => st.players[pi] ? FOOS.rodsOf(st.players[pi]) : []));
      const ball = () => {
        if (cur.phase === 'wait' || (cur.phase === 'count' && st.zone === 0)) return;
        if (!still()) { trail.push([b.x, b.y]); if (trail.length > 9) trail.shift(); trail.forEach(([x, y], i) => { if (i && Math.hypot(x - trail[i - 1][0], y - trail[i - 1][1]) > 120) return; ctx.fillStyle = `rgba(255,255,255,${.022 * i})`; ctx.beginPath(); ctx.arc(x, y, R * (.4 + i / 15), 0, 7); ctx.fill(); }); }
        ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(b.x + 4, b.y + 5, R, 0, 7); ctx.fill();
        const bgr = ctx.createRadialGradient(b.x - 5, b.y - 5, 2, b.x, b.y, R); bgr.addColorStop(0, '#fff'); bgr.addColorStop(1, '#f0c23c');
        ctx.fillStyle = bgr; ctx.beginPath(); ctx.arc(b.x, b.y, R, 0, 7); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 2; ctx.stroke();
      };
      ball(); for (let i = 0; i < 8; i++) drawRod(sim, i, hold.has(i));
      // words over the table
      const secs = Math.ceil(cur.left / FOOS.TPS), locals = o.locals();
      const big = cur.paused ? 'Paused' : cur.phase === 'count' ? String(Math.max(1, secs)) : cur.phase === 'goal' ? 'GOAL!' : cur.phase === 'wait' ? (st.players[me] && !st.players[me].ready ? 'Touch the table to start' : 'Waiting for the others…') : '';
      if (big) {
        const [cx, cy] = [cv.width / 2, cv.height / 2], small = big.length > 7; ctx.setTransform(1, 0, 0, 1, 0, 0);
        const pop = cur.phase === 'goal' && !still() ? Math.min(1, (now - goalAt) / 180) : 1, fs = (small ? 44 : 120) * s * (.6 + .4 * pop);
        ctx.font = `800 ${fs}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const w = ctx.measureText(big).width + fs; ctx.fillStyle = 'rgba(15,10,6,.78)'; rr(ctx, cx - w / 2, cy - fs * .85, w, fs * 1.7, fs * .4); ctx.fill();
        ctx.fillStyle = cur.phase === 'goal' && st.last >= 0 ? COL[st.last][0] : '#fff'; ctx.fillText(big, cx, cy + fs * .04);
      }
    }

    /* ---- controls ---- */
    const playing = () => st && !st.over && cur && !cur.paused;
    const send = (pi, kick) => { if (!playing()) return; o.onInput(pi, us[pi] || 0, kick ? FOOS.kickRod(cur.sim, st.players[pi]) : -1); };
    const slide = (pi, u) => { us[pi] = FOOS.clamp(u, -1, 1); send(pi, false); };
    // who a touch belongs to: with two players on one phone, whoever's half it started in
    const who = p => { const l = o.locals(); return l.length < 2 ? l[0] : p.y > H / 2 ? l[0] : l[1]; };
    const own = (pi, p) => st.players[pi].side === viewSide() ? p : { x: W - p.x, y: H - p.y };
    cv.addEventListener('pointerdown', e => {
      if (!st) return; const raw = pt(e), pi = who(raw); if (pi === undefined || pi < 0) return;
      e.preventDefault(); cv.focus({ preventScroll: true }); try { cv.setPointerCapture(e.pointerId); } catch {}
      if (padOn()) { send(pi, false); return; }   // the joystick and Kick button do the work; a touch here only says "ready"
      const p = own(pi, raw), mouse = e.pointerType === 'mouse', second = [...ptrs.values()].some(q => q.pi === pi);
      if (mouse || second) { send(pi, true); if (mouse) return; }   // a second finger kicks at once
      ptrs.set(e.pointerId, { pi, x: p.x, y: p.y, t: e.timeStamp, moved: 0, second, pts: [{ y: p.y, x: p.x, t: e.timeStamp }], flick: 0 });
      if (!second) send(pi, false);
    });
    cv.addEventListener('pointermove', e => {
      if (!st) return;
      if (padOn()) return;
      if (e.pointerType === 'mouse') {      // the mouse steers without a button held; with two players it only drives the first
        const pi = o.locals()[0]; if (pi === undefined || pi < 0) return; if (cur?.phase === 'wait' && !st.players[pi].ready) return;
        slide(pi, (own(pi, pt(e)).x - W / 2) / (W * .36)); return;
      }
      const q = ptrs.get(e.pointerId); if (!q || q.second) return;
      const p = own(q.pi, pt(e)), dx = p.x - q.x; q.x = p.x; q.moved += Math.abs(dx) + Math.abs(p.y - q.y); q.y = p.y;
      q.pts.push({ x: p.x, y: p.y, t: e.timeStamp }); while (q.pts.length > 1 && e.timeStamp - q.pts[0].t > 90) q.pts.shift();
      const f = q.pts[0], fwd = f.y - p.y;
      if (dx) slide(q.pi, (us[q.pi] || 0) + dx / 165);
      if (fwd > 70 && fwd > 1.4 * Math.abs(p.x - f.x) && e.timeStamp - q.flick > 260) { q.flick = e.timeStamp; q.pts = [q.pts[q.pts.length - 1]]; send(q.pi, true); }   // a flick forwards
    });
    const lift = e => { const q = ptrs.get(e.pointerId); ptrs.delete(e.pointerId); if (q && !q.second && e.type === 'pointerup' && e.timeStamp - q.t < 220 && q.moved < 26) send(q.pi, true); };
    cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', lift); cv.addEventListener('contextmenu', e => e.preventDefault());

    /* ---- joystick and Kick button (one player per phone) ---- */
    const alone = () => { const l = o.locals(); return l.length === 1 && l[0] >= 0; };
    const padOn = () => ctl > 0 && alone();
    function letGo() { stickId = null; stickEl.classList.remove('on'); }
    // The stick is the players: where the thumb is, they are. (A stick that sets a speed instead takes ~130 ms to show anything.)
    function place() {      // the knob shows where the players stand
      const pi = o.locals()[0], t = knob.parentElement, u = (us[pi] || 0) * (land ? vecToView(0, 1)[0] : 1);
      if (!travel) travel = Math.max(0, (land ? t.clientHeight - knob.offsetHeight : t.clientWidth - knob.offsetWidth) / 2);
      const px = (u * travel).toFixed(1), css = land ? `translateY(${px}px)` : `translateX(${px}px)`; if (css !== knobAt) knob.style.transform = knobAt = css;
    }
    function lean(e) {
      const d = FOOS.clamp((land ? e.clientY - mid.y : e.clientX - mid.x) / Math.max(20, travel), -1, 1);
      slide(o.locals()[0], vecToView(land ? 0 : d, land ? d : 0)[0]); place();
    }
    function press() {      // a press while the last kick is still swinging is kept for a moment, not lost
      const pi = o.locals()[0], i = playing() ? FOOS.kickRod(cur.sim, st.players[pi]) : -1;
      if (i >= 0 && cur.sim.rods[i].k) kickBy = performance.now() + 260; else { kickBy = 0; send(pi, true); }
    }
    stickEl.addEventListener('pointerdown', e => {
      if (!st || !padOn() || stickId !== null) return; e.preventDefault();
      stickId = e.pointerId; try { stickEl.setPointerCapture(e.pointerId); } catch {}
      const r = stickEl.getBoundingClientRect(); mid = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; travel = 0; place();   // measured once per touch, so moving never waits for layout
      stickEl.classList.add('on'); lean(e);
    });
    stickEl.addEventListener('pointermove', e => { if (e.pointerId === stickId) lean(e); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) stickEl.addEventListener(t, e => { if (e.pointerId === stickId) letGo(); });
    kickBtn.addEventListener('pointerdown', e => { if (!st || !padOn()) return; e.preventDefault(); kickBtn.classList.add('on'); press(); });   // on touch, not on release
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) kickBtn.addEventListener(t, () => kickBtn.classList.remove('on'));
    kickBtn.addEventListener('click', e => { if (e.detail === 0 && st && padOn()) press(); else cv.focus({ preventScroll: true }); });   // detail 0: pressed with a keyboard or a screen reader
    for (const n of [stickEl, kickBtn]) { n.addEventListener('contextmenu', e => e.preventDefault()); n.addEventListener('touchstart', e => { if (e.cancelable) e.preventDefault(); }, { passive: false }); }   // no scroll, zoom or long-press guessing on these two
    modeBtn.addEventListener('click', () => {
      kickBy = 0; travel = 0;
      ctl = ctl ? 0 : num(CTL + '.side') === 2 ? 2 : 1; setControls(ctl); letGo(); ptrs.clear(); renderHint(); resize(); cv.focus({ preventScroll: true });
      UI.announce(ctl ? 'Joystick controls on' : 'Drag controls on');
    });

    const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }, WASD = { KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1] };
    const keyFor = code => {                 // → { pi, dx } to slide, { pi, kick } to kick
      const l = o.locals(); if (!l.length || l[0] < 0) return null;
      const two = l.length > 1, v = ARROWS[code] || WASD[code], pi = two && (WASD[code] || code === 'KeyF') ? l[1] : l[0];
      if (code === 'Space' || code === 'Enter' || code === 'KeyF') return { pi, kick: true };
      if (!v) return null;
      let [x, y] = vecToView(...v); if (st.players[pi].side !== viewSide()) { x = -x; y = -y; }
      return x ? { pi, dx: x } : y < 0 ? { pi, kick: true } : { pi };
    };
    const onKey = e => {
      if (!st || st.over || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || (e.target !== cv && e.target.closest?.('input,select,textarea,button,a,[role=dialog]'))) return;
      const a = keyFor(e.code); if (!a) return; e.preventDefault(); if (e.repeat) return;
      if (a.kick) send(a.pi, true); else { keys.add(e.code); send(a.pi, false); }
    };
    const offKey = e => keys.delete(e.code), blur = () => { keys.clear(); ptrs.clear(); letGo(); };
    addEventListener('keydown', onKey); addEventListener('keyup', offKey); addEventListener('blur', blur);

    function renderHint() {
      if (!st) return;
      root.classList.toggle('pad', padOn()); root.classList.toggle('swap', ctl === 2); root.classList.toggle('over', st.over);
      modeBtn.hidden = !alone() || st.over; const label = ctl ? 'Use drag' : 'Use joystick'; if (modeBtn.textContent !== label) modeBtn.textContent = label;
      if (st.over && stickId !== null) letGo();
      const l = o.locals(), touch = matchMedia('(pointer: coarse)').matches;
      hint.textContent = st.over ? '' : !l.length || l[0] < 0 ? 'You are watching this game.'
        : touch ? 'Drag to slide your players. Tap, or flick forward, to kick.' : l.length > 1 ? (land ? 'Left: ↑ ↓ to slide, Space to kick. Right: W S to slide, F to kick.' : 'Bottom: ← → to slide, Space to kick. Top: A D to slide, F to kick.') : `Move the mouse or press ${land ? '↑ ↓' : '← →'} to slide. Click or press Space to kick.`;
    }
    const events = ev => { for (const [t, v] of ev) t === 'kick' ? Sfx.tock(.9) : Sfx.tock(v * .7); };
    function loop(now) {
      if (dead) return; raf = requestAnimationFrame(loop); if (!st) return;
      const dt = Math.min(50, now - keyAt); keyAt = now;
      const held = {}; for (const c of keys) { const a = keyFor(c); if (a?.dx) held[a.pi] = (held[a.pi] || 0) + a.dx; }
      for (const pi in held) if (held[pi]) slide(+pi, (us[pi] || 0) + held[pi] * dt * .0042);
      cur = o.frame(now); if (cur?.events?.length) events(cur.events);
      if (padOn() && !st.over) {
        place();
        if (kickBy) { if (performance.now() > kickBy) kickBy = 0; else press(); }
      }
      draw(now);
    }
    raf = requestAnimationFrame(loop);

    return {
      set(ns, nm) {
        const fresh = !st || st.gid !== ns.gid || nm !== me; st = ns; me = nm; if (fresh) { bg = null; trail = []; goals = -1; wasOver = null; for (const x in us) delete us[x]; }
        const h = hudHTML(st, me); if (h !== hudHtml) { hud.innerHTML = h; hudHtml = h; resize(); }
        const n = st.score[0] + st.score[1], team = st.players[me]?.team ?? -1, solo = o.locals().length < 2;
        if (goals >= 0 && n > goals) { goalAt = performance.now(); UI.announce(st.msg); if (!st.over) { if (solo && team >= 0 && team !== st.last) Sfx.lose(); else Sfx.win(); } }
        if (wasOver === false && st.over) {
          if (!solo) UI.burst(`${st.players[st.winner].name} wins!`, 'big'); else if (team === st.winner) UI.burst(st.players.length > 2 ? 'Your team wins!' : 'You win!', 'big'); else if (team >= 0) Sfx.lose();
        }
        goals = n; wasOver = st.over;
        cv.setAttribute('aria-label', `Foosball table. ${st.score[0]} to ${st.score[1]}.`); renderHint();
      },
      resize,
      destroy() { dead = true; cancelAnimationFrame(raf); ro.disconnect(); removeEventListener('resize', resize); removeEventListener('keydown', onKey); removeEventListener('keyup', offKey); removeEventListener('blur', blur); },
    };
  }
  // what the screen draws when the match itself runs on this phone (single player, or the room host)
  function local(game) {
    return now => { game.advance(now); const st = game.st, a = st.phase === 'play' && !st.paused ? FOOS.clamp(game.acc + (now - game.at) / 1000, -0.02, 0.02) : 0,   // exactly where the ball is at this frame, between two steps
      sim = FOOS.copy(st.sim); sim.ball.x += sim.ball.vx * a; sim.ball.y += sim.ball.vy * a; const events = game.shown || []; game.shown = []; return { sim, phase: st.phase, left: st.left, paused: st.paused, events }; };
  }
  return { mount, local, hudHTML, controls, setControls };
})();

/* ======================================================================================= */
/*  Single-phone screen                                                                    */
/* ======================================================================================= */
const Foosball = (() => {
  const KEY = 'cardroom.foosball';
  let el = null, game = null, view = null, frame = null;
  let setup = { mode: 1, level: 1, to: 5, ...(load('setup') || {}) };
  function load(k) { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } }
  function save() { try { if (game) localStorage.setItem(KEY + '.game', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }
  const io = {
    update() { save(); view?.set(game.st, 0); if (el?.querySelector('.fb-foot')) foot(); },
    hold: () => document.visibilityState === 'hidden' || !!document.querySelector('dialog[open]'),   // rules, settings or another app: the match waits
    snap() { (game.shown ||= []).push(...game.ev); if (game.shown.length > 12) game.shown.length = 12; },
  };
  const human = pi => game?.st.players[pi]?.kind === 'human';
  function renderSetup() {
    const sel = (k, vals, f) => `<select data-o="${k}">${vals.map(v => `<option value="${v}" ${setup[k] == v ? 'selected' : ''}>${f(v)}</option>`).join('')}</select>`;
    const saved = load('game');
    el.innerHTML = `<div class="ludo-setup">
      <div class="ludo-hero biz-hero">⚽</div>
      <h2 class="wordmark small">Foosball</h2>
      <p class="tagline">Slide, block, kick</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone — create a room and pick Foosball</small></div><span class="go">›</span></a>
      <div class="or"><span>or play on this phone</span></div>
      <div class="opts">
        <label>Game ${sel('mode', [1, 2], v => v === 1 ? 'You vs computer' : '2 players, one phone')}</label>
        ${setup.mode === 1 ? `<label>Computer skill ${sel('level', [0, 1, 2], v => ['Easy', 'Medium', 'Hard'][v])}</label>` : ''}
        ${setup.mode === 1 ? `<label>Controls <select data-ctl>${['Drag on the table', 'Joystick left, Kick right', 'Joystick right, Kick left'].map((t, v) => `<option value="${v}" ${FoosballView.controls() === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}
        <label>Play to ${sel('to', [3, 5, 7, 10], v => v + ' goals')}</label>
      </div>
      <p class="hint small">${setup.mode === 1 ? `You are <b>red</b>. ${FoosballView.controls() ? 'Push the <b>joystick</b> to slide all your players together, and press <b>Kick</b> to kick with the row nearest the ball. Turn your phone on its side for an up-and-down stick.' : '<b>Drag</b> to slide all your players together, and <b>tap</b> or <b>flick forward</b> to kick with the row nearest the ball.'}` : 'Lay the phone between you: each player drags and taps on <b>their own half</b> of the table.'}</p>
      ${saved && !saved.over && saved.sim ? '<button class="b b-ghost wide" data-k="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-k="start">Start game</button>
    </div>`;
  }
  function foot() { const f = el.querySelector('.fb-foot'), h = game.st.over ? '<button class="b b-raise big" data-k="again">Play again</button><button class="b b-ghost wide small-b2" data-k="menu">Change setup</button>' : '<button class="b b-ghost wide small-b2" data-k="menu">Setup / quit</button>'; if (f._h !== h) { f.innerHTML = h; f._h = h; view?.resize(); } }
  function start(st) {
    game?.stop(); view?.destroy();
    const players = +setup.mode === 2 ? [{ name: 'Red', kind: 'human' }, { name: 'Blue', kind: 'human' }] : [{ name: 'You', kind: 'human' }, { name: 'Leo 🤖', kind: 'cpu' }];
    game = st ? FoosballGame.restore(st, io) : new FoosballGame({ players, to: +setup.to, level: +setup.level }, io);
    frame = FoosballView.local(game);
    el.innerHTML = '<div class="fb-root"></div><div class="fb-foot"></div>';
    view = FoosballView.mount(el.querySelector('.fb-root'), {
      frame, locals: () => human(1) ? [0, 1] : [0], onInput: (pi, u, k) => game?.input(pi, { u, k }), reserve: () => (el?.querySelector('.fb-foot')?.offsetHeight || 0) + 48,
    });
    foot(); view.set(game.st, 0); game.run();
  }
  function onClick(e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    const k = b.dataset.k;
    if (!game) { if (k === 'start') return start(); if (k === 'resume') return start(load('game')); return; }
    if (k === 'again') return start();
    if (k === 'menu') { const go = () => { game.stop(); save(); view?.destroy(); view = null; game = null; renderSetup(); }; if (!game.st.over) UI.ask('Leave this game? It is saved — you can resume it later.', 'Leave').then(ok => ok && game && go()); else go(); }
  }
  function onChange(e) {
    if ('ctl' in e.target.dataset) { FoosballView.setControls(+e.target.value); renderSetup(); el.querySelector('[data-ctl]').focus(); return; }
    const o = e.target.dataset.o; if (o) { setup[o] = +e.target.value; save(); if (!game) renderSetup(); } }
  function mount(container) { el = container; el.onclick = onClick; el.onchange = onChange; game = null; renderSetup(); }
  function unmount() { game?.stop(); if (game && !game.st.over) save(); view?.destroy(); view = null; game = null; if (el) el.onclick = el.onchange = null; el = null; }
  return { mount, unmount, get game() { return game; } };
})();
