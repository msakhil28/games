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
    assert.equal(G.S, 5);
    assert.equal(G.M, arms * 13, 'every arm is a full classic one: 13 squares');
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

// signed distance of a point to the nearest edge of a convex polygon that runs clockwise on screen: positive = inside
const depth = (poly, p) => Math.min(...poly.map((a, i) => { const b = poly[(i + 1) % poly.length]; return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / dist(a, b); }));
const near = (a, b, msg) => assert.ok(dist(a, b) < 0.01, `${msg}: ${a} / ${b}`);
const box = (G, k, u, v) => [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]].map(([a, b]) => G.pt(k, u + a, v + b));
// how far two convex polygons overlap (separating axes); 0 or less = they only touch
const overlap = (A, B) => Math.min(...[A, B].flatMap(P => P.map((a, i) => { const b = P[(i + 1) % P.length], l = dist(a, b), n = [(b[1] - a[1]) / l, (a[0] - b[0]) / l], pr = Q => Q.map(q => q[0] * n[0] + q[1] * n[1]), x = pr(A), y = pr(B); return Math.min(Math.max(...x) - Math.min(...y), Math.max(...y) - Math.min(...x)); })));

for (const arms of [4, 5, 6, 7, 8]) {
  test(`board with ${arms} arms is built like the reference: polygon centre, flush arms, yards in the wedges, bands closing the rim`, () => {
    const { MEGA } = load(), G = MEGA.board(arms), turn = 2 * Math.PI / arms;
    const squares = [];   // [arm, u, v, ring index or -1] in the arm's own frame
    for (let k = 0; k < arms; k++) {
      // the arm stands on a side of the centre polygon that is exactly three squares long, and shares its corners with its neighbours
      assert.ok(Math.abs(dist(G.pt(k, G.rc, -1.5), G.pt(k, G.rc, 1.5)) - 3) < 0.01);
      near(G.pt(k, G.rc, 1.5), G.pt((k + 1) % arms, G.rc, -1.5), 'neighbouring arms meet at a polygon corner');
      // 6 squares out, the tip, 6 back, each touching the next; the first one touches the polygon
      for (let i = 0; i < 13; i++) {
        const u = G.u0 + (i < 6 ? i : i === 6 ? 5 : 12 - i), v = i < 6 ? -1 : i === 6 ? 0 : 1;
        near(G.ring[k * 13 + i], G.pt(k, u, v), `arm ${k} square ${i}`); squares.push([k, u, v]);
      }
      assert.ok(Math.abs(G.u0 - G.rc - .5) < 1e-9, 'no gap between centre and arm');
      G.home[k].forEach((p, i) => { near(p, G.pt(k, G.u0 + 4 - i, 0), 'home column'); squares.push([k, G.u0 + 4 - i, 0]); });
      // start: second from the tip beside the own yard, touching the first home square; star: third from the tip in the other lane
      near(G.ring[G.starts[k]], G.pt(k, G.u0 + 4, 1), 'start'); assert.ok(Math.abs(dist(G.ring[G.starts[k]], G.home[k][0]) - 1) < 0.01, 'L shape');
      assert.ok(G.stars.has(k * 13 + 3)); near(G.ring[k * 13 + 3], G.pt(k, G.u0 + 3, -1), 'star');
      assert.ok(depth([[0, 0], G.pt(k, G.rc, -1.5), G.pt(k, G.rc, 1.5)], G.end[k]) > .3, 'home is inside the own wedge');
      // the yard fills the wedge on the clockwise side of its own arm, up to the next arm
      const next = (k + 1) % arms, Y = G.yardPoly[k];
      assert.ok(Y.some(p => dist(p, G.pt(k, G.rc, 1.5)) < 0.01), 'the yard touches the polygon corner');
      if (arms > 4) { near(Y[1], G.pt(k, G.rc + 6, 1.5), 'outer corner on the own arm'); near(Y[2], G.pt(next, G.rc + 6, -1.5), 'outer corner on the next arm'); assert.equal(Y.length, 3); }
      const own = Math.min(...[0, 1, 2, 3, 4, 5].map(i => dist(G.yard[k], G.ring[k * 13 + 7 + i])));
      const nxt = Math.min(...[0, 1, 2, 3, 4, 5].map(i => dist(G.yard[k], G.ring[next * 13 + i])));
      assert.ok(Math.abs(own - nxt) < .7, 'the yard sits between its own returning lane and the next arm’s outgoing lane');
    }
    const boxes = squares.map(([k, u, v]) => box(G, k, u, v)), solid = [...boxes, ...G.homePoly];
    for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) assert.ok(overlap(solid[i], solid[j]) < 0.01, `pieces ${i} and ${j} overlap`);
    // everything lies inside the closed outline, and the outline inside the drawing
    for (const p of solid.flat()) assert.ok(depth(G.rim, p) > -0.01, 'inside the rim');
    for (const p of G.rim) assert.ok(Math.max(Math.abs(p[0]), Math.abs(p[1])) < G.R, 'inside the viewBox');
    assert.equal(G.rim.length, arms === 4 ? 4 : 2 * arms);
    // seat 0 at the bottom (bottom left on the classic board), then clockwise
    const ang = p => Math.atan2(p[1], p[0]);
    if (arms === 4) assert.ok(G.yard[0][0] < -3 && G.yard[0][1] > 3); else { assert.ok(Math.abs(G.yard[0][0]) < 0.01); assert.ok(G.yard[0][1] > 0); }
    for (let k = 0; k < arms; k++) {
      const step = (ang(G.yard[(k + 1) % arms]) - ang(G.yard[k]) + 4 * Math.PI) % (2 * Math.PI);
      assert.ok(Math.abs(step - turn) < (arms === 4 ? .3 : 0.01), 'yards go clockwise');
      let walked = 0; for (let i = 0; i < 13; i++) { const a = ang(G.ring[k * 13 + i]), b = ang(G.ring[(k * 13 + i + 1) % G.M]); walked += (b - a + 5 * Math.PI) % (2 * Math.PI) - Math.PI; }
      assert.ok(Math.abs(walked - turn) < 0.01, 'the loop goes clockwise');
      assert.ok(Math.abs(G.label[k].rot) <= 90.01, 'names are never upside down');
      assert.ok(depth(G.band[k], G.label[k].at) > .5, 'names sit on their band');
    }
    // tokens: waiting ones stay on the white panel, finished ones in their wedge; none overlap
    const rad = G.tk / 2, done = rad * .62;
    for (const T of [1, 2, 3, 4]) for (let k = 0; k < arms; k++) {
      const w = [], h = [], wedge = [[0, 0], G.pt(k, G.rc, -1.5), G.pt(k, G.rc, 1.5)];
      for (let ti = 0; ti < T; ti++) { w.push(MEGA.spot(G, k, ti, T)); h.push(MEGA.endSpot(G, k, ti, T)); }
      for (const p of w) { assert.ok(depth(G.panel[k], p) + .3 >= rad, `waiting token on the panel (${T})`); assert.ok(depth(G.yardPoly[k], p) > rad + .3, 'clear of the lanes'); }
      for (const p of h) assert.ok(depth(wedge, p) >= done, `finished token in its wedge (${T})`);
      for (let i = 0; i < T; i++) for (let j = 0; j < i; j++) { assert.ok(dist(w[i], w[j]) > 2 * rad + .04, 'waiting tokens apart'); assert.ok(dist(h[i], h[j]) > 2 * done, 'finished tokens apart'); }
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

for (const [n, tokens] of [[2, 4], [3, 4], [4, 4], [5, 3], [6, 2], [7, 2], [8, 2]]) {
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

/* ---------- games saved on the old board (6 to 8 arms had 11 squares each, and no `S` in the state) ---------- */
const oldSave = (MegaLudoGame, arms, extra = {}) => { const g = new MegaLudoGame({ seats: cpuSeats(arms), ...extra }, quietIo()); const st = JSON.parse(JSON.stringify(g.st)); delete st.S; return st; };
for (const arms of [6, 7, 8]) test(`a ${arms}-arm game saved on the old board moves onto the new one without anybody changing places`, () => {
  const { MegaLudoGame } = load(), N = arms * 11;
  const seen = new Map();
  for (let t = 0; t < 3 * N; t++) {
    const st = oldSave(MegaLudoGame, arms, { killRule: true, tokens: 2 });
    st.players[1].tokens[0] = { t, h: -1 }; st.players[2].tokens[1] = { t: N - 2, h: 3 }; st.players[3].tokens[0] = { t: N - 2, h: 5 };
    const r = MegaLudoGame.restore(st, quietIo()), M = r.G.M, now = r.st.players[1].tokens[0], oldCell = (11 + 7 + t) % N, cell = r.cell(1, now.t);
    assert.equal(M, arms * 13); assert.equal(r.st.S, 5);
    assert.ok(Number.isInteger(now.t) && now.h === -1);
    assert.equal(Math.floor(now.t / M), Math.floor(t / N), 'same lap');
    assert.equal(Math.floor(cell / 13), Math.floor(oldCell / 11), 'same arm');
    assert.equal(r.G.safe.has(cell), [3, 7].includes(oldCell % 11), 'safe squares stay safe, others do not become safe');
    assert.equal(now.t % M === M - 2, t % N === N - 2, 'the home entry stays the home entry');
    if (t) assert.ok(now.t > seen.get(t - 1), 'order kept'); seen.set(t, now.t);
    // still on the road home: a token that can go home gets there, never past its entry
    r.st.players[1].kills = 1; let steps = 0;
    while (r.st.players[1].tokens[0].h < 5 && steps++ < 2 * M) Object.assign(r.st.players[1].tokens[0], r.path(1, 0, 1)[0]);
    assert.equal(r.st.players[1].tokens[0].h, 5);
    assert.ok(steps <= (t % N === N - 1 ? M + 6 : M + 5), 'home within a lap');
    const [a, b] = [r.st.players[2].tokens[1], r.st.players[3].tokens[0]];
    assert.deepEqual([a.t, a.h, b.t, b.h], [M - 2, 3, M - 2, 5], 'home column and finished tokens stay');
    assert.equal(r.st.players[0].tokens[0].t, -1, 'yard tokens stay in the yard');
  }
  // two colours sharing an old square still share one; tokens apart stay apart
  const cells = new Map();
  for (let c = 0; c < N; c++) for (const pi of [0, 2]) {
    const st = oldSave(MegaLudoGame, arms); st.players[pi].tokens[0] = { t: (c - pi * 11 - 7 + 2 * N) % N, h: -1 };
    const r = MegaLudoGame.restore(st, quietIo()), n = r.cell(pi, r.st.players[pi].tokens[0].t);
    if (pi === 0) cells.set(c, n); else assert.equal(n, cells.get(c));
  }
  assert.equal(new Set(cells.values()).size, N);
});

test('games saved on 4 and 5 arms, and games already on the new board, are left exactly as they were', () => {
  const { MegaLudoGame } = load();
  for (const arms of [4, 5]) {
    const st = oldSave(MegaLudoGame, arms); st.players[1].tokens[0].t = 40; st.players[1].tokens[1].t = 2 * arms * 13 + 9;
    const before = JSON.stringify(st.players); assert.equal(JSON.stringify(MegaLudoGame.restore(st, quietIo()).st.players), before);
  }
  const st = oldSave(MegaLudoGame, 6); st.players[1].tokens[0].t = 60;
  const once = MegaLudoGame.restore(st, quietIo()).st, before = JSON.stringify(once.players);
  assert.equal(JSON.stringify(MegaLudoGame.restore(JSON.parse(JSON.stringify(once)), quietIo()).st.players), before, 'never moved twice');
});

test('an old saved game is played to the end on the new board, also when it was choosing a token', async () => {
  for (const arms of [6, 7, 8]) {
    const { MegaLudoGame } = load({ instant: true }), st = oldSave(MegaLudoGame, arms, { killRule: true, tokens: 2 });
    st.players.forEach((p, i) => { p.tokens[0].t = (i * 17 + 5) % (arms * 11); p.tokens[1].t = arms * 11 + i; });
    st.phase = 'pick'; st.dice = 4;
    const g = MegaLudoGame.restore(st, quietIo()); assert.ok(g.resume);
    await g.run(); assert.ok(g.st.over);
  }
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
