// Foosball: physics, scoring, the computer players, the online engine and a guest's prediction.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const noop = () => {}, stub = { esc: s => String(s) };
function load(files, extra = {}) {
  const ctx = vm.createContext({ console, Math, Date, JSON, performance, setInterval, clearInterval, setTimeout, clearTimeout, queueMicrotask, UI: stub, Sfx: {}, localStorage: { getItem: () => null, setItem: noop, removeItem: noop }, addEventListener: noop, document: { addEventListener: noop }, ...extra });
  vm.runInContext(files.map(read).join('\n;') + ';Object.assign(this, { FOOS, FoosballGame, FoosNet }, typeof RoomHost === "undefined" ? {} : { RoomHost });', ctx);
  return ctx;
}
const { FOOS, FoosballGame, FoosNet } = load(['gamelog.js', 'foosball.js']);
const run = (sim, n, each) => { for (let i = 0; i < n; i++) { const g = FOOS.step(sim); if (g >= 0) return g; each?.(sim, i); } return -1; };
const table = (x, y, vx = 0, vy = 0) => { const s = FOOS.fresh(); s.ball = { x, y, vx, vy }; return s; };
const people = (n, kind = 'human') => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, kind }));
const match = (o = {}, io = {}) => new FoosballGame({ players: people(2), to: 5, ...o }, { update: noop, ...io });
const into = (g, phase) => { for (let i = 0; i < 4000 && g.st.phase !== phase; i++) g.step(); assert.equal(g.st.phase, phase); };

test('the table has 1-2-5-3 rods for both sides and mirrors exactly', () => {
  for (const side of [0, 1]) assert.deepEqual([...FOOS.OWN[side]].map(i => FOOS.RODS[i].n), [1, 2, 5, 3]);
  FOOS.OWN[0].forEach((i, k) => { const j = FOOS.OWN[1][k]; assert.equal(FOOS.RODS[i].y + FOOS.RODS[j].y, FOOS.H); assert.equal(FOOS.RODS[i].side, 0); assert.equal(FOOS.RODS[j].side, 1); });
});

test('every row outside the goalkeeper rows can reach the ball from wall to wall', () => {
  for (const q of FOOS.RODS.filter(r => r.n > 1)) for (let x = FOOS.R; x <= FOOS.W - FOOS.R; x += 5)
    assert.ok(q.men.some(m => Math.abs(FOOS.clamp(x - m, -q.max, q.max) + m - x) < FOOS.HW + FOOS.R), `row ${q.y} x ${x}`);
});

test('a kick sends the ball forward, off-centre hits angle it, and the ball never leaves the table', () => {
  for (const [i, dir] of [[0, -1], [7, 1], [3, -1], [2, 1]]) {
    const q = FOOS.RODS[i], m = q.men[0], s = table(m, q.y + dir * 25); FOOS.kick(s, i); run(s, 12);
    assert.ok(s.ball.vy * dir > 1000, `rod ${i} ${s.ball.vy}`); assert.ok(Math.abs(s.ball.vx) < 60);
    const a = table(m + 20, q.y + dir * 25); FOOS.kick(a, i); run(a, 12); assert.ok(a.ball.vx > 200);
  }
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let n = 0; n < 60; n++) {
    const s = table(40 + rnd() * 600, 200 + rnd() * 800, (rnd() - .5) * 3000, (rnd() - .5) * 3000);
    run(s, 1500, (q, i) => { if (i % 40 === 0) { FOOS.setTarget(q, n % 8, (rnd() - .5) * 400); FOOS.kick(q, (n + i) % 8); }
      const b = q.ball; assert.ok(Number.isFinite(b.x + b.y + b.vx + b.vy)); assert.ok(b.x >= FOOS.R - 1e-6 && b.x <= FOOS.W - FOOS.R + 1e-6, 'x ' + b.x); assert.ok(b.y > -FOOS.R - 20 && b.y < FOOS.H + FOOS.R + 20);
      if (b.y < FOOS.R - 1 || b.y > FOOS.H - FOOS.R + 1) assert.ok(Math.abs(b.x - FOOS.W / 2) < FOOS.GOAL / 2 + 1, 'only the goal mouth is open'); });
  }
});

test('a standing player blocks the other side, but lifts for a shot from its own side', () => {
  const q = FOOS.RODS[1], s = table(q.men[0], q.y - 60, 0, 900); run(s, 30); assert.ok(s.ball.y < q.y && s.ball.vy < 0, 'blocked');
  const own = table(FOOS.RODS[3].men[0], FOOS.RODS[3].y + 60, 0, -900); run(own, 14); assert.ok(own.ball.y < FOOS.RODS[3].y, 'went under its own row');
});

test('goals count at both ends, and a ball in the corner rolls back out', () => {
  const up = table(FOOS.W / 2 + 80, 60, 0, -900), down = table(FOOS.W / 2 + 80, FOOS.H - 60, 0, 900);
  assert.equal(run(up, 60), 0); assert.equal(run(down, 60), 1);
  assert.equal(run(table(60, 60, 0, -900), 60), -1, 'beside the goal is a wall');
  const c = table(FOOS.R, FOOS.R); run(c, 200); assert.ok(c.ball.y > 130 || c.ball.x > 120, `still in the corner ${c.ball.x},${c.ball.y}`);
});

test('a match counts down, scores, serves to the side that conceded and ends at the target', () => {
  const g = match({ to: 2 }); assert.equal(g.st.phase, 'count'); into(g, 'play');
  const shoot = () => { g.st.sim.ball = { x: FOOS.W / 2 + 100, y: 20, vx: 0, vy: -1200 }; g.st.sim.rods[7].s = g.st.sim.rods[7].t = -170; for (let i = 0; i < 30 && g.st.phase === 'play'; i++) g.step(); };
  shoot(); assert.deepEqual([...g.st.score], [1, 0]); assert.equal(g.st.phase, 'goal');
  into(g, 'play'); assert.ok(g.st.sim.ball.vy < 0, 'rolls to side 1');
  shoot(); assert.equal(g.st.over, true); assert.equal(g.st.winner, 0); assert.match(g.st.msg, /P0 wins 2–0/); assert.ok(g.st.log.length >= 3);
  const before = JSON.stringify(g.st.sim); g.step(); assert.equal(JSON.stringify(g.st.sim), before, 'nothing moves afterwards');
});

test('a ball nobody plays is dropped in again after ten seconds', () => {
  const g = match(); into(g, 'play'); let stuck = 0;
  g.st.sim.ball = { x: FOOS.W / 2, y: FOOS.H / 2 + 40, vx: 0, vy: 0 };
  for (let i = 0; i < 1300; i++) { g.step(); if (/stuck/.test(g.st.msg)) stuck = 1; }
  assert.ok(stuck);
});

test('in 2 v 2 partners hold two rods each and cannot move or kick the others', () => {
  const g = match({ players: people(4) }); into(g, 'play');
  assert.deepEqual(g.st.players.map(p => [p.side, p.role].join()), ['0,back', '1,back', '0,front', '1,front']);
  assert.deepEqual([0, 1, 2, 3].flatMap(i => [...FOOS.rodsOf(g.st.players[i])]).sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
  g.input(0, { u: 1, k: 3 }); const r = g.st.sim.rods;
  assert.deepEqual(r.map(q => q.t), [170, 190, 0, 0, 0, 0, 0, 0]); assert.equal(r[3].k, 0);
  g.input(1, { u: 1, k: 7 }); assert.equal(r[7].t, -170, 'side 1 sees the table from the other end'); assert.equal(r[7].k, 1);
  g.input(2, { u: NaN, k: 3 }); g.input(9, { u: 0, k: 0 }); g.input(2, null); assert.equal(r[3].t, 0);
});

test('computer players finish matches, and a better one wins', () => {
  let strong = 0, goals = 0;
  for (let n = 0; n < 4; n++) {
    const g = match({ players: people(2, 'cpu'), to: 5 }), think = g.think.bind(g); g.think = pi => { g.st.level = pi === 0 ? 0 : 2; think(pi); };
    for (let i = 0; i < 120 * 600 && !g.st.over; i++) g.step();
    assert.ok(g.st.over, 'finished within ten minutes'); strong += g.st.score[1]; goals += g.st.score[0] + g.st.score[1];
  }
  assert.ok(strong > goals * 0.75, `${strong} of ${goals}`);
});

test('real time drives fixed steps; a hold freezes play and then counts down again', () => {
  let hold = false; const g = match({}, { hold: () => hold }); g.advance(0); for (let t = 10; t <= 1000; t += 10) g.advance(t);
  assert.ok(Math.abs(g.tick - 120) <= 1, 'ticks ' + g.tick);
  into(g, 'play'); g.at = null; hold = true; const n = g.tick; g.advance(5000); g.advance(9000); assert.equal(g.tick, n);
  hold = false; g.advance(9010); assert.equal(g.st.phase, 'count');
});

/* ---------- a guest over a slow link ---------- */
test('a guest sees its own moves at once and ends up exactly where the host is', () => {
  const toHost = [], toGuest = [], LAG = 60; let now = 0;
  const g = match({ waitForTouch: true }, { snap: m => toGuest.push([now + LAG, JSON.parse(JSON.stringify(m))]) });
  const net = new FoosNet(JSON.parse(JSON.stringify(g.st)), 1, m => toHost.push([now + LAG, m]));
  g.input(0, { u: 0, k: -1 });
  let worst = 0, checked = 0, kicked = false; g.advance(0);
  for (now = 5; now < 9000; now += 5) {
    while (toHost.length && toHost[0][0] <= now) g.input(1, toHost.shift()[1]);
    g.advance(now);
    while (toGuest.length && toGuest[0][0] <= now) net.snap(toGuest.shift()[1], now);
    if (now % 25 === 0 && now < 8000) net.input(Math.sin(now / 300), -1, now);
    const f = net.frame(now);
    if (now === 6000) { net.input(net.u, 7, now); kicked = net.sim.rods[7].k > 0; }
    if (g.st.phase === 'play' && now > 5000 && now < 7900) {   // own rods follow the finger with no round trip
      const want = -Math.sin(Math.floor(now / 25) * 25 / 300) * 170; worst = Math.max(worst, Math.abs(f.rods[7].s - want)); checked++;
    }
  }
  assert.ok(checked > 200 && kicked, 'the kick shows on the same frame');
  assert.ok(worst < 45, `own goalkeeper within a few pixels of the finger (${worst.toFixed(1)})`);
  g.st.sim.rods.forEach((r, i) => assert.ok(Math.abs(r.s - net.sim.rods[i].s) < 1, 'rod ' + i));
  assert.equal(net.ph, g.st.phase);
});

test('prediction shows the ball where the host will have it when our next move arrives', () => {
  const toHost = [], toGuest = [], LAG = 50, hostAt = new Map(); let now = 0;
  const g = match({}, { snap: m => toGuest.push([now + LAG, JSON.parse(JSON.stringify(m))]) }), net = new FoosNet(JSON.parse(JSON.stringify(g.st)), 0, m => toHost.push([now + LAG, m]));
  g.think = noop; g.advance(0); const seen = [];
  for (now = 5; now < 6500; now += 5) {
    while (toHost.length && toHost[0][0] <= now) g.input(0, toHost.shift()[1]);
    g.advance(now); if (g.st.phase === 'play') hostAt.set(now, { ...g.st.sim.ball });
    while (toGuest.length && toGuest[0][0] <= now) net.snap(toGuest.shift()[1], now);
    if (now === 100) net.input(0, -1, now);
    net.frame(now); if (now > 4000) seen.push([now, { ...net.sim.ball }]);
  }
  let bad = 0, n = 0; for (const [t, b] of seen) { const h = hostAt.get(t + LAG); if (!h) continue; n++; if (Math.hypot(h.x - b.x, h.y - b.y) > 12) bad++; }
  assert.ok(n > 200 && bad < n * 0.05, `${bad} of ${n}`);
});

test('a guest that hears nothing holds still, and old or foreign snapshots are ignored', () => {
  const g = match(); into(g, 'play'); const net = new FoosNet(JSON.parse(JSON.stringify(g.st)), 1, noop), s = JSON.parse(JSON.stringify(g.snap()));
  net.snap(s, 1000); for (let t = 1000; t < 4000; t += 16) net.frame(t); const y = net.sim.ball.y; net.frame(4020); assert.equal(net.sim.ball.y, y);
  net.snap({ ...s, b: [1, 1, 0, 0] }, 4030); assert.equal(net.sim.ball.y, y, 'same number'); net.snap({ ...s, n: s.n + 9, g: 'other', b: [1, 1, 0, 0] }, 4040); assert.equal(net.sim.ball.y, y, 'another match');
});

/* ---------- the room ---------- */
const ROOM = ['gamelog.js', 'scoreboard.js', 'foosball.js', 'mp-host.js', 'mp-games.js'];
function room(humans, bots = 0) {
  const W = load(ROOM, { Store: { fmt: n => '$' + n }, Net: {}, Voice: { VoiceRoster: class { drop() {} view() { return []; } } } });
  const views = [], sent = [], host = new W.RoomHost({ id: 'h', name: 'Host' }, v => views.push(v));
  for (let i = 1; i < humans; i++) host.members.push({ id: 'g' + i, name: 'G' + i, chips: 0, online: true, conn: { send: m => sent.push(m), close() {} }, lastSeen: Date.now() });
  host.settings.bots = bots; host.handle('h', { t: 'settings', patch: { game: 'foosball', fbTo: 3, fbLevel: 2, bots } });
  return { W, host, views, sent };
}
const tick = ms => new Promise(r => setTimeout(r, ms));

test('online: waits for every touch, sends small snapshots, and records the result once', async () => {
  const { host, sent, views } = room(2); host.handle('h', { t: 'start' }); assert.equal(host.phase, 'foosball');
  const e = host.engine, st = e.game.st; assert.equal(st.to, 3); assert.equal(st.phase, 'wait');
  await tick(200); assert.equal(st.phase, 'wait');
  host.handle('h', { t: 'act', a: { type: 'm', u: 0, k: -1 } }); await tick(60); assert.equal(st.phase, 'wait', 'still waiting for the guest');
  host.handle('g1', { t: 'act', a: { type: 'm', s: 10, u: 0.5, k: -1 } }); await tick(60); assert.equal(st.phase, 'count');
  sent.length = 0; views.length = 0; await tick(500);
  const snaps = sent.filter(m => m.t === 'fb'); assert.ok(snaps.length >= 10 && snaps.length <= 20, 'about 30 a second: ' + snaps.length);
  assert.ok(sent.filter(m => m.t === 'state').length <= 1 && views.length <= 1, 'no full updates in between');
  assert.ok(JSON.stringify(snaps[0]).length < 420, 'size ' + JSON.stringify(snaps[0]).length); assert.equal(snaps[0].a[1][0], 10);
  host.handle('h', { t: 'pause', on: true }); assert.equal(e.paused, true); const l = st.left; await tick(80); assert.equal(st.left, l);
  host.handle('h', { t: 'pause', on: false }); assert.equal(e.paused, false);
  st.phase = 'play'; st.score = [1, 2]; e.game.goal(1); await tick(20);
  assert.equal(host.result.winners[0].name, 'G1'); assert.equal(host.result.detail, 'won 3–1'); assert.equal(host.wins.log.length, 1); assert.equal(host.wins.log[0].game, 'Foosball');
  assert.equal(host.result.deltas.G1, 3); assert.equal(host.result.deltas.Host, 1); host.stopGame();
});

test('online: the computer minds the rods of someone who drops or leaves', async () => {
  const { host } = room(2); host.handle('h', { t: 'start' }); const g = host.engine.game, m = host.member('g1');
  m.online = false; host.engine.presence('g1'); assert.equal(g.st.players[1].away, true);
  host.handle('h', { t: 'act', a: { type: 'm', u: 0, k: -1 } }); g.step(); assert.equal(g.st.phase, 'count', 'nobody waits for a phone that is gone');
  g.st.sim.ball.x = 150; for (let i = 0; i < 200; i++) g.step(); assert.notEqual(g.st.sim.rods[7].s, 0);
  m.online = true; host.engine.presence('g1'); assert.equal(g.st.players[1].away, false);
  host.removeMember('g1', 'G1 left'); assert.equal(g.st.players[1].kind, 'cpu'); host.stopGame();
});

test('online: 2 v 2 with computers, and a room of three needs a fourth', () => {
  const a = room(2, 2); a.host.handle('h', { t: 'start' }); assert.equal(a.host.engine.game.st.players.length, 4); assert.equal(a.host.engine.result(), null);
  const g = a.host.engine.game; g.st.score = [2, 0]; g.goal(0); assert.equal(a.host.engine.result().winners.length, 2); a.host.stopGame();
  const b = room(3); b.host.handle('h', { t: 'start' }); assert.equal(b.host.phase, 'lobby');
});

test('online: a reloaded host carries on with the same score after a countdown', () => {
  const { W, host } = room(2); host.handle('h', { t: 'start' }); const g = host.engine.game; g.st.phase = 'play'; g.st.score = [2, 1];
  const snap = JSON.parse(JSON.stringify(host.snapshot())), gid = g.st.gid; host.stopGame();
  const back = new W.RoomHost({ id: 'h', name: 'Host' }, noop, snap), st = back.engine.game.st;
  assert.deepEqual([...st.score], [2, 1]); assert.equal(st.phase, 'count'); assert.notEqual(st.gid, gid, 'phones start a fresh copy'); back.stopGame();
});

test('the ball rolls like a ball: slow ones stop, corners let it out gently, and a clean kick is the hardest', () => {
  const slow = table(340, 600, 60, 0); run(slow, 360); assert.equal(Math.hypot(slow.ball.vx, slow.ball.vy), 0);
  for (const [x, y] of [[20, 20], [130, 140], [660, 1180], [600, 1060]]) {
    let top = 0; const c = table(x, y); run(c, 360, s => { top = Math.max(top, Math.hypot(s.ball.vx, s.ball.vy)); if (s.ball.x > 160 && s.ball.x < 520 || s.ball.y > 152 && s.ball.y < 1048) s.out = true; });
    assert.ok(c.out, `corner ${x},${y} is not a trap`); assert.ok(top < 300, 'not thrown out: ' + top);
  }
  const out = (d, v = 0) => { const q = FOOS.RODS[3], s = table(q.men[2], q.y + q.dir * d, 0, -q.dir * v); FOOS.kick(s, 3); let best = 0; run(s, 12, t => { best = Math.max(best, t.ball.vy * q.dir); }); return best; };
  assert.ok(out(22) > out(-40) + 200); assert.ok(out(22) > out(60) + 150); assert.ok(out(42, 600) > out(22) + 30, "met at the same spot, a ball coming at the foot comes off harder");
});

test('sliding into the ball only nudges it, and a ball pinned on the side wall never builds up speed', () => {
  const q = FOOS.RODS[1], fast = s => Math.hypot(s.ball.vx, s.ball.vy);
  let s = table(q.men[0] + 36, q.y), top = 0; FOOS.setTarget(s, 1, q.max); run(s, 60, t => { top = Math.max(top, fast(t)); });
  assert.ok(top > 200 && top < 700, `a slide sends it at ${top}`);
  for (const speed of [100, 300, 600, 1700]) {
    s = table(20, q.y + 2); s.rods[1].s = s.rods[1].t = -150; top = 0; let t = -150;
    for (let i = 0; i < 90; i++) { t = Math.max(-q.max, t - speed / 120); FOOS.setTarget(s, 1, t); run(s, 1, z => { top = Math.max(top, fast(z)); }); }
    assert.ok(top < 700, `pressed at ${speed}: ${top}`);
  }
});
