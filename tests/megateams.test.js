// Mega Ludo Teams: partners sit opposite each other (2, 4, 6 or 8 players; two players have two colours each).  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), noop = () => {};
function world() {   // short timers fire at once, so a whole game takes a moment
  const ctx = vm.createContext({
    console, JSON, Date, Math, clearTimeout: t => { clearTimeout(t); clearImmediate(t); }, setInterval, clearInterval, queueMicrotask, Promise,
    setTimeout: (f, ms) => (ms < 5000 ? setImmediate(f) : setTimeout(f, ms)), localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    UI: { esc: String }, Store: { fmt: n => '$' + n }, Net: {}, Sfx: new Proxy({}, { get: () => noop }),
    document: { addEventListener: noop, querySelector: noop, getElementById: noop }, addEventListener: noop, MutationObserver: class { observe() {} },
    Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [], changed: false }; } } },
  });
  vm.runInContext(['gamelog.js', 'scoreboard.js', 'ludo.js', 'megaludo.js', 'mp-host.js', 'mp-games.js'].map(read).join('\n;') + ';this.MEGA = MEGA; this.MegaLudoGame = MegaLudoGame; this.MegaView = MegaView; this.RoomHost = RoomHost;', ctx);
  return ctx;
}
const clone = o => JSON.parse(JSON.stringify(o)), wait = (ms = 10) => new Promise(r => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await wait(5); } assert.fail('never happened: ' + what); };
const quiet = () => ({ update: noop, fx: noop, decide: () => new Promise(noop) });
const seats = (n, kind = 'cpu') => n === 2 ? ['A', 'B', 'A', 'B'].map(x => ({ id: x, name: x, kind })) : Array.from({ length: n }, (_, i) => ({ id: 'i' + i, name: 'P' + i, kind }));
const game = (W, n, more = {}, io = quiet()) => new W.MegaLudoGame({ seats: seats(n, more.kind), teams: true, killRule: !!more.killRule, tokens: more.tokens || 4 }, io);
const at = (g, pi, cell) => ({ t: (cell - g.G.starts[pi] + g.G.M) % g.G.M, h: -1 });
const home = p => { p.tokens = p.tokens.map(() => ({ t: 50, h: 5 })); };
const plain = (g, from) => { for (let c = from; ; c++) if (!g.G.safe.has(c % g.G.M)) return c % g.G.M; };

test('who plays with whom: seats facing each other, for an even number of players only', () => {
  const { MEGA } = world();
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].filter(MEGA.canTeam), [2, 4, 6, 8]);
  const W = world(), g = game(W, 6);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => W.MEGA.mate(g.st, i)), [3, 4, 5, 0, 1, 2]);
  assert.equal(W.MEGA.sameSide(g.st, 1, 4), true); assert.equal(W.MEGA.sameSide(g.st, 1, 3), false); assert.equal(W.MEGA.sameSide(g.st, -1, 2), false);
  assert.equal(new W.MegaLudoGame({ seats: seats(5), teams: true }, quiet()).st.teams, undefined, 'five players: no teams');
});

for (const n of [2, 4, 6, 8]) {
  test(`${n} players: partners never capture each other, opponents do, and one capture unlocks home for both`, async () => {
    const W = world(), g = game(W, n, { killRule: true }), P = g.st.players, m = W.MEGA.mate(g.st, 0), c = plain(g, 2);
    P[0].tokens[0] = at(g, 0, (c - 2 + g.G.M) % g.G.M); P[m].tokens[0] = at(g, m, c);
    assert.equal((await g.move(0, g.legalMoves(0, 2).find(x => x.ti === 0))).captured, '');
    assert.equal(P[m].tokens[0].t >= 0, true); assert.equal(g.canEnterHome(m), false);
    P[0].tokens[0] = at(g, 0, (c - 2 + g.G.M) % g.G.M); P[1].tokens[0] = at(g, 1, c);
    assert.ok((await g.move(0, g.legalMoves(0, 2).find(x => x.ti === 0))).captured);
    assert.equal(P[1].tokens[0].t, -1); assert.equal(g.canEnterHome(m), true); assert.equal(g.canEnterHome(1), false);
  });
  test(`${n} computers: whole team games end with one winning side`, async () => {
    for (let k = 0; k < 4; k++) {
      const W = world(), g = game(W, n, { tokens: 2 + k % 3, killRule: k === 3 }); await g.run();
      const st = g.st, win = st.players.filter(p => p.rank === 1);
      assert.equal(st.over, true); assert.equal(win.length, 2); assert.ok(win.every(W.MEGA.allHome));
      assert.equal(W.MEGA.mate(st, win[0].color), win[1].color);
      assert.equal(st.players.filter(W.MEGA.allHome).length < st.players.length, true);
      st.players.forEach((p, i) => { assert.ok(p.rank >= 1); assert.equal(p.rank, st.players[W.MEGA.mate(st, i)].rank); });
    }
  });
}

test('someone who is all home keeps their turn and rolls for the partner; the last token home wins for both', async () => {
  const W = world(), asks = [], fx = []; let g;
  g = game(W, 4, { kind: 'human' }, { update: noop, fx: (...a) => fx.push(a), decide: (pi, phase, moves) => new Promise(r => asks.push({ pi, phase, moves, r })) });
  const P = g.st.players; home(P[0]); P[2].tokens = [{ t: 50, h: 5 }, { t: 50, h: 5 }, { t: 50, h: 3 }, { t: 50, h: 3 }]; P[2].tokens[2].h = 5;
  g.st.dice = 2; W.Math = Math; g.roll = async () => (g.st.dice = 2);
  g.run(); await until(() => asks.length, 'roll'); assert.equal(asks[0].pi, 0); asks[0].r('roll');
  await until(() => g.st.over, 'the win');
  assert.deepEqual(P.map(p => p.rank), [1, 2, 1, 2]); assert.deepEqual(clone(fx.find(f => f[0] === 'finish')), ['finish', 0, 1]);
});

test('without teams nothing changes: no new state, opposite seats capture, everyone is placed', async () => {
  const W = world(), g = new W.MegaLudoGame({ seats: seats(4), tokens: 2 }, quiet());
  assert.equal('teams' in g.st, false); assert.equal(W.MEGA.sameSide(g.st, 0, 2), false);
  await g.run(); assert.deepEqual(g.st.players.map(p => p.rank).sort(), [1, 2, 3, 4]);
});

test('results on the board: one row per side with both names and colours', () => {
  const W = world(), g = game(W, 6), P = g.st.players; home(P[1]); home(P[4]); P[2].tokens[0] = { t: 50, h: 5 };
  assert.equal(g.teamWon(4), true); const html = W.MegaView.resultsHTML(g.st);
  assert.match(html, /P1 &(amp;)? P4 win!/); assert.equal(html.match(/class="lp /g).length, 3);
  assert.deepEqual(P.map(p => p.rank), [3, 1, 2, 3, 1, 2]);
  const d = game(W, 2); home(d.st.players[0]); home(d.st.players[2]); d.teamWon(0);
  assert.match(W.MegaView.resultsHTML(d.st), /🏆 A wins!/);
});

function room(W, n, teams = true) {
  const host = new W.RoomHost({ id: 'h', name: 'Host' }, noop); host.events = []; host.event = e => host.events.push(e);
  for (let i = 1; i < n; i++) host.members.push({ id: 'g' + i, name: 'G' + i, chips: 1000, online: true, conn: { send() {}, close() {} }, lastSeen: Date.now() });
  host.handle('h', { t: 'settings', patch: { game: 'megaludo', megaTeams: teams } }); host.startGame(); return host;
}
test('room: the setting is off by default, for the host only, and ignored with an odd number of players', () => {
  const W = world(), h = new W.RoomHost({ id: 'h', name: 'H' }, noop); assert.equal(h.settings.megaTeams, false);
  h.members.push({ id: 'g', name: 'G', online: true }); h.handle('g', { t: 'settings', patch: { megaTeams: true } }); assert.equal(h.settings.megaTeams, false);
  h.handle('h', { t: 'settings', patch: { megaTeams: 'yes' } }); assert.equal(h.settings.megaTeams, false);
  for (const [n, on] of [[2, true], [3, false], [4, true], [5, false], [6, true], [8, true]]) { const r = room(W, n); assert.equal(!!r.engine.game.st.teams, on, n + ' players'); r.stopGame(); }
  const r = room(W, 4, false); assert.equal(r.engine.game.st.teams, undefined); r.stopGame();
});
test('room: helping a partner moves their tokens, on your turn only, and only the right colour', async () => {
  const W = world(), r = room(W, 4), e = r.engine, st = e.game.st;
  home(st.players[0]); st.players[2].tokens = [{ t: 3, h: -1 }, { t: 9, h: -1 }, { t: -1, h: -1 }, { t: -1, h: -1 }];
  e.game.roll = async () => (st.dice = 3);
  e.stop(); e.game.run();   // the turn begins with the board as it is now
  await until(() => e.pending?.phase === 'roll', 'the roll');
  e.act('g2', { type: 'roll' }); assert.ok(e.pending, 'the partner cannot roll for me');
  assert.equal(e.view('h').you, true); assert.equal(e.view('g2').you, false);
  e.act('h', { type: 'roll' }); await until(() => e.pending?.phase === 'pick', 'the pick');
  e.act('h', { type: 'pick', ti: 1, p: 0 }); assert.ok(e.pending, 'wrong colour'); e.act('g2', { type: 'pick', ti: 1, p: 2 }); assert.ok(e.pending, 'not their turn');
  assert.ok([0, 1].includes(e.auto(e.pending)));
  e.act('h', { type: 'pick', ti: 1, p: 2 }); await until(() => st.players[2].tokens[1].t === 12, 'the partner token moves'); r.stopGame();
});
test('room: two players control both of their colours; leaving hands over both. With four only the leaver’s seat changes', async () => {
  const W = world(), r = room(W, 2), e = r.engine, st = e.game.st;
  await until(() => e.pending, 'a turn'); st.turn = 2; e.stop(); e.game.run(); await until(() => e.pending?.pi === 2, 'yellow');
  assert.equal(e.view('h').you, true); assert.equal(e.view('h').me, 2);
  r.removeMember('g1', 'left'); assert.deepEqual(st.players.map(p => p.kind), ['human', 'cpu', 'human', 'cpu']); r.stopGame();
  const q = room(W, 4), s4 = q.engine.game.st; q.removeMember('g1', 'left'); assert.deepEqual(s4.players.map(p => p.kind), ['human', 'cpu', 'human', 'human']); q.stopGame();
});
test('room: results name every person once, partners share the place and the points, and both are cheered', async () => {
  for (const n of [2, 6]) {
    const W = world(), r = room(W, n), e = r.engine, st = e.game.st, m = W.MEGA.mate(st, 0);
    home(st.players[0]); home(st.players[m]); st.players[2 % st.arms === m ? 1 : 2].tokens[0] = { t: 50, h: 5 };
    e.game.teamWon(0); const x = clone(e.result());
    assert.equal(x.winners.length, n === 2 ? 1 : 2); assert.equal(new Set(x.ranking.map(p => p.id)).size, n); assert.equal(x.ranking.length, n);
    assert.deepEqual(x.ranking.map(p => p.place), n === 2 ? [1, 2] : [1, 1, 2, 2, 3, 3]);
    if (n === 6) assert.equal(new Set(x.ranking.map(p => p.team)).size, 3);
    assert.deepEqual(clone(r.events.find(v => v.name === 'finish').who), n === 2 ? ['h', 'h'] : ['h', 'g3']);
    r.stopGame();
  }
});
test('room: a reloaded host gets the team game back', async () => {
  const W = world(), r = room(W, 6), snap = clone(r.snapshot()); r.stopGame();
  const back = new W.RoomHost({ id: 'h', name: 'Host' }, noop, snap); assert.equal(back.engine.game.st.teams, true); assert.equal(back.settings.megaTeams, true); back.stopGame();
});
