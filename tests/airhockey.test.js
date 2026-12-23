// Air Hockey: physics, rules, the computer player, the room engine and a guest phone's prediction.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
function world() {
  const clock = { t: 1000 };
  const ctx = vm.createContext({ console, Math, JSON, setInterval: () => 1, clearInterval() {}, performance: { now: () => clock.t } });
  vm.runInContext(['gamelog.js', 'scoreboard.js', 'airhockey.js', 'mp-games.js'].map(read).join('\n;') + ';Object.assign(this, { AH, AirHockeyGame, AirHockeyNet, AirHockeyRoomEngine });', ctx);
  return { ...ctx, clock };
}
const W = world(), { AH, AirHockeyGame } = W;
const io = (x = {}) => ({ update() {}, fx() {}, ...x });
const human = n => ({ name: n, kind: 'human' }), cpu = n => ({ name: n, kind: 'cpu' });
const live = g => { g.st.phase = 'play'; g.st.freeze = 0; return g; };

test('the puck stays on the table and mallets stay in their own half, however wildly they move', () => {
  for (const n of [2, 4]) {
    const g = live(new AirHockeyGame({ players: Array.from({ length: n }, (_, i) => human('P' + i)), to: 1e9 }, io()));
    for (let t = 0; t < 40000; t++) {
      if (t % 9 === 0) g.st.players.forEach((p, i) => g.aim(i, Math.random() * 800 - 100, Math.random() * 1200 - 100));
      g.tick();
      const { p, m } = g.st;
      assert.ok([p.x, p.y, p.vx, p.vy].every(Number.isFinite));
      assert.ok(p.x >= AH.RP - 1 && p.x <= AH.W - AH.RP + 1, 'x ' + p.x);
      assert.ok(p.y >= -AH.RP - 2 && p.y <= AH.H + AH.RP + 2, 'y ' + p.y);
      if (p.y < 0 || p.y > AH.H) assert.ok(p.x > AH.GL && p.x < AH.GR, 'only leaves the table through a goal');
      for (const q of m) { const l = AH.limits(q.side, q.lane); assert.ok(q.x >= l.x0 && q.x <= l.x1 && q.y >= l.y0 && q.y <= l.y1); }
    }
  }
});

test('a straight shot scores, the conceding side gets the puck, and the target ends the game', () => {
  const fx = [], g = live(new AirHockeyGame({ players: [human('A'), human('B')], to: 2 }, io({ fx: (n, i) => fx.push([n, i]) })));
  g.st.m[1].x = g.st.m[1].tx = 80;
  const shoot = () => { g.st.p = { x: 300, y: 400, vx: 0, vy: -1500 }; for (let i = 0; i < 120 && g.st.phase === 'play'; i++) g.tick(); };
  shoot();
  assert.deepEqual([...g.st.score], [1, 0]); assert.equal(g.st.phase, 'goal');
  while (g.st.phase === 'goal') g.tick();
  assert.ok(g.st.p.y < AH.H / 2, 'served to side 1');
  shoot();
  assert.ok(g.st.over); assert.equal(g.st.winner, 0);
  assert.deepEqual(fx, [['goal', 0], ['winner', 0]]);
});

test('a shot at the wall beside the goal bounces back', () => {
  const g = live(new AirHockeyGame({ players: [human('A'), human('B')] }, io()));
  g.st.p = { x: 100, y: 300, vx: 0, vy: -1500 };
  for (let i = 0; i < 40; i++) g.tick();
  assert.deepEqual([...g.st.score], [0, 0]); assert.ok(g.st.p.vy > 0);
});

test('7 seconds at one end hands the puck over', () => {
  const g = live(new AirHockeyGame({ players: [human('A'), human('B')] }, io()));
  g.st.p = { x: 30, y: 960, vx: 0, vy: 0 };
  for (let i = 0; i < 7 * 120 + 2; i++) g.tick();
  assert.equal(g.st.phase, 'goal'); assert.equal(g.st.serve, 1); assert.ok(g.st.p.y < 500); assert.deepEqual([...g.st.score], [0, 0]);
});

function play(levels, to = 7) {
  const g = new AirHockeyGame({ players: levels.map((_, i) => cpu('C' + i)), to }, io());
  const think = g.think.bind(g); g.think = i => { g.st.level = levels[i]; think(i); };
  for (let t = 0; t < 120 * 60 * 15 && !g.st.over; t++) g.tick();
  return g.st;
}
test('computer games finish, and a harder computer beats an easier one', () => {
  let hard = 0;
  for (let i = 0; i < 9; i++) { const st = play(i % 2 ? [2, 0] : [0, 2]); assert.ok(st.over, 'finishes: ' + st.score); if (st.winner === (i % 2 ? 0 : 1)) hard++; }
  assert.ok(hard >= 7, `hard won ${hard}/9`);
  assert.ok(play([1, 1, 1, 1], 3).over, '2 v 2 finishes');
});

function room(names, settings = {}) {
  const sent = {}, events = [];
  const members = names.map((n, i) => ({ id: n, name: n, bot: n.startsWith('bot'), online: true, conn: i && !n.startsWith('bot') ? { send: m => (sent[n] ||= []).push(JSON.parse(JSON.stringify(m))) } : null }));
  const r = { members, settings, updates: 0, member: id => members.find(m => m.id === id), update() { this.updates++; }, event: e => events.push(e) };
  return { r, sent, events, e: new W.AirHockeyRoomEngine(r) };
}
const ticks = (g, n) => { for (let i = 0; i < n; i++) g.tick(); };

test('online: waits for every person to touch the table; snapshots are frequent, full updates are not', () => {
  const { r, sent, e } = room(['h', 'g']); e.start();
  ticks(e.game, 240); assert.equal(e.game.st.phase, 'wait');
  e.act('h', { type: 'm', x: 300, y: 900 }); ticks(e.game, 5); assert.equal(e.game.st.phase, 'wait');
  e.act('g', { type: 'm', x: 300, y: 100, s: 5 }); ticks(e.game, 2); assert.equal(e.game.st.phase, 'count');
  const u = r.updates, n = sent.g.length; ticks(e.game, 480);
  assert.equal(e.game.st.phase === 'wait', false);
  assert.equal(sent.g.length - n, 120); assert.ok(r.updates - u < 8, 'updates ' + (r.updates - u));
  assert.ok(JSON.stringify(sent.g.at(-1)).length < 400);
});

test('online: bad or foreign input is ignored, pause works, a dropped player is covered, a leaver replaced', () => {
  const { r, e } = room(['h', 'g']); e.start();
  const st = e.game.st, before = JSON.stringify(st.m);
  e.act('g', { type: 'm', x: 'a', y: null }); e.act('nobody', { type: 'm', x: 1, y: 1 }); e.act('g', { type: 'm', x: Infinity, y: 2 });
  assert.equal(JSON.stringify(st.m), before);
  e.act('g', { type: 'm', x: 300, y: 990, s: 1 }); assert.ok(st.m[1].ty <= 500 - AH.RM, 'cannot cross the middle');
  e.paused = true; assert.equal(e.view('g').paused, true); e.paused = false;
  r.member('g').online = false; e.presence('g'); assert.equal(st.players[1].away, true);
  r.member('g').online = true; e.presence('g'); assert.equal(st.players[1].away, false);
  e.left('g'); assert.equal(st.players[1].kind, 'cpu');
  st.over = true; st.winner = 1; st.score = [2, 7];
  const res = e.result(); assert.equal(res.winners[0].id, 'g'); assert.equal(res.detail, '7–2'); assert.equal(res.ranking.length, 2);
});

test('online: a reloaded host carries on with the same score after a countdown', () => {
  const { r, e } = room(['h', 'g']); e.start(); live(e.game); e.game.st.score = [3, 2];
  const e2 = new W.AirHockeyRoomEngine(r); e2.restoreSnapshot(JSON.parse(JSON.stringify(e.snapshot()))); e2.start();
  assert.deepEqual([...e2.game.st.score], [3, 2]); assert.equal(e2.game.st.phase, 'count');
});

test('a guest’s prediction: own mallet and own hits are where the host will put them, despite the delay', () => {
  for (const lag of [40, 120]) {   // one-way, ms
    const w = world(), g = new w.AirHockeyGame({ players: [human('H'), human('G')], to: 99 }, io());
    const down = [], upq = [], q = (list, m) => list.push([w.clock.t + lag, JSON.parse(JSON.stringify(m))]);
    g.io.snap = s => q(down, s);
    const net = new w.AirHockeyNet(a => q(upq, a)); net.set(JSON.parse(JSON.stringify(g.st)), 1);
    live(g); g.st.p = w.AH.serveSpot(1); g.run();
    const mine = [], truth = [], jumps = []; let last = null;
    for (let f = 0; f < 60 * 8; f++) {
      w.clock.t += 1000 / 60;
      while (upq.length && upq[0][0] <= w.clock.t) { const a = upq.shift()[1]; g.aim(1, a.x, a.y, a.s); }
      g.advance(); while (down.length && down[0][0] <= w.clock.t) net.snap(down.shift()[1]);
      net.aim(1, 300 + 200 * Math.sin(f / 14), 250 + 150 * Math.cos(f / 9));
      const v = net.frame();
      mine.push([v.m[1].x, v.m[1].y, v.p.x, v.p.y, v.phase]); truth.push([g.st.m[1].x, g.st.m[1].y, g.st.p.x, g.st.p.y, g.st.phase]);
      if (f > 60 && last && last.phase === 'play' && v.phase === 'play') jumps.push(Math.hypot(v.p.x - last.p.x, v.p.y - last.p.y));
      last = v;
    }
    const shift = Math.round(lag / (1000 / 60)), err = (a, b) => { const d = []; for (let i = 60; i < mine.length - shift; i++) if (mine[i][4] === 'play' && truth[i + shift][4] === 'play') d.push(Math.hypot(mine[i][a] - truth[i + shift][a], mine[i][b] - truth[i + shift][b])); return d.sort((x, y) => x - y); };
    const mallet = err(0, 1), puck = err(2, 3), at = (d, p) => d[Math.floor(d.length * p)];
    assert.ok(mallet.length > 100, 'enough live frames');
    assert.ok(at(mallet, .9) < 25, `lag ${lag}: mallet off by ${at(mallet, .9)}`);
    assert.ok(at(puck, .5) < 25, `lag ${lag}: puck typically off by ${at(puck, .5)}`);
    assert.ok(Math.max(...jumps) < 120, 'no wild jumps: ' + Math.max(...jumps));
  }
});

test('the computer gets the puck out of its corners and off its walls, at every level', () => {
  for (const level of [0, 1, 2]) for (const [x, y] of [[26, 26], [574, 26], [70, 40], [530, 90], [150, 26], [26, 130], [26, 260], [574, 400]]) for (let i = 0; i < 5; i++) {
    const g = live(new AirHockeyGame({ players: [human('You'), cpu('Leo')], level, to: 1e9 }, io())), m = g.st.m[1];
    Object.assign(g.st.p, { x, y, vx: 0, vy: 0 }); m.x = m.tx = 120 + i * 90; m.y = m.ty = 110 + i * 60;
    let t = 0; while (t < 600 && g.st.p.y < AH.H / 2 && g.st.phase === 'play') { g.tick(); t++; }
    assert.ok(t < 600, `level ${level}: still stuck from ${x},${y}`);
  }
});

test('corners are rounded: a puck sent along one wall comes out along the next, and nothing gets past the curve', () => {
  const s = { p: { x: 300, y: AH.H - AH.RP, vx: 700, vy: 0 }, m: [] }; let up = false;
  for (let t = 0; t < 240; t++) {
    AH.step(s, true, []); if (s.p.y < AH.H - 250) up = true;
    const dx = s.p.x - (AH.W - AH.RC), dy = s.p.y - (AH.H - AH.RC); if (dx > 0 && dy > 0) assert.ok(Math.hypot(dx, dy) <= AH.RC - AH.RP + 1e-6);
  }
  assert.ok(up);
  const [x, y] = AH.confine({ side: 0, lane: -1 }, 9999, 9999); assert.ok(Math.hypot(x - (AH.W - AH.RC), y - (AH.H - AH.RC)) <= AH.RC - AH.RM + 1e-6);
});

test('the same swipe sends the puck off at the same speed, however unevenly the finger is reported', () => {
  const out = [];
  for (const every of [1, 2, 4]) for (let gap = 0; gap < 40; gap += 3) {
    const s = { p: { x: 300, y: 700 - gap, vx: 0, vy: 0 }, m: [{ ...AH.mallet(0, -1), x: 300, y: 900, tx: 300, ty: 900 }] };
    for (let i = 0, y = 900; i < 400 && !s.p.vy; i++) { y -= 2.5; if (i % every === 0) s.m[0].ty = y; AH.step(s, true, []); }   // 300 units a second
    out.push(-s.p.vy);
  }
  assert.ok(Math.min(...out) > 450 && Math.max(...out) < 650, `${Math.min(...out)} – ${Math.max(...out)}`);
});

test('a puck pressed against a wall does not build up speed, and nobody serves from on top of it', () => {
  const s = { p: { x: AH.RP, y: 800, vx: 0, vy: 0 }, m: [{ ...AH.mallet(0, -1), x: 146, y: 800, tx: 146, ty: 800 }] };
  for (let i = 0; i < 240; i++) { s.m[0].tx = Math.max(AH.RM, 146 - i); AH.step(s, true, []); assert.ok(Math.hypot(s.p.vx, s.p.vy) < 60, `step ${i}`); }
  const t = { p: AH.serveSpot(0), m: [AH.mallet(0, -1)] }; [t.m[0].tx, t.m[0].ty] = [t.p.x + 5, t.p.y];
  for (let i = 0; i < 120; i++) AH.step(t, false, []);
  const x = t.p.x, y = t.p.y; AH.step(t, true, []);
  assert.ok(Math.hypot(t.p.x - x, t.p.y - y) < 3 && Math.hypot(t.p.vx, t.p.vy) < 60, 'the puck stays put when play starts');
});
