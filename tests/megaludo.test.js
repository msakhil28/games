// Mega Ludo: board geometry for 4–8 arms, rules, and full computer-only games.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');

function load({ instant = false } = {}) {
  const ctx = vm.createContext({
    Math, console, setTimeout: instant ? (f => setImmediate(f)) : setTimeout, clearTimeout, JSON, Object, Array, Number, Symbol, Promise, Set, Map,
    UI: { esc: s => String(s) },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gamelog.js'), 'utf8') + ';' + fs.readFileSync(path.join(__dirname, '..', 'megaludo.js'), 'utf8') + ';this.MEGA = MEGA; this.MegaLudoGame = MegaLudoGame;', ctx);
  return ctx;
}
const quietIo = () => ({ update() {}, fx() {}, decide: async () => null });
const cpuSeats = n => Array.from({ length: n }, (_, i) => ({ kind: 'cpu', name: 'P' + i }));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

test('layout: up to four players use the classic four arms, five or more get one arm each', () => {
  const { MEGA } = load();
  assert.deepEqual(JSON.parse(JSON.stringify(MEGA.layout(2))), { arms: 4, seats: [0, 2] });
  assert.deepEqual(JSON.parse(JSON.stringify(MEGA.layout(3))), { arms: 4, seats: [0, 1, 2] });
  assert.equal(MEGA.layout(4).arms, 4);
  for (const n of [5, 6, 7, 8]) { const L = MEGA.layout(n); assert.equal(L.arms, n); assert.equal(L.seats.length, n); }
  assert.equal(MEGA.MAX, 8);
  assert.ok(MEGA.COLORS.length >= 8);
  assert.equal(new Set(MEGA.COLORS.map(c => c.id)).size, MEGA.COLORS.length);
});

for (const arms of [4, 5, 6, 7, 8]) {
  test(`board with ${arms} arms is a connected loop with no overlapping squares`, () => {
    const { MEGA } = load(), G = MEGA.board(arms);
    assert.equal(G.M, arms * (2 * G.S + 3));
    assert.equal(G.ring.length, G.M);
    for (let i = 0; i < G.M; i++) {
      const d = dist(G.ring[i], G.ring[(i + 1) % G.M]);
      assert.ok(d > 0.95 && d < 1.45, `step ${i} is ${d.toFixed(2)} long`);
    }
    const all = [...G.ring]; G.home.forEach(h => all.push(...h)); G.end.forEach(e => all.push(e));
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.ok(dist(all[i], all[j]) > 0.95, `squares ${i} and ${j} overlap`);
    // every square, yard and home square fits on the board
    for (const p of [...all, ...G.yard]) assert.ok(Math.hypot(p[0], p[1]) < G.R, 'inside the board');
    // the board is rotationally symmetric: every arm looks the same
    for (let k = 1; k < arms; k++) for (let i = 0; i < G.B; i++) {
      const a = G.ring[i], b = G.ring[k * G.B + i], ra = Math.hypot(...a), rb = Math.hypot(...b);
      assert.ok(Math.abs(ra - rb) < 0.01, 'same radius on every arm');
    }
    assert.equal(G.starts.length, arms);
    for (const s of G.starts) assert.ok(G.safe.has(s));
    assert.equal(G.stars.size, arms);
    // a colour turns into its home column at the middle of its own tip, two squares before its start
    for (let k = 0; k < arms; k++) {
      const entry = (G.starts[k] + G.M - 2) % G.M;
      assert.ok(dist(G.ring[entry], G.home[k][0]) < 1.01, 'home column starts next to the entry square');
      assert.equal(G.ringArm[entry], k);
    }
  });
}

test('rules: a token needs a 6 to leave the yard, and exact roll to finish', () => {
  const { MegaLudoGame } = load();
  const g = new MegaLudoGame({ seats: cpuSeats(6), killRule: false }, quietIo());
  assert.equal(g.st.arms, 6);
  assert.equal(g.path(0, 0, 5), null);
  assert.deepEqual(JSON.parse(JSON.stringify(g.path(0, 0, 6))), [{ t: 0, h: -1 }]);
  const tk = g.st.players[0].tokens[0];
  tk.t = g.G.M - 2; tk.h = -1;                       // the entry square
  assert.deepEqual(JSON.parse(JSON.stringify(g.path(0, 0, 3))), [{ t: 0 + g.G.M - 2, h: 0 }, { t: g.G.M - 2, h: 1 }, { t: g.G.M - 2, h: 2 }]);
  tk.h = 3;
  assert.equal(g.path(0, 0, 3), null, 'overshooting home is not allowed');
  assert.equal(g.path(0, 0, 2).length, 2);
  // the capture rule keeps the token on the loop until its owner has captured something
  const k = new MegaLudoGame({ seats: cpuSeats(5), killRule: true }, quietIo());
  k.st.players[0].tokens[0] = { t: k.G.M - 2, h: -1 };
  assert.equal(k.path(0, 0, 1)[0].h, -1);
  k.st.players[0].kills = 1;
  assert.equal(k.path(0, 0, 1)[0].h, 0);
});

test('rules: landing on another colour captures, except on safe squares', async () => {
  const { MegaLudoGame } = load({ instant: true });
  const g = new MegaLudoGame({ seats: cpuSeats(6), killRule: false }, quietIo());
  const G = g.G, cell = G.starts[0] + 10;             // a plain square 10 on from red's start
  assert.ok(!G.safe.has(cell % G.M));
  const victim = g.st.players[3].tokens[0];
  // find the t value of player 3 that lands on `cell`
  victim.t = ((cell % G.M) - G.starts[3] + G.M) % G.M; victim.h = -1;
  g.st.players[0].tokens[0] = { t: 9, h: -1 };
  const res = await g.move(0, { ti: 0, path: [{ t: 10, h: -1 }] });
  assert.ok(res.captured);
  assert.deepEqual(JSON.parse(JSON.stringify(victim)), { t: -1, h: -1 });
  // a safe square (the opponent's start square) is never a capture
  const safeCell = G.starts[2];
  const v2 = g.st.players[2].tokens[1]; v2.t = 0; v2.h = -1;
  g.st.players[0].tokens[1] = { t: ((safeCell - G.starts[0] + G.M) % G.M) - 1, h: -1 };
  const r2 = await g.move(0, { ti: 1, path: [{ t: (safeCell - G.starts[0] + G.M) % G.M, h: -1 }] });
  assert.equal(r2.captured, '');
  assert.equal(v2.t, 0);
});

for (const [n, tokens] of [[2, 4], [3, 4], [4, 4], [5, 3], [6, 2], [8, 2]]) {
  test(`${n} computer players finish a whole game (${tokens} tokens each)`, async () => {
    const ctx = load({ instant: true }), { MEGA, MegaLudoGame } = ctx;
    const L = MEGA.layout(n);
    const seats = Array.from({ length: L.arms }, (_, i) => L.seats.includes(i) ? { kind: 'cpu', name: 'P' + i } : { kind: 'none', name: 'Empty' });
    const g = new MegaLudoGame({ seats, killRule: n % 2 === 0, tokens }, quietIo());
    let timer; const guard = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('game did not finish')), 60000); });
    try { await Promise.race([g.run(), guard]); } finally { clearTimeout(timer); }
    assert.ok(g.st.over);
    const ranked = g.st.players.filter(p => p.kind !== 'none').map(p => p.rank).sort((a, b) => a - b);
    assert.deepEqual(ranked, Array.from({ length: n }, (_, i) => i + 1));
    assert.equal(g.st.players.filter(p => p.rank === 1)[0].tokens.every(t => t.h === 5), true);
  });
}

test('a saved game restores with the right board', () => {
  const { MegaLudoGame } = load();
  const g = new MegaLudoGame({ seats: cpuSeats(7), tokens: 3 }, quietIo());
  const copy = JSON.parse(JSON.stringify(g.st));
  const r = MegaLudoGame.restore(copy, quietIo());
  assert.equal(r.G.arms, 7);
  assert.equal(r.st.players[0].tokens.length, 3);
});

test('online room engine: seats everyone, accepts rolls and picks only from the player whose turn it is', async () => {
  const ctx = load({ instant: true });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'scoreboard.js'), 'utf8') + ';' + fs.readFileSync(path.join(__dirname, '..', 'mp-games.js'), 'utf8') + ';this.MegaLudoRoomEngine = MegaLudoRoomEngine;', ctx);
  const members = Array.from({ length: 7 }, (_, i) => ({ id: 'u' + i, name: 'N' + i, bot: i > 0, online: true }));
  const events = [];
  const room = { members, settings: { timer: 0, megaKill: false, megaTokens: 3 }, member: id => members.find(m => m.id === id), update() {}, event: e => events.push(e) };
  const eng = new ctx.MegaLudoRoomEngine(room);
  assert.equal(eng.game.st.arms, 7);
  assert.equal(eng.game.st.tokens, 3);
  assert.equal(eng.seatOf('u0'), 0);
  eng.start();
  await new Promise(r => setTimeout(r, 20));
  assert.ok(eng.pending && eng.pending.pi === 0 && eng.pending.phase === 'roll', 'waiting for the human to roll');
  eng.act('u3', { type: 'roll' });              // not their turn: ignored
  assert.ok(eng.pending);
  const v = eng.view('u0'); assert.equal(v.kind, 'megaludo'); assert.equal(v.me, 0); assert.equal(v.you, true);
  eng.act('u0', { type: 'roll' });
  await new Promise(r => setTimeout(r, 20));
  assert.ok(events.some(e => e.name === 'dice'));
  eng.stop();
});
