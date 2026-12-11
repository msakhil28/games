// Settlers 5-6 player extension: board, deck, Special Building Phase, full computer games.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');

function load({ instant = false } = {}) {
  const noop = () => {};
  const ctx = vm.createContext({
    Math, console, setTimeout: instant ? (f => setImmediate(f)) : setTimeout, clearTimeout, WeakMap, JSON, Object, Array, Number, Symbol, Promise, Set, Map,
    UI: { esc: s => String(s) }, Sfx: new Proxy({}, { get: () => noop }),
    document: { addEventListener: noop, body: { appendChild: noop }, querySelector: noop, getElementById: noop, createElement: () => ({ setAttribute: noop, remove: noop, isConnected: true }) },
    MutationObserver: class { observe() {} }, MouseEvent: class {},
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gamelog.js'), 'utf8') + ';' + fs.readFileSync(path.join(__dirname, '..', 'catan.js'), 'utf8') + ';this.CatanGame = CatanGame; this.CAT = CAT; this.CatanView = CatanView;', ctx);
  return ctx;
}
const cpus = n => Array.from({ length: n }, (_, i) => ({ name: 'P' + i, kind: 'cpu' }));
const quietIo = () => ({ update() {}, fx() {}, decide: async () => null });
const count = (a, x) => a.filter(y => y === x).length;

function checkBoard(ctx, st, big) {
  const G = ctx.CAT.geo(st), tiles = st.tiles, kinds = tiles.map(t => t.t);
  assert.equal(tiles.length, big ? 30 : 19);
  assert.equal(G.big, big);
  if (big) {
    for (const [k, n] of Object.entries({ wood: 6, sheep: 6, wheat: 6, brick: 5, ore: 5, desert: 2 })) assert.equal(count(kinds, k), n, k);
    const nums = tiles.map(t => t.n).filter(Boolean).sort((a, b) => a - b);
    assert.equal(nums.length, 28);
    assert.deepEqual(nums, [2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12]);
    assert.equal(st.ports.length, 11);
    assert.equal(st.deck.length, 34);
    assert.equal(count(st.deck, 'knight'), 20); assert.equal(count(st.deck, 'vp'), 5);
    ['roads', 'plenty', 'mono'].forEach(c => assert.equal(count(st.deck, c), 3));
  } else {
    assert.equal(st.ports.length, 9);
    assert.equal(st.deck.length, 25);
    assert.equal(count(st.deck, 'knight'), 14);
  }
  tiles.forEach((t, i) => assert.equal(t.t === 'desert', t.n === 0));
  tiles.forEach((t, i) => { if (t.n === 6 || t.n === 8) G.NEAR[i].forEach(j => assert.ok(tiles[j].n !== 6 && tiles[j].n !== 8, `red numbers touch at ${i}/${j}`)); });
  // harbours: on distinct coast sides, each touching exactly one land hex
  const seen = new Set();
  st.ports.forEach(p => { assert.ok(!seen.has(p.e)); seen.add(p.e); assert.equal(G.E[p.e].hexes.length, 1, 'harbour touches land'); });
  assert.equal(count(st.ports.map(p => p.type), 'any'), big ? 6 : 4);
  assert.ok(st.robber >= 0 && tiles[st.robber].t === 'desert');
}

test('board generation: 2-4 players keep the classic island, 5-6 get the 30-hex extension board', () => {
  const ctx = load();
  for (let k = 0; k < 40; k++) {
    for (const n of [2, 3, 4, 5, 6]) {
      const g = new ctx.CatanGame({ players: cpus(n) }, quietIo());
      checkBoard(ctx, g.st, n > 4);
      assert.equal(g.st.players.length, n);
      assert.equal(new Set(g.st.players.map(p => p.color)).size, n, 'distinct colours');
      assert.equal(!!g.st.sp, n > 4);
    }
  }
  const G = ctx.CAT.BIG;
  assert.equal(G.HEX.length, 30);
  assert.ok(G.V.length > ctx.CAT.SMALL.V.length && G.E.length > ctx.CAT.SMALL.E.length);
  // classic board geometry is unchanged: 19 hexes, 54 corners, 72 sides
  assert.deepEqual([ctx.CAT.SMALL.HEX.length, ctx.CAT.SMALL.V.length, ctx.CAT.SMALL.E.length], [19, 54, 72]);
  assert.equal(ctx.CAT.HEX, ctx.CAT.SMALL.HEX);
});

test('view renders both boards with a matching viewBox and every tile', () => {
  const ctx = load();
  for (const n of [4, 6]) {
    const g = new ctx.CatanGame({ players: [{ name: 'You', kind: 'human' }, ...cpus(n - 1)] }, quietIo());
    const html = ctx.CatanView.html(JSON.parse(JSON.stringify(g.st)), { me: 0, prompt: null });
    assert.match(html, n > 4 ? /viewBox="-72 -52 144 108"/ : /viewBox="-56 -40.5 112 85"/);
    assert.equal((html.match(/data-h="/g) || []).length, n > 4 ? 30 : 19);
    assert.equal((html.match(/class="cp[ "]/g) || []).length, n);
  }
});

async function playOut(ctx, n, limitMs = 60000) {
  const g = new ctx.CatanGame({ players: cpus(n) }, quietIo());
  const orders = [];
  let lastKey = '';
  const up = g.io.update;
  g.io.update = () => {   // record who is "on the clock" in order
    const st = g.st, k = st.phase + ':' + st.turn;
    if (k !== lastKey) { orders.push([st.phase, st.turn]); lastKey = k; }
  };
  const t0 = Date.now();
  const run = g.run();
  while (!g.st.over) { if (Date.now() - t0 > limitMs) { g.stop(); throw new Error('game did not finish: ' + JSON.stringify(g.st.log.slice(0, 3))); } await new Promise(r => setTimeout(r, 5)); }
  g.stop();
  return { g, orders };
}

for (const n of [5, 6]) {
  test(`${n} computer players finish 10 full games (10 VP wins, rules hold throughout)`, async () => {
    for (let k = 0; k < 10; k++) {
      const ctx = load({ instant: true });
      const { g } = await playOut(ctx, n);
      const st = g.st, R = ctx.CAT.R;
      assert.ok(st.over && st.winner >= 0);
      assert.ok(R.vp(st, st.winner) >= 10);
      st.players.forEach((p, i) => {
        assert.ok(R.count(st, i, 'road') <= 15 && R.count(st, i, 'settlement') <= 5 && R.count(st, i, 'city') <= 4, 'piece supply');
        Object.values(p.res).forEach(v => assert.ok(v >= 0));
        assert.ok(R.count(st, i, 'settlement') + R.count(st, i, 'city') >= 2, 'each player placed both start settlements');
      });
      // no two buildings closer than two sides
      const G = ctx.CAT.geo(st);
      Object.keys(st.vert).forEach(v => G.V[v].adj.forEach(a => assert.ok(!st.vert[a], 'distance rule')));
    }
  });
}

test('Special Building Phase: after each turn every other player, in order, gets a go before the next roll', async () => {
  const ctx = load();
  const log = [];
  const io = { update() {}, fx() {}, decide: async (pi, phase, data) => {
    log.push(phase + ':' + pi);
    if (phase === 'pre') return { type: 'roll' };
    if (phase === 'robber') return { h: ctx.CatanGame.prototype.auto.call(g, pi, 'robber').h };
    if (phase === 'steal') return { p: data.victims[0] };
    return { type: 'end' };
  } };
  const g = new ctx.CatanGame({ players: Array.from({ length: 6 }, (_, i) => ({ name: 'H' + i, kind: 'human' })) }, io), st = g.st;
  st.setupLeft = []; st.msg = '';
  const G = ctx.CAT.geo(st);
  [0, 8, 16, 24, 32, 40].forEach((v, i) => { st.vert[v] = { o: i, city: false }; st.edge[G.V[v].edges[0]] = i; });
  st.players.forEach(p => { p.res = { wood: 2, brick: 2, sheep: 0, wheat: 0, ore: 0 }; });
  g.run();
  const t0 = Date.now();
  while (!log.includes('pre:2') && Date.now() - t0 < 5000) await new Promise(r => setTimeout(r, 10));
  g.stop();
  const first = log.slice(log.indexOf('pre:0'), log.indexOf('pre:1') + 1).filter(k => k.startsWith('special:') || k.startsWith('pre:'));
  assert.deepEqual(first, ['pre:0', 'special:1', 'special:2', 'special:3', 'special:4', 'special:5', 'pre:1'],
    'every other player builds in turn order, then the next player rolls');
});

test('Special Building Phase: build or skip only, no trading or dev cards; skip hands on; unaffordable players are passed over', async () => {
  const ctx = load();
  const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
  const until = async f => { const t = Date.now(); while (!f()) { if (Date.now() - t > 3000) throw new Error('timeout'); await tick(5); } };
  const prompts = []; let waiting = null;
  const io = { update() {}, fx() {}, decide(pi, phase) { prompts.push([pi, phase]); return new Promise(r => { waiting = { pi, phase, r }; }); } };
  const players = [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'human' }, { name: 'C', kind: 'human' }, { name: 'D', kind: 'human' }, { name: 'E', kind: 'human' }];
  const g = new ctx.CatanGame({ players }, io), st = g.st;
  st.setupLeft = []; st.msg = '';
  const G = ctx.CAT.geo(st);
  [0, 8, 16, 24, 32].forEach((v, i) => { st.vert[v] = { o: i, city: false }; st.edge[G.V[v].edges[0]] = i; });
  st.players.forEach(p => { p.res = { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 }; });
  st.players[2].res = { wood: 2, brick: 2, sheep: 1, wheat: 1, ore: 0 };   // C can build
  const toMain = async () => {   // a 7 may have been rolled: deal with the robber on the way
    for (;;) {
      await until(() => waiting && ['main', 'robber', 'steal'].includes(waiting.phase));
      const w = waiting; if (w.phase === 'main') return; waiting = null;
      w.r(w.phase === 'robber' ? { h: g.auto(w.pi, 'robber').h } : { p: w.data.victims[0] });
    }
  };
  g.run();
  await until(() => waiting && waiting.phase === 'pre');
  // skip straight to the end of the turn without rolling: pretend the roll happened
  st.rolled = true; waiting.r({ type: 'roll' });
  await toMain();
  assert.equal(st.turn, 0);
  waiting.r({ type: 'end' }); waiting = null;
  await until(() => waiting && waiting.phase === 'special');
  assert.equal(waiting.pi, 2, 'only player C can afford anything, others are skipped without a prompt');
  assert.equal(st.phase, 'special');
  // trading and playing cards are refused
  const before = JSON.stringify(st.players[2].res);
  await g.action(2, { type: 'bank', give: 'wood', get: 'ore' });
  await g.action(2, { type: 'offer', give: { wood: 1 }, want: { ore: 1 } });
  await g.action(2, { type: 'play', card: 'knight' });
  assert.equal(JSON.stringify(st.players[2].res), before);
  // a road is allowed
  const e = ctx.CAT.R.roadSpots(st, 2)[0];
  await g.action(2, { type: 'road', e });
  assert.equal(st.edge[e], 2);
  const w = waiting; waiting = null; w.r({ type: 'end' });
  await until(() => waiting && waiting.phase === 'pre');
  assert.equal(st.turn, 1, 'next turn belongs to the player after the one who just played');
  g.stop();
});

test('a saved game in the middle of the Special Building Phase resumes there', async () => {
  const ctx = load();
  const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
  const until = async f => { const t = Date.now(); while (!f()) { if (Date.now() - t > 3000) throw new Error('timeout'); await tick(5); } };
  let waiting = null;
  const io = { update() {}, fx() {}, decide(pi, phase) { return new Promise(r => { waiting = { pi, phase, r }; }); } };
  const g = new ctx.CatanGame({ players: Array.from({ length: 6 }, (_, i) => ({ name: 'H' + i, kind: 'human' })) }, io), st = g.st;
  st.setupLeft = []; st.msg = '';
  const G = ctx.CAT.geo(st);
  [0, 8, 16, 24, 32, 40].forEach((v, i) => { st.vert[v] = { o: i, city: false }; st.edge[G.V[v].edges[0]] = i; });
  st.players.forEach(p => { p.res = { wood: 2, brick: 2, sheep: 1, wheat: 1, ore: 0 }; });
  g.run();
  await until(() => waiting && waiting.phase === 'pre');
  st.rolled = true; waiting.r({ type: 'roll' });
  for (;;) {
    await until(() => waiting && ['main', 'robber', 'steal'].includes(waiting.phase));
    const w = waiting; if (w.phase === 'main') break; waiting = null;
    w.r(w.phase === 'robber' ? { h: g.auto(w.pi, 'robber').h } : { p: w.data.victims[0] });
  }
  waiting.r({ type: 'end' }); waiting = null;
  await until(() => waiting && waiting.phase === 'special' && waiting.pi === 1);
  waiting.r({ type: 'end' }); waiting = null;
  await until(() => waiting && waiting.phase === 'special' && waiting.pi === 2);
  g.stop();
  const saved = JSON.parse(JSON.stringify(st));
  let w2 = null;
  const g2 = ctx.CatanGame.restore(saved, { update() {}, fx() {}, decide(pi, phase) { return new Promise(r => { w2 = { pi, phase, r }; }); } });
  g2.run();
  await until(() => w2);
  assert.equal(w2.phase, 'special'); assert.equal(w2.pi, 2, 'resumes with player 2, does not re-ask player 1 or restart the turn');
  w2.r({ type: 'end' }); w2 = null;
  await until(() => w2 && w2.phase === 'special' && w2.pi === 3);
  g2.stop();
});

test('3-4 player behaviour is unchanged: no Special Building Phase, classic board, old saves resume', async () => {
  const ctx = load({ instant: true });
  const { g } = await playOut(ctx, 4);
  assert.ok(g.st.over);
  assert.ok(!g.st.sp && !g.st.sbp);
  assert.equal(g.st.tiles.length, 19);
  // a save made before 5-6 support (no sp/sbp fields) restores and plays on
  const g2 = new ctx.CatanGame({ players: cpus(3) }, quietIo());
  const old = JSON.parse(JSON.stringify(g2.st)); delete old.sp; delete old.sbp;
  const r = ctx.CatanGame.restore(old, quietIo());
  r.run();
  const t0 = Date.now();
  while (!r.st.over && Date.now() - t0 < 30000) await new Promise(x => setTimeout(x, 5));
  r.stop();
  assert.ok(r.st.over, 'old save runs to the end');
  assert.ok(!Object.values(r.st.phase === 'special' ? [1] : []).length);
});
