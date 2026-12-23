// 8-Ball Pool: physics, rules, the computer player and the room engine.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
function load(files = ['gamelog.js', 'pool.js'], extra = {}) {
  const ctx = vm.createContext({ console, Math, Date, JSON, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, localStorage: { getItem: () => null, setItem() {} }, UI: {}, Sfx: {}, ...extra });
  vm.runInContext(files.map(read).join('\n;') + ';Object.assign(this, { POOL, PoolGame }, typeof RoomHost === "undefined" ? {} : { RoomHost });', ctx); return ctx;
}
const { POOL, PoolGame } = load(), { R, W, H } = POOL, noop = () => {}, plain = o => JSON.parse(JSON.stringify(o));
let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const scatter = n => { const b = []; while (b.length < n) { const x = R + rnd() * (W - 2 * R), y = R + rnd() * (H - 2 * R); if (b.every(q => Math.hypot(q[1] - x, q[2] - y) > 2 * R + .1)) b.push([b.length, x, y]); } return b; };
const anyPush = () => POOL.push({ a: rnd() * 7, p: rnd(), side: rnd() * 2 - 1, top: rnd() * 2 - 1 });
const game = (o = {}, io = {}) => { const g = new PoolGame({ players: [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'human' }], ...o }, { update: noop, fx: noop, shot: noop, ...io }); g.st.turn = 0; return g; };
// a table with only these balls on it (n: [x, y]), after the break
const table = (balls, o = {}) => { const g = game(); Object.assign(g.st, { brk: false, hand: 0, ...o }); for (const b of g.st.balls) { const p = balls[b.n]; b.in = !p; if (p) [b.x, b.y] = p; } return g; };
const shoot = (g, a, p, x = {}) => { const { sim } = g.roll(g.st.turn, g.clean({ a, p, ...x })); g.apply(g.st.turn, sim); return sim; };

test('600 wild shots: no energy from nowhere, nothing escapes, overlaps or never stops', () => {
  for (let i = 0; i < 600; i++) {
    const S = POOL.begin(i % 3 ? scatter(16) : POOL.rack(rnd).map(b => [b.n, b.x, b.y]), anyPush()); let e = POOL.energy(S);
    while (!S.done) {
      POOL.step(S); const f = POOL.energy(S); assert.ok(f <= e + 1e-6 * (1 + e) * 1e-3, `shot ${i}: energy rose ${e} → ${f}`); e = f;
      for (const q of S.b) assert.ok(Number.isFinite(q.x + q.y) && (q.in || (q.x > -R - 1 && q.x < W + R + 1 && q.y > -R - 1 && q.y < H + R + 1)));
    }
    assert.ok(S.t < 20 * POOL.HZ, 'comes to rest');
    const on = S.b.filter(q => !q.in); on.forEach((q, k) => { assert.ok(q.x > 0 && q.x < W && q.y > 0 && q.y < H); for (const o of on.slice(k + 1)) assert.ok(Math.hypot(q.x - o.x, q.y - o.y) > 2 * R - .1); });
    assert.equal(S.b.length, on.length + S.pots.length);
  }
});

test('a shot sent as text rolls out exactly the same, so every phone sees one result', () => {
  for (let i = 0; i < 40; i++) {
    const balls = scatter(16), push = anyPush(), other = load().POOL, a = POOL.run(balls, push), b = other.run(...JSON.parse(JSON.stringify([balls, push])));
    assert.deepEqual(plain(a.b.map(q => [q.n, q.x, q.y, q.in])), plain(b.b.map(q => [q.n, q.x, q.y, q.in]))); assert.deepEqual(plain(a.pots), plain(b.pots));
  }
});

test('spin: high follows, low comes back, centre stops; side changes the angle off a cushion', () => {
  const end = top => { const S = POOL.run([[0, 600, 500], [1, 900, 500]], POOL.push({ a: 0, p: .35, top })); return S.b[0].x; };
  assert.ok(end(.9) > 1000 && end(-.9) < 700, `${end(.9)} ${end(-.9)}`); assert.ok(end(.9) > end(0) && end(0) > end(-.9));
  const off = side => { const S = POOL.begin([[0, 700, 500]], POOL.push({ a: -Math.PI / 2, p: .4, side })); while (!S.done && S.b[0].vy <= 0) POOL.step(S); return S.b[0].vx; };
  assert.ok(Math.abs(off(0)) < 1 && off(1) > 100 && off(-1) < -100, 'right side spin goes right');   // aiming up the table, right is +x
});

test('straight pots drop in all six pockets, and a ball sent at the cushion beside one does not', () => {
  for (const h of POOL.HOLES) { const tx = POOL.clamp(h[0], 10, W - 10), ty = POOL.clamp(h[1], 5, H - 5), dx = tx === W / 2 ? 0 : Math.sign(W / 2 - tx) * .7071, dy = Math.sign(H / 2 - ty) * (dx ? .7071 : 1), at = d => [tx + dx * d, ty + dy * d], S = POOL.run([[0, ...at(420)], [3, ...at(220)]], POOL.push({ a: Math.atan2(-dy, -dx), p: .3, top: -.3 })); assert.ok(S.pots.includes(3), `pocket ${h}`); }
  const S = POOL.run([[0, 700, 700]], POOL.push({ a: Math.atan2(-672, -500), p: .16 })); assert.equal(S.pots.length, 0);
});

test('the rack: 15 different balls, the 8 in the middle, one solid and one stripe in the back corners', () => {
  for (let i = 0; i < 50; i++) {
    const b = POOL.rack(); assert.equal(new Set(b.map(q => q.n)).size, 16); const e = b.find(q => q.n === 8); assert.ok(Math.abs(e.y - H / 2) < 1 && Math.abs(e.x - 1500 - 2 * 49.2) < 2);
    const x = Math.max(...b.map(q => q.x)), back = b.filter(q => q.x > x - 2).sort((p, q) => p.y - q.y); assert.notEqual(back[0].n < 8, back[4].n < 8);
  }
});

test('open table: the first ball potted decides the groups, and potting keeps the turn', () => {
  const g = table({ 0: [1700, 700], 3: [1850, 850], 9: [300, 300], 8: [300, 700] }); shoot(g, Math.PI / 4, .35, { top: -.4 });
  assert.ok(g.ball(3).in); assert.deepEqual([...g.st.groups], ['s', 't']); assert.equal(g.st.turn, 0); assert.equal(g.st.hand, 0);
});

test('fouls give ball in hand and the turn', () => {
  const layout = { 0: [600, 500], 3: [1200, 200], 9: [900, 500], 8: [1700, 800] };
  let g = table(layout, { groups: ['s', 't'] }); shoot(g, 0, .3); assert.match(g.st.msg, /solid has to be hit first/); assert.equal(g.st.turn, 1); assert.equal(g.st.hand, 1);
  g = table(layout, { groups: ['s', 't'] }); shoot(g, Math.PI, .05); assert.match(g.st.msg, /no ball was hit/);
  g = table(layout, { groups: ['t', 's'] }); shoot(g, 0, .015); assert.match(g.st.msg, /cushion|no ball/);
  g = table({ 0: [150, 150], 9: [1500, 500], 8: [1700, 800] }); shoot(g, Math.PI * 1.25, .3); assert.match(g.st.msg, /white ball went in/); assert.equal(g.ball(0).in, false, 'the white ball is back for the other side');
  g = table({ 0: [600, 500], 8: [900, 500], 3: [1200, 200], 9: [1500, 800] }); shoot(g, 0, .3); assert.match(g.st.msg, /8 may not be hit first/);
});

test('the 8 wins after your last ball, loses when early or on a foul, and is re-spotted on the break', () => {
  const pot8 = { 0: [1700, 700], 8: [1850, 850] };
  let g = table({ ...pot8, 9: [300, 300] }, { groups: ['s', 't'] }); shoot(g, Math.PI / 4, .35, { top: -.4 }); assert.equal(g.st.over, true); assert.equal(g.st.winner, 0); assert.equal(g.st.left, 1);
  g = table({ ...pot8, 3: [300, 300], 9: [300, 700] }, { groups: ['s', 't'] }); shoot(g, Math.PI / 4, .35, { top: -.4 }); assert.equal(g.st.winner, 1, 'too early');
  g = table({ ...pot8, 9: [300, 300] }, { groups: ['s', 't'] }); shoot(g, Math.PI / 4, .45, { top: 1 }); assert.ok(g.ball(8).in && g.st.over); assert.equal(g.st.winner, 1, 'the white ball followed it in');
  g = table({ ...pot8, 3: [300, 300] }, { brk: true }); shoot(g, Math.PI / 4, .35, { top: -.4 }); assert.equal(g.st.over, false); assert.equal(g.ball(8).in, false); assert.equal(g.st.turn, 0); assert.deepEqual([...g.st.groups], [null, null]);
});

test('shots from elsewhere are made safe', () => {
  const g = game(); assert.equal(g.clean(null), null); assert.equal(g.clean({ a: NaN, p: 1 }), null); assert.equal(g.clean({ a: 0, p: 9, side: 'x', top: -40 }).p, 1); assert.equal(g.clean({ a: 0, p: 1, top: -40 }).top, -1);
  assert.equal(g.clean({ a: 0, p: 1, x: 1900, y: 100 }).x, POOL.HEAD, 'the break is played from behind the line');
  g.st.hand = 1; assert.equal(g.clean({ a: 0, p: 1, x: g.ball(8).x, y: g.ball(8).y }), null, 'not on top of a ball');
  g.st.hand = 0; assert.equal(g.clean({ a: 0, p: 1, x: 1000, y: 100 }).x, POOL.HEAD, 'and not moved without ball in hand');
});

test('computer players finish games at every level, and better ones win more', () => {
  const duel = (a, b, n) => { const w = [0, 0]; for (let i = 0; i < n; i++) { const g = game(); g.st.turn = i % 2; let k = 0; while (!g.st.over) { assert.ok(++k < 400, 'the game ends'); g.st.level = [a, b][g.st.turn]; const s = g.clean(g.aiShot(g.st.turn)); assert.ok(s); g.apply(g.st.turn, g.roll(g.st.turn, s).sim); } w[g.st.winner]++; } return w; };
  for (const l of [0, 1, 2]) duel(l, l, 4);
  const w = duel(0, 2, 14); assert.ok(w[1] > w[0], w.join('–'));
  const four = game({ players: Array.from({ length: 4 }, (_, i) => ({ name: 'P' + i, kind: 'cpu' })), level: 1 }); let seen = new Set(), k = 0; while (!four.st.over && k++ < 400) { seen.add(four.st.turn); four.apply(four.st.turn, four.roll(four.st.turn, four.clean(four.aiShot(four.st.turn))).sim); } assert.ok(four.st.over && seen.size > 1);
});

test('a game closed while balls were rolling plays that same shot out again', async () => {
  const fast = { setTimeout: (f, ms) => setTimeout(f, ms > 0 ? 1 : 0) }, L = load(['gamelog.js', 'pool.js'], fast); let saved, info;
  const g = new L.PoolGame({ players: [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'human' }] }, { update() { if (g?.st.pend && !saved) { saved = JSON.stringify(g.st); Promise.resolve().then(() => g.stop()); } }, fx: noop, shot: i => { info = i; }, decide: async () => ({ a: 0.01, p: .9 }) });
  await g.run(); assert.ok(saved && info); let again; const done = new Promise(res => { const h = L.PoolGame.restore(JSON.parse(saved), { update() { if (h?.st.shots === 1) { h.stop(); res(h); } }, fx: noop, shot: i => { again ||= i; }, decide: () => new Promise(noop) }); h.run(); });
  const h = await done; assert.deepEqual(plain(again), plain(info)); assert.equal(h.st.shots, 1); assert.equal(h.st.pend, null);
});

test('online: the shooter shoots, others cannot, a leaver becomes a computer, and the result is recorded', async () => {
  const ROOM = ['gamelog.js', 'scoreboard.js', 'pool.js', 'mp-host.js', 'mp-games.js', 'mp-pool.js'];
  const L = load(ROOM, { Voice: { VoiceRoster: class { constructor() { this.list = []; } prune() {} leave() {} has() { return false; } view() { return []; } } }, Store: { fmt: String }, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 1)) });
  const sent = [], host = new L.RoomHost({ id: 'h', name: 'Akhil' }, noop); host.members.push({ id: 'g', name: 'Gus', chips: 0, buyIn: 0, online: true, conn: { send: m => sent.push(m), close() {} }, lastSeen: Date.now() });
  host.settings.game = 'pool'; host.startGame(); assert.equal(host.phase, 'pool'); await new Promise(r => setTimeout(r, 30));
  const e = host.engine, g = e.game, ids = ['h', 'g'], now = ids[g.st.turn], other = ids[1 - g.st.turn]; assert.equal(host.viewFor(now).game.you, true); assert.equal(host.viewFor(other).game.you, false);
  host.handle(other, { t: 'act', a: { type: 'shoot', a: 0, p: 1 } }); assert.equal(g.st.pend, null);
  host.handle(now, { t: 'act', a: { type: 'aim', a: 1, p: .2, x: 500, y: 500 } }); assert.ok(sent.some(m => m.t === 'shot' && m.info.aim));
  host.handle(now, { t: 'act', a: { type: 'shoot', a: 0, p: .9, x: 480, y: 500 } }); await new Promise(r => setTimeout(r, 60));
  const shot = sent.find(m => m.t === 'shot' && m.info.push); assert.ok(shot && JSON.stringify(shot).length < 2500, 'a shot is a small message'); assert.ok(g.st.shots >= 1);
  g.st.level = 2; e.left('g'); assert.equal(g.P(1).kind, 'cpu'); e.left('h');
  for (let i = 0; i < 900 && !g.st.over; i++) await new Promise(r => setTimeout(r, 10)); assert.ok(g.st.over);
  const r = e.result(); assert.equal(r.winners.length, 1); assert.equal(r.ranking.length, 2); assert.deepEqual(r.ranking.map(x => x.place).join(), '1,2'); host.stopGame();
});
