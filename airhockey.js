// Air Hockey — real-time: 1 against 1, or 2 v 2 where each partner guards the left or right half of their end.
//   AH            : table geometry and the fixed-step physics (no DOM). Every phone runs exactly the same step function.
//   AirHockeyGame : rules engine — runs on this phone, or on the room host for online play
//   AirHockeyNet  : what a guest's phone runs online: it predicts ahead of the host so the mallet and puck never lag
//   AirHockeyView : canvas table, touch / mouse / keyboard
//   AirHockey     : the single-phone screen (against the computer, or two people sharing one screen)
//
// Table coordinates are shared by everyone: side 0 defends the bottom (y = H), side 1 the top. Phones on side 1 draw it turned round.
const AH = (() => {
  const W = 600, H = 1000, RP = 26, RM = 42, GOAL = 220, RC = 120, HZ = 120, DT = 1000 / HZ;
  const PMAX = 1900, MMAX = 3000, REACH = 0.35, SMOOTH = 0.2, E_W = 0.92, E_M = 0.85, DRAG = Math.exp(-0.22 / HZ);
  const GL = (W - GOAL) / 2, GR = (W + GOAL) / 2;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // where a mallet's centre may be. lane: -1 = the whole end, 0 = left half, 1 = right half (as seen on the shared table)
  function limits(side, lane) {
    return { x0: lane === 1 ? W / 2 + RM : RM, x1: lane === 0 ? W / 2 - RM : W - RM, y0: side === 0 ? H / 2 + RM : RM, y1: side === 0 ? H - RM : H / 2 - RM };
  }
  // The table's corners are rounded (radius RC), so a puck pushed along one wall comes out along the next instead of jamming.
  // For a disc of radius r at x, y: how far it is past the curve and the direction out of the table, or null.
  function curve(x, y, r) {
    const cx = x < RC ? RC : x > W - RC ? W - RC : x, cy = y < RC ? RC : y > H - RC ? H - RC : y;
    if (cx === x || cy === y) return null;
    const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy); return d > RC - r ? { by: d - RC + r, nx: dx / d, ny: dy / d } : null;
  }
  function confine(m, x, y) {
    const l = limits(m.side, m.lane); x = clamp(x, l.x0, l.x1); y = clamp(y, l.y0, l.y1);
    const c = curve(x, y, RM); return c ? [x - c.nx * c.by, y - c.ny * c.by] : [x, y];
  }
  function mallet(side, lane) {
    const x = lane < 0 ? W / 2 : lane === 0 ? W * 0.3 : W * 0.7, y = side === 0 ? H - 150 : 150;
    return { side, lane, x, y, vx: 0, vy: 0, tx: x, ty: y };
  }
  const serveSpot = side => ({ x: W / 2, y: side === 0 ? H * 0.68 : H * 0.32, vx: 0, vy: 0 });

  function walls(p, ev) {
    const hit = v => { if (ev && Math.abs(v) > 60) ev.push({ t: 'wall', v: Math.min(1, Math.abs(v) / PMAX) }); };
    const c = curve(p.x, p.y, RP);
    if (c) { p.x -= c.nx * c.by; p.y -= c.ny * c.by; const vn = p.vx * c.nx + p.vy * c.ny; if (vn > 0) { hit(vn); p.vx -= (1 + E_W) * vn * c.nx; p.vy -= (1 + E_W) * vn * c.ny; } return; }
    if (p.x < RP) { p.x = RP; if (p.vx < 0) { hit(p.vx); p.vx *= -E_W; } }
    else if (p.x > W - RP) { p.x = W - RP; if (p.vx > 0) { hit(p.vx); p.vx *= -E_W; } }
    if (p.y >= RP && p.y <= H - RP) return;
    const top = p.y < H / 2, line = top ? 0 : H, out = top ? -1 : 1;
    if (p.x > GL && p.x < GR) {   // in the goal mouth: only the two posts are in the way
      for (const gx of [GL, GR]) {
        const dx = p.x - gx, dy = p.y - line, d = Math.hypot(dx, dy);
        if (d >= RP || !d) continue;
        const nx = dx / d, ny = dy / d, vn = p.vx * nx + p.vy * ny;
        p.x = gx + nx * RP; p.y = line + ny * RP;
        if (vn < 0) { hit(vn); p.vx -= (1 + E_W) * vn * nx; p.vy -= (1 + E_W) * vn * ny; }
      }
      if ((p.y - line) * out > 0) p.x = clamp(p.x, GL + RP, GR - RP);
    } else {
      p.y = top ? RP : H - RP;
      if (p.vy * out > 0) { hit(p.vy); p.vy *= -E_W; }
    }
  }

  // before the serve nobody may stand on the puck: it would jump out from under the mallet when play starts
  function apart(m, p) {
    let nx = m.x - p.x, ny = m.y - p.y, d = Math.hypot(nx, ny); if (d >= RP + RM) return;
    if (d < 0.001) { nx = 0; ny = m.side === 0 ? 1 : -1; d = 1; }
    [m.x, m.y] = confine(m, p.x + nx / d * (RP + RM), p.y + ny / d * (RP + RM));
    m.tx = m.x; m.ty = m.y;   // and it doesn't spring at the puck either: it waits there until the finger moves again
  }

  // One 1/120 s step. s = { p: puck, m: [mallets] }. Mallets chase their target; the puck only moves when the game is live.
  function step(s, live, ev) {
    for (const m of s.m) {
      const ox = m.x, oy = m.y;
      let dx = (m.tx - m.x) * REACH, dy = (m.ty - m.y) * REACH;
      const d = Math.hypot(dx, dy), cap = MMAX / HZ;
      if (d > cap) { dx *= cap / d; dy *= cap / d; }
      [m.x, m.y] = confine(m, m.x + dx, m.y + dy);
      if (!live) apart(m, s.p);
      // A finger's position arrives in bursts, so the mallet moves in little spurts. Its hits use the evened-out speed, or
      // the same swipe would send the puck off slowly one time and at full speed the next.
      m.vx += ((m.x - ox) * HZ - m.vx) * SMOOTH; m.vy += ((m.y - oy) * HZ - m.vy) * SMOOTH;
    }
    if (!live) return;
    const p = s.p, R = RP + RM;
    p.vx *= DRAG; p.vy *= DRAG;
    p.x += p.vx / HZ; p.y += p.vy / HZ;
    s.m.forEach((m, i) => {
      let nx = p.x - m.x, ny = p.y - m.y, d = Math.hypot(nx, ny);
      if (d >= R) return;
      if (d < 0.001) { nx = 0; ny = m.side === 0 ? -1 : 1; d = 1; }
      nx /= d; ny /= d;
      p.x = m.x + nx * R; p.y = m.y + ny * R;
      const vn = (p.vx - m.vx) * nx + (p.vy - m.vy) * ny;
      if (vn < 0) {
        p.vx -= (1 + E_M) * vn * nx; p.vy -= (1 + E_M) * vn * ny;
        if (ev && vn < -40) ev.push({ t: 'hit', i, v: Math.min(1, -vn / PMAX) });
      }
    });
    const sp = Math.hypot(p.vx, p.vy);
    if (sp > PMAX) { p.vx *= PMAX / sp; p.vy *= PMAX / sp; }
    walls(p, ev);
    for (const m of s.m) {   // squeezed between a mallet and the wall: the mallet gives way, never the puck
      const nx = p.x - m.x, ny = p.y - m.y, d = Math.hypot(nx, ny);
      if (d >= R - 0.01 || d <= 0.001) continue;
      const ox = m.x, oy = m.y, ux = nx / d, uy = ny / d, vn = p.vx * ux + p.vy * uy;
      [m.x, m.y] = confine(m, p.x - ux * R, p.y - uy * R);
      m.vx += (m.x - ox) * HZ * SMOOTH; m.vy += (m.y - oy) * HZ * SMOOTH;   // held up by the puck, so not really moving
      if (vn < 0) { p.vx -= vn * ux; p.vy -= vn * uy; }   // and the puck may not rattle between the two, faster every time
    }
    if (ev && p.y < -RP) ev.push({ t: 'goal', side: 0 });
    else if (ev && p.y > H + RP) ev.push({ t: 'goal', side: 1 });
    p.y = clamp(p.y, -RP - 1, H + RP + 1);
  }
  return { W, H, RP, RM, RC, GOAL, GL, GR, HZ, DT, PMAX, MMAX, now, clamp, limits, confine, mallet, serveSpot, step };
})();

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update(), fx(name, pi), snap?(data) (30 times a second, online only), hold?() → true while the game must stand still }
// phases: wait (online: everyone touches the table first) → count (3-2-1) → play → goal → play … → over
class AirHockeyGame {
  constructor({ players, level = 1, to = 7, wait = false }, io) {
    const duo = players.length === 4;
    this.st = {
      players: players.map((p, i) => ({ id: p.id || 'p' + i, name: p.name, kind: p.kind, side: i % 2, team: i % 2, lane: duo ? (i < 2 ? 0 : 1) : -1, ready: p.kind === 'cpu', away: false })),
      score: [0, 0], to, level, phase: wait ? 'wait' : 'count', freeze: wait ? AirHockeyGame.WAIT : AirHockeyGame.COUNT, tick: 0, paused: false,
      p: AH.serveSpot(Math.random() < 0.5 ? 0 : 1), pos: { side: -1, t: 0 }, msg: `First to ${to} goals wins`, log: [], over: false, winner: -1,
    };
    this.st.m = this.st.players.map(p => AH.mallet(p.side, p.lane));
    this.setup(io);
    GameLog.add(this.st, this.st.msg);
  }
  static restore(st, io) {
    const g = Object.create(AirHockeyGame.prototype);
    g.st = st; g.setup(io);
    if (['play', 'goal', 'count'].includes(st.phase)) { if (st.phase === 'goal') st.p = AH.serveSpot(st.serve || 0); g.countdown(); }   // nobody is caught out by a game that starts mid-rally
    return g;
  }
  setup(io) { this.io = io; this.ack = {}; this.brains = {}; this.heard = []; this.sent = []; this.acc = 0; this.last = 0; this.timer = null; }
  P(pi) { return this.st.players[pi]; }
  sideName(s) { return this.st.players.filter(p => p.side === s).map(p => p.name).join(' & '); }
  up() { this.io.update(); }
  countdown() { this.st.phase = 'count'; this.st.freeze = AirHockeyGame.COUNT; }

  run() { this.last = AH.now(); clearInterval(this.timer); this.timer = setInterval(() => this.advance(), 8); this.up(); }
  stop() { clearInterval(this.timer); this.timer = null; }
  // Catch the simulation up with the clock. Called by the timer, and by the screen right before it draws.
  advance() {
    const st = this.st, t = AH.now(), dt = t - this.last;
    this.last = t;
    if (!this.timer || st.over || st.paused) return;
    if (this.io.hold?.()) { this.held = true; return; }
    if (this.held) { this.held = false; if (st.phase === 'play') { this.countdown(); this.up(); } }
    this.acc += Math.min(60, Math.max(0, dt));   // after a hiccup or a sleep the game carries on, it doesn't fast-forward (the puck would seem to shoot off)
    while (this.acc >= AH.DT && !st.over) { this.acc -= AH.DT; this.tick(); }
  }
  setPaused(on) {
    const st = this.st; if (st.over || st.paused === on) return;
    st.paused = on; if (!on && st.phase === 'play') this.countdown();
    this.up();
    if (this.io.snap) this.snapshot();
  }

  tick() {
    const st = this.st, ev = [];
    st.tick++;
    st.players.forEach((p, i) => { if (p.kind === 'cpu' || p.away) this.think(i); });
    AH.step(st, st.phase === 'play', ev);
    if (st.phase === 'play') {
      this.heard.push(...ev); this.sent.push(...ev);
      const g = ev.find(e => e.t === 'goal');
      if (g) this.goal(g.side); else this.possession();
    } else {
      st.freeze--;
      if (st.phase === 'wait') { if (st.freeze <= 0 || st.players.every(p => p.ready || p.away)) { this.countdown(); this.up(); } }
      else {
        if (st.phase === 'goal' && st.freeze === AirHockeyGame.SERVE) st.p = AH.serveSpot(st.serve);
        if (st.freeze <= 0) { st.phase = 'play'; st.pos = { side: -1, t: 0 }; this.up(); }
      }
    }
    if (this.heard.length > 24) this.heard.splice(0, this.heard.length - 24);
    if (this.io.snap && (st.tick % 4 === 0 || st.over)) this.snapshot();
  }
  goal(side) {
    const st = this.st, by = this.sideName(side);
    st.score[side]++;
    const line = `${st.score[0]}–${st.score[1]}`;
    GameLog.add(st, `Goal for ${by} (${line})`);
    if (st.score[side] >= st.to) {
      st.over = true; st.winner = side; st.phase = 'over';
      const you = by === 'You';
      st.msg = `${by} ${you || by.includes(' & ') ? 'win' : 'wins'} ${Math.max(...st.score)}–${Math.min(...st.score)}`;
      GameLog.add(st, st.msg);
      this.io.fx('winner', st.players.findIndex(p => p.side === side));
    } else {
      st.serve = 1 - side; st.phase = 'goal'; st.freeze = AirHockeyGame.GOAL;
      st.msg = `Goal for ${by}!`;
      this.io.fx('goal', st.players.findIndex(p => p.side === side));
    }
    this.up();
  }
  // Nobody may keep the puck: after 7 seconds at one end it goes to the other (this also frees a puck stuck in a corner)
  possession() {
    const st = this.st, side = st.p.y > AH.H / 2 ? 0 : 1;
    if (st.pos.side !== side) { st.pos = { side, t: 0 }; return; }
    if (++st.pos.t < AirHockeyGame.KEEP) return;
    st.msg = `7 seconds up: puck to ${this.sideName(1 - side)}`;
    GameLog.add(st, st.msg);
    st.serve = 1 - side; st.p = AH.serveSpot(st.serve); st.phase = 'goal'; st.freeze = AirHockeyGame.SERVE - 1;
    this.up();
  }

  // a person's finger: where they want their mallet. seq numbers let their phone line its prediction up with ours
  aim(pi, x, y, seq) {
    const m = this.st.m[pi], p = this.P(pi);
    if (!m || p.kind === 'cpu' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    [m.tx, m.ty] = AH.confine(m, x, y);
    if (Number.isFinite(seq)) this.ack[pi] = [seq, this.st.tick];
    if (!p.ready) { p.ready = true; this.up(); }
    return true;
  }
  snapshot() {
    const st = this.st, r = v => Math.round(v * 100) / 100;
    this.io.snap({ t: 'ah', n: st.tick, ph: st.paused ? 'paused' : st.phase, f: st.freeze, c: st.phase === 'play' ? st.pos.t : 0,
      p: [st.p.x, st.p.y, st.p.vx, st.p.vy].map(r), m: st.m.map(m => [m.x, m.y, m.vx, m.vy, m.tx, m.ty].map(r)),
      k: st.players.map((_, i) => this.ack[i] ? [this.ack[i][0], st.tick - this.ack[i][1]] : null),
      e: this.sent.filter(e => e.t !== 'goal').map(e => [e.t === 'hit' ? e.i : -1, Math.round(e.v * 100) / 100]) });
    this.sent = [];
  }

  setAway(pi, on) { const p = this.P(pi); if (p && p.kind === 'human' && p.away !== on) { p.away = on; delete this.brains[pi]; delete this.ack[pi]; this.up(); } }
  forfeit(pi) { const p = this.P(pi); if (p && p.kind === 'human') { p.kind = 'cpu'; p.ready = true; p.away = false; GameLog.add(this.st, `${p.name} left. A computer plays on`); this.up(); } }

  /* computer player: guards its goal, gets behind the puck and drives it at the far goal */
  think(pi) {
    const st = this.st, lv = AH.clamp(st.level ?? 1, 0, 2), m = st.m[pi], b = this.brains[pi] ||= { t: 0, x: m.x, y: m.y };
    if (--b.t <= 0) { b.t = Math.round([20, 11, 5][lv] * (0.7 + Math.random() * 0.6)); [b.x, b.y] = this.plan(m, lv); }
    const dx = b.x - m.tx, dy = b.y - m.ty, d = Math.hypot(dx, dy), max = [620, 1050, 1750][lv] / AH.HZ, k = d > max ? max / d : 1;
    [m.tx, m.ty] = AH.confine(m, m.tx + dx * k, m.ty + dy * k);
  }
  plan(m, lv) {   // worked out as if our goal were at the bottom, then turned back
    const { W, H, RM, RP } = AH, flip = m.side === 1, st = this.st, F = (x, y) => (flip ? [W - x, H - y] : [x, y]);
    const [px, py] = F(st.p.x, st.p.y), vx = flip ? -st.p.vx : st.p.vx, vy = flip ? -st.p.vy : st.p.vy, [mx, my] = F(m.x, m.y);
    const l = AH.limits(m.side, m.lane), lo = flip ? W - l.x1 : l.x0, hi = flip ? W - l.x0 : l.x1;
    const err = (Math.random() - 0.5) * 2 * [75, 30, 9][lv], out = (x, y) => F(AH.clamp(x, lo, hi), AH.clamp(y, H / 2 + RM, H - RM));
    const home = () => out(W / 2 + (px - W / 2) * 0.4 + err * 0.3, H - 135);
    if (st.phase !== 'play') return home();
    const block = () => {   // where will it cross our line, counting bounces off the side walls?
      const line = H - 175, span = W - 2 * RP; let x = px - RP + vx * (line - py) / vy;
      x = ((x % (2 * span)) + 2 * span) % (2 * span); if (x > span) x = 2 * span - x;
      return out(AH.clamp(x + RP, AH.GL - 30, AH.GR + 30) + err, line);
    };
    if (py < H / 2 - 5) return vy > 80 ? block() : home();
    if (vy > 750 && py < my - 60) return block();
    if (m.lane >= 0 && (px < lo - RM || px > hi + RM)) return home();   // the partner's puck
    const wall = py > H - 110;
    if (my > py + 15 && !wall) {
      const ax = W / 2 + (Math.random() - 0.5) * (lv === 2 ? 150 : 260), fx = px + vx * 0.06, fy = py + vy * 0.06;
      const dl = Math.hypot(ax - fx, fy), ux = (ax - fx) / dl, uy = -fy / dl;
      const side = Math.abs((mx - fx) * uy - (my - fy) * ux), back = F(...AH.confine(m, ...out(fx - ux * 92, fy - uy * 92)));   // beside a wall we can't get right behind it: as near as we can is good enough
      return side < 34 || Math.hypot(mx - back[0], my - back[1]) < 14 ? out(fx + ux * 80 + err * 0.4, fy + uy * 80) : out(fx - ux * 92, fy - uy * 92);
    }
    // It is behind us, or by our back wall. Going straight at it would pin it there or knock it into our own goal, so go round it:
    // clear of it sideways first, then down. By the wall, take the side nearer the middle and sweep it out round the corner.
    let go = wall ? (px < W / 2 ? 1 : -1) : mx >= px ? 1 : -1; if (px + go * 95 < lo || px + go * 95 > hi) go = -go;
    const beside = (mx - px) * go;
    if (wall && beside > 30 && my > H - RM - 25) return out(px - go * 70, H - RM);
    if (beside < 72) return beside < -50 && Math.abs(my - py) < 72 ? out(mx, py - 100) : out(px + go * 95, Math.min(my, py - 78));
    return out(px + go * 90, wall ? H - RM : py + 105);
  }
}
Object.assign(AirHockeyGame, { WAIT: 25 * AH.HZ, COUNT: 3 * AH.HZ, GOAL: 1.9 * AH.HZ, SERVE: 0.7 * AH.HZ, KEEP: 7 * AH.HZ });

/* ======================================================================================= */
/*  A guest's phone                                                                        */
/* ======================================================================================= */
// The host decides everything, but its news is always a little old. So this phone runs the same physics itself: every snapshot
// says which of our inputs the host had already used; we start from there and replay the ones it hasn't seen yet. What is on
// screen is therefore the table as it will be when our finger's position reaches the host, and our own hits are instant.
class AirHockeyNet {
  constructor(send) { this.send = send; this.st = null; this.me = -1; this.s = null; this.hist = []; this.used = -1; this.want = null; this.sentAt = 0; this.cur = this.clock(); this.heard = []; this.phase = 'wait'; this.freeze = 0; this.keep = 0; this.off = null; this.seen = 0; this.drawn = AH.now(); }
  clock() { return Math.floor(AH.now() / AH.DT); }
  set(st, me) {
    this.st = st; this.me = me;
    if (!this.s || this.s.m.length !== st.m.length) { this.s = { p: { ...st.p }, m: st.m.map(m => ({ ...m })) }; this.off = null; this.phase = st.paused ? 'paused' : st.phase; this.freeze = st.freeze; }
    if (st.over) this.phase = 'over';
  }
  live() { return this.phase === 'play'; }
  stepTo(tick, from, ev) {
    const mine = this.s.m[this.me];
    for (let t = from; t < tick; t++) {
      if (mine) for (let i = this.hist.length - 1; i >= 0; i--) if (this.hist[i].s <= t) { if (this.hist[i].s > this.used) { this.used = this.hist[i].s; mine.tx = this.hist[i].x; mine.ty = this.hist[i].y; } break; }
      AH.step(this.s, this.live(), ev);
    }
  }
  snap(e) {
    if (!this.st || !this.s || e.m.length !== this.s.m.length) return;
    const was = this.shown(), phase = this.phase;
    this.seen = AH.now(); this.phase = e.ph; this.freeze = e.f; this.keep = e.c;
    [this.s.p.x, this.s.p.y, this.s.p.vx, this.s.p.vy] = e.p;
    e.m.forEach((a, i) => { const m = this.s.m[i]; [m.x, m.y, m.vx, m.vy, m.tx, m.ty] = a; });
    const k = e.k[this.me]; this.used = k ? k[0] : -1;   // our moves up to here are already in the host's table
    if (k && e.ph !== 'paused') {
      const from = Math.max(k[0] + k[1], this.cur - AirHockeyNet.AHEAD);
      while (this.hist.length > 1 && this.hist[1].s <= from) this.hist.shift();
      this.stepTo(this.cur, from, null);
    }
    for (const [i, v] of e.e) if (i >= 0 && i !== this.me) this.heard.push({ t: 'hit', i, v });
    // slide from what was on screen to the corrected position instead of jumping
    const d = (a, b, max) => { const x = a.x - b.x, y = a.y - b.y; return Math.hypot(x, y) > max ? [0, 0] : [x, y]; };
    this.off = { p: phase !== e.ph ? [0, 0] : d(was.p, this.s.p, 400), m: this.s.m.map((m, i) => d(was.m[i], m, 260)) };
  }
  shown() {
    const o = this.off, at = (q, f) => ({ ...q, x: q.x + (f ? f[0] : 0), y: q.y + (f ? f[1] : 0) });
    return { p: at(this.s.p, o && o.p), m: this.s.m.map((m, i) => at(m, o && o.m[i])) };
  }
  aim(pi, x, y) { const m = this.s && this.s.m[this.me]; if (m && pi === this.me) this.want = AH.confine(m, x, y); }
  target(pi) { const m = this.s.m[pi]; return pi === this.me && this.want ? this.want : [m.tx, m.ty]; }
  // called once per drawn frame
  frame() {
    const t = AH.now(), tick = this.clock(), dt = t - this.drawn; this.drawn = t;
    if (this.want && tick - this.sentAt >= 3) {   // up to 40 inputs a second; a still finger only checks in twice a second
      const h = this.hist[this.hist.length - 1], x = Math.round(this.want[0] * 10) / 10, y = Math.round(this.want[1] * 10) / 10;
      if (!h || h.x !== x || h.y !== y || tick - this.sentAt >= 60) {
        this.sentAt = tick; this.hist.push({ s: tick, x, y }); if (this.hist.length > 90) this.hist.shift();
        this.send({ type: 'm', s: tick, x, y });
      }
    }
    const fresh = t - this.seen < 600, ev = [];
    if (fresh && this.phase !== 'paused') { this.stepTo(tick, Math.max(this.cur, tick - AirHockeyNet.AHEAD), ev); if (this.phase !== 'play') this.freeze -= Math.max(0, tick - this.cur); }
    this.cur = tick;
    for (const e of ev) if (e.t === 'wall' || (e.t === 'hit' && e.i === this.me)) this.heard.push(e);
    if (this.heard.length > 24) this.heard.splice(0, this.heard.length - 24);
    if (this.off) { const k = Math.exp(-dt / 55); for (const o of this.off.m) { o[0] *= k; o[1] *= k; }
      // the puck more gently, and never in a rush that looks like a hit
      const o = this.off.p, d = Math.hypot(o[0], o[1]), q = d > 0 ? Math.max(Math.exp(-dt / 130), 1 - 0.7 * dt / d) : 0; o[0] *= q; o[1] *= q; }
    return { ...this.shown(), phase: this.phase, freeze: this.freeze, keep: this.keep };
  }
}
AirHockeyNet.AHEAD = 48;   // never predict more than 0.4 s ahead

// the same interface for a game running on this very phone (single phone, or the room host)
class AirHockeyLocal {
  constructor(game, me) { this.game = game; this.me = me; }
  get st() { return this.game.st; }
  get heard() { return this.game.heard; }
  aim(pi, x, y) { this.game.aim(pi, x, y); }
  target(pi) { const m = this.st.m[pi]; return [m.tx, m.ty]; }
  frame() {
    const g = this.game, st = g.st; g.advance();
    const f = st.paused || st.over ? 0 : g.acc / 1000, live = st.phase === 'play' ? f : 0;   // draw between steps: smooth on any refresh rate
    return { p: { ...st.p, x: st.p.x + st.p.vx * live, y: st.p.y + st.p.vy * live }, m: st.m.map(m => ({ ...m, x: m.x + m.vx * f, y: m.y + m.vy * f })),
      phase: st.paused ? 'paused' : st.phase, freeze: st.freeze, keep: st.phase === 'play' ? st.pos.t : 0 };
  }
}

/* ======================================================================================= */
/*  View                                                                                   */
/* ======================================================================================= */
const AirHockeyView = (() => {
  const { W, H, RP, RM, GL, GR, HZ } = AH, M = 30, esc = s => UI.esc(s);
  const COL = [['#ff8a7a', '#dc3b30', '#8d1b14'], ['#8db8ff', '#2a63d8', '#123782']];
  const NAMES = ['Red', 'Blue'];

  function hudHTML(st, me) {
    const mySide = st.players[me]?.side ?? -1;
    const box = s => `<div class="ah-side s${s}${mySide === s ? ' me' : ''}"><i aria-hidden="true"></i><span class="ah-n">${st.players.filter(p => p.side === s).map(p => esc(p.name) + (p.away ? ' <em>(away)</em>' : '')).join(' &amp; ')}</span><b aria-label="${NAMES[s]} ${st.score[s]}">${st.score[s]}</b></div>`;
    return `<div class="ah-top">${box(0)}<small>to ${st.to}</small>${box(1)}</div><div class="ah-msg">${esc(status(st, me))}</div>`;
  }
  function status(st, me) {
    if (st.over) return '🏆 ' + st.msg;
    if (st.paused) return 'Paused';
    if (st.phase === 'wait') {
      const w = st.players.filter(p => !p.ready && !p.away);
      return st.players[me] && !st.players[me].ready ? 'Touch the table to start' : w.length ? `Waiting for ${w.map(p => p.name).join(', ')} to touch the table` : 'Get ready';
    }
    return st.msg;
  }

  // o: { people: [player numbers steered on this screen], below(): px to keep free under the table }
  function mount(root, o) {
    root.innerHTML = '<div class="ah-hud"></div><div class="ah-board"><canvas tabindex="0" role="application" aria-label="Air hockey table. Drag your mallet, or use the arrow keys."></canvas></div>';
    const cv = root.querySelector('canvas'), ctx = cv.getContext('2d'), hud = root.querySelector('.ah-hud'), box = root.querySelector('.ah-board');
    let src = null, raf = 0, dead = false, wide = false, flip = false, k = 0, dpr = 1, bg = null, bgKey = '', hudKey = '', said = '', trail = [], glow = 0, prev = AH.now();
    const held = new Map(), keys = new Set();
    const people = () => o.people() || [];

    // the table → canvas pixels: turned round for the far side, and laid on its side when the screen is wide
    const matrix = s => {
      const f = flip;
      return wide ? (f ? [0, -s, s, 0, M * s, (M + W) * s] : [0, s, -s, 0, (M + H) * s, M * s]) : (f ? [-s, 0, 0, -s, (M + W) * s, (M + H) * s] : [s, 0, 0, s, M * s, M * s]);
    };
    const toTable = e => {
      const r = cv.getBoundingClientRect(), full = (wide ? H : W) + 2 * M, u = (e.clientX - r.left) / r.width * full - M, v = (e.clientY - r.top) / r.width * full - M;
      const [x, y] = wide ? [v, H - u] : [u, v];
      return flip ? [W - x, H - y] : [x, y];
    };
    function resize() {
      if (dead) return;
      const w = box.clientWidth; if (!w) return;
      const appH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-h')) || innerHeight;
      const scroller = root.closest('#view'), z = box.getBoundingClientRect().width / w || 1;
      const top = box.getBoundingClientRect().top + (scroller ? scroller.scrollTop : 0), h = Math.max(200, (appH - top - (o.below?.() ?? 0)) / z);
      const up = Math.min(w / (W + 2 * M), h / (H + 2 * M)), across = Math.min(w / (H + 2 * M), h / (W + 2 * M));
      wide = across > up * 1.05; k = Math.max(up, across);
      dpr = Math.min(2.5, devicePixelRatio || 1);
      const cw = Math.floor(((wide ? H : W) + 2 * M) * k), ch = Math.floor(((wide ? W : H) + 2 * M) * k);
      if (cv.style.width !== cw + 'px' || cv.style.height !== ch + 'px' || cv.width !== Math.round(cw * dpr)) {
        cv.style.width = cw + 'px'; cv.style.height = ch + 'px'; cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
      }
    }
    const ro = new ResizeObserver(resize); ro.observe(box); addEventListener('resize', resize);

    function paintTable(s) {
      bg = document.createElement('canvas'); bg.width = cv.width; bg.height = cv.height;
      const g = bg.getContext('2d'); g.setTransform(...matrix(s));
      g.fillStyle = '#2b2119'; g.beginPath(); g.roundRect(-M, -M, W + 2 * M, H + 2 * M, AH.RC); g.fill();
      g.strokeStyle = '#6b5442'; g.lineWidth = 3; g.beginPath(); g.roundRect(-M + 6, -M + 6, W + 2 * M - 12, H + 2 * M - 12, AH.RC - 6); g.stroke();
      g.save(); g.beginPath(); g.roundRect(0, 0, W, H, AH.RC); g.clip();
      g.fillStyle = '#eef3f4'; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(42,99,216,.07)'; g.fillRect(0, 0, W, H / 2); g.fillStyle = 'rgba(220,59,48,.07)'; g.fillRect(0, H / 2, W, H / 2);
      g.fillStyle = 'rgba(40,60,70,.16)';
      for (let x = 25; x < W; x += 25) for (let y = 25; y < H; y += 25) { g.beginPath(); g.arc(x, y, 1.7, 0, 7); g.fill(); }
      g.lineWidth = 7;
      for (const [y, c] of [[0, COL[1][1]], [H, COL[0][1]]]) { g.strokeStyle = c; g.globalAlpha = .55; g.beginPath(); g.arc(W / 2, y, 165, 0, 7); g.stroke(); g.globalAlpha = 1; }
      g.strokeStyle = '#2f3a40'; g.lineWidth = 6; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
      g.beginPath(); g.arc(W / 2, H / 2, 82, 0, 7); g.fillStyle = '#eef3f4'; g.fill(); g.stroke();
      if (src.st.players.length === 4) { g.setLineDash([10, 16]); g.lineWidth = 3; g.globalAlpha = .4; g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, H / 2 - 82); g.moveTo(W / 2, H / 2 + 82); g.lineTo(W / 2, H); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; }
      g.restore();
      for (const [y, c] of [[-M + 4, COL[1]], [H, COL[0]]]) { g.fillStyle = '#0d0a08'; g.beginPath(); g.roundRect(GL, y, GR - GL, M - 4, 6); g.fill(); g.strokeStyle = c[1]; g.lineWidth = 5; g.stroke(); }
    }
    const disc = (x, y, r, c, inner) => {
      ctx.fillStyle = 'rgba(20,25,30,.26)'; ctx.beginPath(); ctx.arc(x, y, r + 4, 0, 7); ctx.fill();
      ctx.fillStyle = c[2]; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      ctx.fillStyle = c[1]; ctx.beginPath(); ctx.arc(x, y, r - 3, 0, 7); ctx.fill();
      if (inner) { ctx.fillStyle = c[2]; ctx.beginPath(); ctx.arc(x, y, r * .62, 0, 7); ctx.fill(); ctx.fillStyle = c[0]; ctx.beginPath(); ctx.arc(x, y, r * .46, 0, 7); ctx.fill(); }
      else { ctx.strokeStyle = c[0]; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, r * .62, 0, 7); ctx.stroke(); }
    };
    function label(text, sub) {
      const s = Math.min(cv.width, cv.height) / 600;
      ctx.setTransform(1, 0, 0, 1, cv.width / 2, cv.height / 2); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `800 ${(text.length > 9 ? 40 : 88) * s}px Inter, sans-serif`;
      const w = Math.min(cv.width * .94, Math.max(150 * s, ctx.measureText(text).width + 60 * s)), h = (sub ? 160 : 124) * s;
      ctx.fillStyle = 'rgba(24,18,13,.84)'; ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, 28 * s); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(text, 0, (sub ? -18 : 4) * s, w - 24 * s);
      if (sub) { ctx.font = `600 ${26 * s}px Inter, sans-serif`; ctx.fillStyle = '#e6d9c8'; ctx.fillText(sub, 0, 50 * s, w - 24 * s); }
    }
    function draw(f) {
      const s = k * dpr, st = src.st, key = [cv.width, cv.height, wide, flip, st.players.length].join();
      if (key !== bgKey) { bgKey = key; paintTable(s); trail = []; }
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(bg, 0, 0);
      ctx.setTransform(...matrix(s));
      const calm = UI.reduced.matches;
      if (glow > 0 && !calm) { ctx.fillStyle = `rgba(255,255,255,${glow * .5})`; ctx.fillRect(0, 0, W, H); }
      if (f.phase === 'play' && !calm) { trail.push([f.p.x, f.p.y]); if (trail.length > 9) trail.shift(); } else trail = [];
      trail.forEach(([x, y], i) => { ctx.fillStyle = `rgba(35,40,45,${i / 60})`; ctx.beginPath(); ctx.arc(x, y, RP * (.5 + i / 20), 0, 7); ctx.fill(); });
      disc(f.p.x, f.p.y, RP, ['#8b949a', '#23282c', '#0b0d0f']);
      f.m.forEach((m, i) => {
        disc(m.x, m.y, RM, COL[st.players[i].side], true);
        if (people().includes(i)) { ctx.strokeStyle = '#1f1a17'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(m.x, m.y, RM + 7, 0, 7); ctx.stroke(); }
      });
      if (f.phase === 'paused') label('Paused');
      else if (f.phase === 'wait') { const me = people()[0]; me != null && !st.players[me].ready ? label('Touch to start', 'Drag your mallet with a finger') : label('Get ready', 'Waiting for the others'); }
      else if (f.phase === 'count') label(String(Math.max(1, Math.ceil(f.freeze / HZ))));
      else if (f.phase === 'goal' && f.freeze > AirHockeyGame.SERVE) label('GOAL!');
      else if (f.phase === 'play' && f.keep > AirHockeyGame.KEEP - 3 * HZ) {   // the 7-second rule, last three seconds
        ctx.globalAlpha = .55; ctx.save(); const [cx, cy] = [W / 2, H / 2], [a, b, c, d, e, g] = matrix(s);
        ctx.setTransform(1, 0, 0, 1, a * cx + c * cy + e, b * cx + d * cy + g); ctx.font = `800 ${90 * s}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#b3261e';
        ctx.fillText(String(Math.max(1, Math.ceil((AirHockeyGame.KEEP - f.keep) / HZ))), 0, 5 * s); ctx.restore(); ctx.globalAlpha = 1;
      }
    }

    /* ---- input ---- */
    const give = (pi, e) => {
      let [x, y] = toTable(e);
      if (e.pointerType === 'touch') y += src.st.players[pi].side === 0 ? -34 : 34;   // a little ahead of the finger, so it isn't hidden
      src.aim(pi, x, y);
    };
    const whose = e => { const p = people(); return p.length < 2 ? p[0] : p.find(i => src.st.players[i].side === (toTable(e)[1] > H / 2 ? 0 : 1)); };
    cv.addEventListener('pointerdown', e => {
      if (!src) return; const pi = whose(e); if (pi == null) return;
      if (people().length > 1 && [...held.values()].includes(pi)) return;
      if (people().length < 2) held.clear();
      try { cv.setPointerCapture(e.pointerId); } catch {}
      held.set(e.pointerId, pi); give(pi, e); e.preventDefault(); cv.focus({ preventScroll: true });
    });
    cv.addEventListener('pointermove', e => {
      if (!src) return;
      if (held.has(e.pointerId)) give(held.get(e.pointerId), e);
      else if (e.pointerType === 'mouse' && people().length === 1 && src.st.phase !== 'wait') give(people()[0], e);   // a mouse needn't be pressed
    });
    for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, e => held.delete(e.pointerId));
    const MAP = { ArrowUp: [1, 0, -1], ArrowDown: [1, 0, 1], ArrowLeft: [1, -1, 0], ArrowRight: [1, 1, 0], KeyW: [0, 0, -1], KeyS: [0, 0, 1], KeyA: [0, -1, 0], KeyD: [0, 1, 0] };
    const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || !!document.querySelector('dialog[open]');
    const down = e => { if (!MAP[e.code] || e.ctrlKey || e.metaKey || e.altKey || typing() || !people().length || !src || src.st.over) return; keys.add(e.code); e.preventDefault(); };
    const upKey = e => keys.delete(e.code), blur = () => { keys.clear(); held.clear(); };
    addEventListener('keydown', down); addEventListener('keyup', upKey); addEventListener('blur', blur);
    function steer(dt) {
      if (!keys.size) return;
      const p = people();
      for (const pi of p) {
        let dx = 0, dy = 0;
        for (const c of keys) { const a = MAP[c]; if (p.length < 2 || a[0] === src.st.players[pi].side) { dx += a[1]; dy += a[2]; } }   // sharing: WASD is Red, arrows are Blue
        if (!dx && !dy) continue;
        const l = Math.hypot(dx, dy), v = 1000 * dt / 1000; let [x, y] = wide ? [dy, -dx] : [dx, dy]; if (flip) { x = -x; y = -y; }
        const [tx, ty] = src.target(pi); src.aim(pi, tx + x / l * v, ty + y / l * v);
      }
    }

    function hear() {
      let v = 0, wall = 0;
      for (const e of src.heard.splice(0)) { if (e.t === 'hit') v = Math.max(v, e.v); else if (e.t === 'wall') wall = Math.max(wall, e.v); }
      if (v) Sfx.tock(.3 + v * .7); else if (wall > .06) Sfx.tock(wall * .45);
    }
    function renderHud() {
      const h = hudHTML(src.st, src.me);
      if (h !== hudKey) { hud.innerHTML = h; hudKey = h; }
      const s = `${src.st.score}`;
      if (s !== said) { if (said && !src.st.over) { UI.announce(`${src.st.msg} ${src.st.score[0]} to ${src.st.score[1]}`); glow = 1; } said = s; }
    }
    function loop() {
      if (dead) return;
      raf = requestAnimationFrame(loop);
      if (!src || !src.st) return;
      const t = AH.now(), dt = Math.min(60, t - prev); prev = t;
      steer(dt); glow = Math.max(0, glow - dt / 350);
      const f = src.frame(); hear();
      if (k) draw(f);
    }
    raf = requestAnimationFrame(loop);
    return {
      use(source) { if (src !== source) { src = source; said = ''; } },
      render() { if (!src || !src.st) return; flip = src.st.players[src.me]?.side === 1; renderHud(); resize(); },
      get src() { return src; },
      destroy() { dead = true; cancelAnimationFrame(raf); ro.disconnect(); removeEventListener('resize', resize); removeEventListener('keydown', down); removeEventListener('keyup', upKey); removeEventListener('blur', blur); },
    };
  }
  const beside = () => matchMedia('(orientation: landscape) and (max-height: 560px)').matches;   // buttons sit next to the table (see newgames.css)
  return { mount, hudHTML, beside };
})();

/* ======================================================================================= */
/*  Single-phone screen                                                                    */
/* ======================================================================================= */
const AirHockey = (() => {
  const KEY = 'cardroom.airhockey';
  let el = null, game = null, view = null;
  const load = k => { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } };
  let setup = { mode: 1, level: 1, to: 7, ...load('setup') };
  function save() { try { if (game) localStorage.setItem(KEY + '.game', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }
  const shared = () => game.st.players[1].kind === 'human';
  const io = {
    update() { save(); view?.render(); if (el?.querySelector('.ah-foot')) foot(); },
    hold: () => document.visibilityState === 'hidden' || !!document.querySelector('dialog[open]'),   // rules, settings or "leave?" on screen
    fx(name, pi) {
      const s = game.st, mine = shared() || s.players[pi].side === 0;
      if (name === 'winner') { if (mine) UI.burst(shared() ? `${s.players[pi].name} wins!` : 'You win!', 'big'); else Sfx.lose(); }
      else if (name === 'goal') { if (mine) Sfx.win(); else Sfx.lose(); navigator.vibrate?.(60); }
    },
  };
  function renderSetup() {
    const sel = (k, vals, f) => `<select data-o="${k}">${vals.map(v => `<option value="${v}" ${setup[k] == v ? 'selected' : ''}>${f(v)}</option>`).join('')}</select>`;
    const old = load('game');
    el.innerHTML = `<div class="ludo-setup">
      <div class="ludo-hero ah-hero" aria-hidden="true"><i class="ah-m s0"></i><i class="ah-puck"></i><i class="ah-m s1"></i></div>
      <h2 class="wordmark small">Air Hockey</h2>
      <p class="tagline">Fast hands win</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone — create a room and pick Air Hockey</small></div><span class="go">›</span></a>
      <div class="or"><span>or play on this device</span></div>
      <div class="opts">
        <label>Game ${sel('mode', [1, 2, 4], v => ({ 1: 'You vs computer', 2: 'Two players, one screen', 4: '2 v 2 with computers' }[v]))}</label>
        ${+setup.mode === 2 ? '' : `<label>Computer skill ${sel('level', [0, 1, 2], v => ['Easy', 'Medium', 'Hard'][v])}</label>`}
        <label>Goals to win ${sel('to', [3, 5, 7, 10], v => v)}</label>
      </div>
      <p class="hint small">${+setup.mode === 2 ? 'Put the device between you. Each of you drags the mallet at your own end. On a keyboard, Red uses W A S D and Blue uses the arrow keys.' : 'Drag your red mallet to hit the puck. A mouse or the arrow keys work too.'} You can’t cross the middle line, and you have 7 seconds to send the puck back.</p>
      ${old && !old.over ? '<button class="b b-ghost wide" data-k="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-k="start">Start game</button>
    </div>`;
  }
  function foot() {
    const h = game.st.over ? '<button class="b b-raise" data-k="again">Play again</button><button class="b b-ghost" data-k="menu">Change setup</button>'
      : `<button class="b b-ghost" data-k="pause">${game.st.paused ? 'Resume' : 'Pause'}</button><button class="b b-ghost" data-k="menu">Setup / quit</button>`, f = el.querySelector('.ah-foot');
    if (f._h !== h) { f.innerHTML = h; f._h = h; }
  }
  function start(st) {
    game?.stop(); view?.destroy();
    const cpu = n => ({ name: n + ' 🤖', kind: 'cpu' }), you = { name: 'You', kind: 'human' };
    const players = +setup.mode === 2 ? [{ name: 'Red', kind: 'human' }, { name: 'Blue', kind: 'human' }] : +setup.mode === 4 ? [you, cpu('Raju'), cpu('Meena'), cpu('Arjun')] : [you, cpu('Raju')];
    if (st) st.paused = false;
    game = st ? AirHockeyGame.restore(st, io) : new AirHockeyGame({ players, level: +setup.level, to: +setup.to }, io);
    el.innerHTML = '<div class="ah-root"></div><div class="ah-foot"></div>';
    foot();
    view = AirHockeyView.mount(el.querySelector('.ah-root'), { people: () => (game ? (shared() ? [0, 1] : [0]) : []), below: () => (AirHockeyView.beside() ? 10 : (el?.querySelector('.ah-foot')?.offsetHeight || 0) + 26) });
    view.use(new AirHockeyLocal(game, shared() ? -1 : 0));
    game.run();
  }
  function quit() { game.stop(); save(); view?.destroy(); view = null; game = null; renderSetup(); }
  function onClick(e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    const k = b.dataset.k;
    if (!game) { if (k === 'start') start(); else if (k === 'resume') start(load('game')); return; }
    if (k === 'again') return start();
    if (k === 'pause') return game.setPaused(!game.st.paused);
    if (k === 'menu') { if (game.st.over) quit(); else UI.ask('Leave this game? It is saved — you can resume it later.', 'Leave').then(ok => ok && game && quit()); }
  }
  function onChange(e) { const o = e.target.dataset.o; if (o) { setup[o] = +e.target.value; save(); if (o === 'mode') { renderSetup(); el.querySelector('[data-o="mode"]').focus(); } } }
  function mount(container) { el = container; el.onclick = onClick; el.onchange = onChange; game = null; renderSetup(); }
  function unmount() { game?.stop(); if (game && !game.st.over) save(); view?.destroy(); view = null; game = null; if (el) el.onclick = el.onchange = null; el = null; }
  return { mount, unmount, get game() { return game; } };
})();
