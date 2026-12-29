// Ludo Teams: two players with two colours each (red + yellow against green + blue), on one phone and in a room.
// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const noop = () => {};
// instant: timers up to a few seconds fire at once, so a whole game takes a moment (longer ones, such as turn timers, are left alone)
function world({ instant = false } = {}) {
  const store = {}, localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  const ctx = vm.createContext({
    console, JSON, Date, Math: Object.create(Math, { random: { value: Math.random, writable: true } }), clearTimeout: t => { clearTimeout(t); clearImmediate(t); }, setInterval, clearInterval, queueMicrotask, localStorage, Promise,
    setTimeout: (f, ms) => (instant && ms < 5000 ? setImmediate(f) : setTimeout(f, ms)),
    UI: { esc: s => String(s) }, Store: { fmt: n => '$' + n }, Net: {}, Sfx: new Proxy({}, { get: () => noop }),
    document: { addEventListener: noop, querySelector: noop, getElementById: noop }, addEventListener: noop, MutationObserver: class { observe() {} },
    Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [], changed: false }; } } },
  });
  vm.runInContext(['gamelog.js', 'scoreboard.js', 'ludo.js', 'megaludo.js', 'mp-host.js', 'mp-games.js'].map(read).join('\n;') + ';this.LUDO = LUDO; this.LudoGame = LudoGame; this.LudoView = LudoView; this.RoomHost = RoomHost;', ctx);
  return ctx;
}
const clone = o => JSON.parse(JSON.stringify(o));
const wait = (ms = 15) => new Promise(r => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await wait(5); } assert.fail('never happened: ' + what); };
const pairSeats = (kind = 'cpu') => ['A', 'B', 'A', 'B'].map(n => ({ id: 'id' + n, name: n, kind }));
const quiet = () => ({ update: noop, fx: noop, decide: () => new Promise(noop) });
const HOME = { t: 50, h: 5 };
const home = p => { p.tokens = [0, 1, 2, 3].map(() => ({ ...HOME })); };
// the `t` that puts colour pi on this square of the loop
const at = (W, pi, cell) => ({ t: (cell - W.LUDO.COLORS[pi].start + 52) % 52, h: -1 });
// the next dice show these numbers, then 1s
const dice = (W, ...n) => { W.Math.random = () => ((n.length ? n.shift() : 1) - 0.5) / 6; };
const teamGame = (W, more = {}, io = quiet()) => new W.LudoGame({ seats: pairSeats(more.kind), killRule: !!more.killRule, teams: true }, io);

test('partners share a square: no capture, no foe and no danger to the computer', async () => {
  const W = world({ instant: true }), g = teamGame(W), P = g.st.players;
  P[0].tokens[0] = at(W, 0, 2); P[2].tokens[0] = at(W, 2, 4);
  const mv = g.legalMoves(0, 2).find(m => m.ti === 0), res = await g.move(0, mv);
  assert.equal(res.captured, ''); assert.equal(P[0].kills, 0);
  assert.deepEqual(clone(P[2].tokens[0]), at(W, 2, 4), 'the partner token stays');
  assert.equal(W.LUDO.trackCell(0, P[0].tokens[0].t), 4);
  assert.equal(g.danger(2, 5), false, 'a partner behind you is no danger');
  P[1].tokens[0] = at(W, 1, 3);
  assert.equal(g.danger(2, 5), true, 'an opponent behind you is');

  // the computer prefers a real capture to landing on its partner
  const k = teamGame(W), Q = k.st.players;
  Q[0].tokens[0] = at(W, 0, 2); Q[2].tokens[0] = at(W, 2, 5);
  Q[0].tokens[1] = at(W, 0, 40); Q[3].tokens[0] = at(W, 3, 43);
  for (let i = 0; i < 20; i++) assert.equal(k.aiPick(0, k.legalMoves(0, 3)).ti, 1);
});

test('both opponent colours are captured, and one capture unlocks home for both partners', async () => {
  const W = world({ instant: true }), g = teamGame(W, { killRule: true }), P = g.st.players;
  for (let pi = 0; pi < 4; pi++) assert.equal(g.canEnterHome(pi), false);
  P[2].tokens[3] = { t: 50, h: -1 };
  assert.deepEqual(clone(g.path(2, 3, 1)), [{ t: 51, h: -1 }], 'locked: goes past its home column');
  P[0].tokens[0] = at(W, 0, 2); P[1].tokens[0] = at(W, 1, 4); P[3].tokens[0] = at(W, 3, 4);
  const res = await g.move(0, g.legalMoves(0, 2).find(m => m.ti === 0));
  assert.equal(res.captured, 'B (Green) & B (Blue)');
  assert.equal(P[1].tokens[0].t, -1); assert.equal(P[3].tokens[0].t, -1);
  assert.equal(g.canEnterHome(0), true); assert.equal(g.canEnterHome(2), true, 'red’s capture unlocks yellow');
  assert.equal(g.canEnterHome(1), false); assert.equal(g.canEnterHome(3), false);
  assert.deepEqual(clone(g.path(2, 3, 1)), [{ t: 50, h: 0 }]);
});

test('a finished colour keeps its turn and moves the partner’s tokens, so players still alternate', async () => {
  const W = world({ instant: true }), asked = [];
  let answer;
  const g = teamGame(W, { kind: 'human' }, { update: noop, fx: noop, decide: (pi, phase, moves) => { asked.push([pi, phase]); return new Promise(r => { answer = r; }); } });
  const P = g.st.players; home(P[0]); P[2].tokens[0] = { t: 5, h: -1 }; P[2].tokens[1] = { t: 9, h: -1 };
  assert.equal(W.LUDO.mover(g.st, 0), 2); assert.equal(W.LUDO.mover(g.st, 2), 2); assert.equal(W.LUDO.mover(g.st, 1), 1);
  dice(W, 3); g.run();
  await until(() => asked.length === 1, 'red’s roll'); assert.deepEqual(asked[0], [0, 'roll'], 'red’s turn is not skipped');
  answer('roll');
  await until(() => asked.length === 2, 'the pick'); assert.deepEqual(asked[1], [0, 'pick']);
  assert.deepEqual(clone(g.st.movable), [0, 1]); assert.equal(g.st.turn, 0);
  assert.deepEqual([g.st.lastRoll.pi, g.st.lastRoll.mi], [0, 2]);
  answer(1);
  await until(() => asked.length === 3, 'the next turn');
  assert.equal(P[2].tokens[1].t, 12, 'a yellow token moved'); assert.deepEqual(asked[2], [1, 'roll'], 'then it is green’s turn');
  g.stop();
});

test('finishing one colour is no win and earns another roll; all 8 home wins at once', async () => {
  const W = world({ instant: true }), asked = [], fx = [];
  const g = teamGame(W, { kind: 'human' }, { update: noop, fx: (...a) => fx.push(a), decide: (pi, phase) => { asked.push([pi, phase]); return phase === 'roll' ? Promise.resolve('roll') : new Promise(noop); } });
  const P = g.st.players; home(P[0]); home(P[2]);
  P[0].tokens[3] = { t: 50, h: 3 }; P[2].tokens[3] = { t: 50, h: 1 }; P[1].tokens[0] = { t: 4, h: -1 };
  dice(W, 2, 4); g.run();
  await until(() => g.st.over, 'the end');
  assert.deepEqual(asked, [[0, 'roll'], [0, 'roll']], 'red finished, rolled again and brought yellow home');
  assert.deepEqual(clone(P.map(p => p.rank)), [1, 2, 1, 2]);
  assert.equal(fx.filter(f => f[0] === 'finish').length, 1);
  assert.ok(!g.st.log.some(l => /2nd|3rd/.test(l)));

  const one = teamGame(W, { kind: 'human' }), Q = one.st.players;
  home(Q[0]); Q[0].tokens[3] = { t: 50, h: 4 }; dice(W, 1);
  one.io = { update: noop, fx: noop, decide: (pi, phase) => (one.st.rollNo ? new Promise(noop) : Promise.resolve('roll')) }; one.run();
  await until(() => one.st.rollNo && one.st.phase === 'roll', 'the extra roll');
  assert.equal(one.st.turn, 0); assert.equal(one.st.over, false); assert.deepEqual(clone(Q.map(p => p.rank)), [0, 0, 0, 0]);
  one.stop();
});

test('three 6s still lose the turn', async () => {
  const W = world({ instant: true }), asked = [];
  const g = teamGame(W, { kind: 'human' }, { update: noop, fx: noop, decide: (pi, phase, moves) => { asked.push(pi); return pi === 1 ? new Promise(noop) : Promise.resolve(phase === 'roll' ? 'roll' : moves[0].ti); } });
  dice(W, 6, 6, 6); g.run();
  await until(() => g.st.turn === 1, 'green’s turn');
  assert.ok(g.st.log.some(l => /Three 6s in a row — A \(Red\) loses the turn/.test(l)));
  g.stop();
});

test('computer against computer: whole team games end, with players strictly alternating', async () => {
  for (const killRule of [false, true]) for (let i = 0; i < 6; i++) {
    const W = world({ instant: true }), turns = [];
    let g;
    g = teamGame(W, { killRule }, { update: () => { if (g && turns[turns.length - 1] !== g.st.turn) turns.push(g.st.turn); }, fx: noop, decide: () => assert.fail('nobody to ask') });
    await g.run();
    assert.equal(g.st.over, true);
    const w = g.st.players[0].rank === 1 ? 0 : 1, homes = pi => g.st.players[pi].tokens.filter(t => t.h === 5).length;
    assert.equal(homes(w) + homes(w + 2), 8); assert.ok(homes(1 - w) + homes(3 - w) < 8);
    assert.deepEqual(clone(g.st.players.map(p => p.rank)), w ? [2, 1, 2, 1] : [1, 2, 1, 2]);
    assert.ok(turns.every((t, k) => !k || t === (turns[k - 1] + 1) % 4), 'no colour is ever skipped');
    if (killRule) assert.ok(W.LUDO.kills(g.st, w) > 0, 'nobody gets home without a capture');
  }
});

test('games without teams are unchanged: no new state, partners do capture, everyone is placed', async () => {
  const W = world({ instant: true }), seats = ['A', 'B', 'C', 'D'].map(name => ({ name, kind: 'cpu' }));
  const g = new W.LudoGame({ seats, killRule: true }, quiet()), P = g.st.players;
  assert.equal('teams' in g.st, false);
  P[0].tokens[0] = at(W, 0, 2); P[2].tokens[0] = at(W, 2, 4);
  assert.equal(g.danger(2, 5), true);
  const res = await g.move(0, g.legalMoves(0, 2).find(m => m.ti === 0));
  assert.equal(res.captured, 'C'); assert.equal(P[2].tokens[0].t, -1);
  assert.equal(g.canEnterHome(0), true); assert.equal(g.canEnterHome(2), false);
  const full = new W.LudoGame({ seats, killRule: false }, quiet()); await full.run();
  assert.deepEqual(clone(full.st.players.map(p => p.rank)).sort(), [1, 2, 3, 4]);
  const two = new W.LudoGame({ seats: seats.map((s, i) => (i % 2 ? { kind: 'none', name: 'Empty' } : s)), killRule: false }, quiet()); await two.run();
  assert.deepEqual(clone(two.st.players.map(p => p.rank)).sort(), [0, 0, 1, 2]);
});

test('saves: an old game without the new fields resumes, and a team game resumes while helping the partner', async () => {
  const W = world({ instant: true }), seen = [], io = { update: noop, fx: noop, decide: (pi, phase, moves) => { seen.push([pi, phase, moves && moves.map(m => m.ti)]); return new Promise(noop); } };
  const old = new W.LudoGame({ seats: pairSeats('human').map((s, i) => ({ ...s, id: 'p' + i })), killRule: false }, quiet()).st;
  old.players[0].tokens[0].t = 3; old.players[0].tokens[1].t = 9; old.dice = 4; old.phase = 'pick'; old.lastRoll = { no: 1, pi: 0, n: 4, moves: 2, pick: true };
  const r = W.LudoGame.restore(clone(old), io); r.run(); await wait();
  assert.deepEqual(clone(seen.pop()), [0, 'pick', [0, 1]]); assert.equal(W.LUDO.sameSide(r.st, 0, 2), false); r.stop();

  const g = teamGame(W, { kind: 'human' }); home(g.st.players[0]);
  g.st.players[2].tokens[1].t = 3; g.st.players[2].tokens[2].t = 9; g.st.dice = 4; g.st.phase = 'pick';
  const t = W.LudoGame.restore(clone(g.st), io); t.run(); await wait();
  assert.deepEqual(clone(seen.pop()), [0, 'pick', [1, 2]], 'yellow’s tokens, with the dice already thrown'); t.stop();

  home(g.st.players[2]); g.st.phase = 'move';   // saved between the last hop and the result
  const e = W.LudoGame.restore(clone(g.st), io); await e.run(); assert.equal(e.st.over, true); assert.equal(e.st.players[2].rank, 1);
});

test('results on the board show one row per player with both colours', async () => {
  const W = world(), g = teamGame(W); home(g.st.players[1]); home(g.st.players[3]); g.teamWon(3);
  const html = W.LudoView.resultsHTML(g.st);
  assert.equal(html.match(/class="lp /g).length, 2); assert.equal(html.match(/<b>B<\/b>/g).length, 1);
  assert.ok(html.indexOf('<b>B</b>') < html.indexOf('<b>A</b>')); assert.match(html, /B wins!/);
  assert.match(html, /Green and Blue: /); assert.match(html, /Red and Yellow: /);
});

/* ---------- in a room ---------- */
const guest = n => ({ id: 'g-' + n, name: n, chips: 1000, buyIn: 1000, online: true, conn: { send() {}, close() {} }, lastSeen: Date.now() });
// carry on from a changed position, the way a reload does
function setUp(host, change) { const e = host.engine; e.stop(); change(e.game.st); e.restoreSnapshot(clone(e.snapshot())); e.start(); return e.game.st; }
function room(W, { guests = ['Mom'], bots = 0, teams = true } = {}) {
  const host = new W.RoomHost({ id: 'h', name: 'Akhil' }, noop);
  for (const n of guests) host.members.push(guest(n));
  host.handle('h', { t: 'settings', patch: { game: 'ludo', bots, ludoTeams: teams } });
  return host;
}
const act = (host, id, a) => host.handle(id, { t: 'act', a });
const pendingFor = (host, pi, phase) => until(() => host.engine.pending && host.engine.pending.pi === pi && host.engine.pending.phase === phase, `${phase} for colour ${pi}`);

test('room setting: off by default, only the host sets it, only real booleans, and three players ignore it', () => {
  const W = world();
  const fresh = new W.RoomHost({ id: 'h', name: 'Akhil' }, noop); assert.equal(fresh.settings.ludoTeams, false);
  const host = room(W);
  assert.equal(host.settings.ludoTeams, true);
  host.handle('g-Mom', { t: 'settings', patch: { ludoTeams: false } }); assert.equal(host.settings.ludoTeams, true);
  for (const v of [0, 'false', null, {}]) { host.handle('h', { t: 'settings', patch: { ludoTeams: v } }); assert.equal(host.settings.ludoTeams, true); }
  host.handle('h', { t: 'start' });
  assert.deepEqual(clone(host.engine.game.st.players.map(p => p.id)), ['h', 'g-Mom', 'h', 'g-Mom']); assert.equal(host.engine.game.st.teams, true);
  host.close();
  for (const [guests, bots, kinds] of [[['Mom', 'Dad'], 0, 3], [['Mom'], 1, 3]]) {
    const r = room(W, { guests, bots }); r.handle('h', { t: 'start' });
    assert.equal(r.phase, 'ludo', 'starts all the same'); assert.ok(!r.engine.game.st.teams);
    const ids = r.engine.game.st.players.filter(p => p.kind !== 'none').map(p => p.id); assert.equal(new Set(ids).size, kinds); assert.equal(ids.length, kinds); r.close();
  }
  const solo = room(W, { guests: [], bots: 1 }); solo.handle('h', { t: 'start' });
  assert.equal(solo.engine.game.st.teams, true); assert.deepEqual(clone(solo.engine.game.st.players.map(p => p.kind)), ['human', 'cpu', 'human', 'cpu']); solo.close();
  const off = room(W, { teams: false }); off.handle('h', { t: 'start' });
  assert.deepEqual(clone(off.engine.game.st.players.map(p => p.kind)), ['human', 'none', 'human', 'none']); assert.ok(!off.engine.game.st.teams); off.close();
});

test('room: each member plays both of their colours and nobody else’s', async () => {
  const W = world({ instant: true }), host = room(W);
  dice(W, 1, 1, 1, 1); host.handle('h', { t: 'start' });
  let st = host.engine.game.st;
  for (const [pi, me, other] of [[0, 'h', 'g-Mom'], [1, 'g-Mom', 'h'], [2, 'h', 'g-Mom'], [3, 'g-Mom', 'h']]) {
    await pendingFor(host, pi, 'roll');
    assert.equal(host.viewFor(me).game.you, true); assert.equal(host.viewFor(other).game.you, false);
    assert.ok(W.LUDO.sameSide(st, host.viewFor(me).game.me, pi));
    act(host, other, { type: 'roll' }); assert.ok(host.engine.pending, 'the other player can’t roll');
    act(host, me, { type: 'roll' }); assert.equal(host.engine.pending, null);
  }
  await pendingFor(host, 0, 'roll');
  // helping: red is home, so on red's turn yellow is moved
  const helping = s => { home(s.players[0]); s.players[2].tokens[0] = { t: 3, h: -1 }; s.players[2].tokens[1] = { t: 9, h: -1 }; };
  st = setUp(host, helping); dice(W, 4); await pendingFor(host, 0, 'roll');
  act(host, 'h', { type: 'roll' }); await pendingFor(host, 0, 'pick');
  for (const [id, a] of [['g-Mom', { ti: 0, p: 2 }], ['h', { ti: 3, p: 2 }], ['h', { ti: 0, p: 0 }]]) { act(host, id, { type: 'pick', ...a }); assert.ok(host.engine.pending, 'ignored'); }
  act(host, 'h', { type: 'pick', ti: 1, p: 2 });
  await pendingFor(host, 1, 'roll'); assert.equal(st.players[2].tokens[1].t, 13); assert.equal(st.players[2].tokens[0].t, 3);
  assert.equal(host.viewFor('h').watching.length, 0);
  host.close();
});

test('room: someone who drops gets the short timer on either colour, and the computer’s pick helps the right one', async () => {
  const W = world({ instant: true }), host = room(W); dice(W, 1, 1, 1); host.handle('h', { t: 'start' });
  await pendingFor(host, 0, 'roll'); act(host, 'h', { type: 'roll' }); await pendingFor(host, 1, 'roll'); act(host, 'g-Mom', { type: 'roll' });
  await pendingFor(host, 2, 'roll'); act(host, 'h', { type: 'roll' }); await pendingFor(host, 3, 'roll');
  assert.equal(host.engine.timerTotal, 0);
  const mom = host.member('g-Mom'); mom.online = false; host.engine.presence('g-Mom'); assert.equal(host.engine.timerTotal, 8000); assert.ok(host.engine.until, 'blue is Mom’s too');
  mom.online = true; host.engine.presence('g-Mom'); assert.equal(host.engine.until, null, 'back again: no hurry');
  const g = host.engine.game; home(g.st.players[3]); g.st.players[1].tokens[2] = { t: 50, h: 3 }; g.st.players[1].tokens[0] = { t: 5, h: -1 };
  assert.equal(host.engine.auto({ pi: 3, phase: 'pick', moves: g.legalMoves(1, 2) }), 2, 'takes the green token home');
  host.close();
});

test('room: leaving hands both colours to a computer, also when the second one was being waited for', async () => {
  const W = world({ instant: true }), host = room(W, { teams: true }); dice(W, 1, 1, 1); host.handle('h', { t: 'start' });
  await pendingFor(host, 0, 'roll'); act(host, 'h', { type: 'roll' }); await pendingFor(host, 1, 'roll'); act(host, 'g-Mom', { type: 'roll' });
  await pendingFor(host, 2, 'roll'); act(host, 'h', { type: 'roll' }); await pendingFor(host, 3, 'roll');
  host.handle('g-Mom', { t: 'leave' });
  const st = host.engine.game.st;
  assert.deepEqual(clone(st.players.map(p => p.kind)), ['human', 'cpu', 'human', 'cpu']); assert.deepEqual(clone(st.players.map(p => p.name)), ['Akhil', 'Mom 🤖', 'Akhil', 'Mom 🤖']);
  assert.equal(st.log.filter(l => /left — a computer/.test(l)).length, 1);
  await pendingFor(host, 0, 'roll');   // blue was rolled for, and the game goes on
  home(st.players[1]); home(st.players[3]); st.turn = 1; host.engine.game.teamWon(1);
  assert.deepEqual(clone(host.result.ranking.map(r => [r.id, r.place, r.bot])), [['g-Mom', 1, true], ['h', 2, false]]);
  host.close();
});

test('room: results list each person once, for the sheet, the scoreboard and game night; then a rematch', async () => {
  const W = world({ instant: true }), events = [], host = room(W);
  host.onLocalEvent = e => events.push(e);
  host.handle('h', { t: 'night', op: 'on' }); host.handle('h', { t: 'night', op: 'toggle', game: 'megaludo' }); host.handle('h', { t: 'start' });
  assert.equal(host.phase, 'ludo'); await pendingFor(host, 0, 'roll');
  setUp(host, s => { home(s.players[0]); home(s.players[2]); s.players[2].tokens[0] = { t: 50, h: 4 }; s.players[0].kills = 1; s.players[2].kills = 2; }); dice(W, 1); await pendingFor(host, 0, 'roll');
  act(host, 'h', { type: 'roll' }); await until(() => host.result, 'the result');
  assert.deepEqual(clone(host.result.winners), [{ id: 'h', name: 'Akhil' }]); assert.equal(host.result.detail, 'all 8 tokens home · 3 captures');
  assert.deepEqual(clone(host.result.ranking.map(r => [r.id, r.place])), [['h', 1], ['g-Mom', 2]]);
  assert.deepEqual(clone(host.result.night.gain), { h: 3, 'g-Mom': 1 });
  assert.deepEqual(clone(host.winsView().table.map(e => [e.name, e.pts, e.games])), [['Akhil', 3, 1], ['Mom', 1, 1]]); assert.equal(host.winsView().board[0].n, 1);
  assert.deepEqual(events.filter(e => e.name === 'finish').map(e => [e.who, e.extra]), [['h', 1]]);
  host.close();

  const two = room(W); two.handle('h', { t: 'start' }); const a = two.engine.game.st; home(a.players[1]); home(a.players[3]); two.engine.game.teamWon(1);
  assert.equal(two.result.winners[0].id, 'g-Mom');
  two.handle('h', { t: 'rematch' }); assert.equal(two.result, null); assert.equal(two.engine.game.st.teams, true); assert.equal(two.engine.game.st.players.every(p => p.rank === 0), true);
  two.members.push(guest('Dad')); two.handle('h', { t: 'rematch' });   // a third player: one colour each
  assert.equal(two.phase, 'ludo'); assert.ok(!two.engine.game.st.teams); assert.equal(two.settings.ludoTeams, true, 'the choice is kept'); two.close();
});

test('room: a reloaded host gets the team game back, and old snapshots still open', async () => {
  const W = world({ instant: true }), host = room(W); host.handle('h', { t: 'start' }); await pendingFor(host, 0, 'roll');
  setUp(host, s => { home(s.players[0]); s.players[2].tokens[0] = { t: 3, h: -1 }; s.players[2].tokens[1] = { t: 9, h: -1 }; }); dice(W, 4); await pendingFor(host, 0, 'roll');
  act(host, 'h', { type: 'roll' }); await pendingFor(host, 0, 'pick');
  const snap = clone(host.snapshot()); host.stopGame();
  const back = new W.RoomHost({ id: 'h', name: 'Akhil' }, noop, snap); assert.equal(back.phase, 'ludo'); assert.equal(back.settings.ludoTeams, true);
  back.members[1].online = true; back.finishRecovery(); await pendingFor(back, 0, 'pick');
  assert.equal(back.engine.game.st.dice, 4); act(back, 'h', { type: 'pick', ti: 0, p: 2 }); await pendingFor(back, 1, 'roll');
  assert.equal(back.engine.game.st.players[2].tokens[0].t, 7); act(back, 'h', { type: 'roll' }); assert.ok(back.engine.pending); back.close();

  // saved by the version before teams: no setting and no teams field. With two players it stays a one-colour game.
  const plain = room(W, { teams: false }); plain.handle('h', { t: 'start' }); const old = clone(plain.snapshot()); plain.close(); delete old.settings.ludoTeams;
  const b = new W.RoomHost({ id: 'h', name: 'Akhil' }, noop, old); assert.equal(b.settings.ludoTeams, false); assert.ok(!b.engine.game.st.teams); assert.equal(b.engine.game.st.players[1].kind, 'none'); b.close();
});

/* ---------- 2 vs 2: four players, one colour each ---------- */
const four = (kind = 'cpu') => ['A', 'B', 'C', 'D'].map(n => ({ id: 'id' + n, name: n, kind }));
const pairGame = (W, more = {}, io = quiet()) => new W.LudoGame({ seats: four(more.kind), killRule: !!more.killRule, teams: true, pairs: true }, io);
const FAMILY = { guests: ['Mom', 'Dad', 'Sis'] };

test('2 vs 2: partners never capture each other, opponents do, one capture unlocks home for both, and names stay plain', async () => {
  const W = world({ instant: true }), g = pairGame(W, { killRule: true }), P = g.st.players;
  assert.equal(W.LUDO.duo(g.st), false); assert.equal(W.LUDO.duo(teamGame(W).st), true); assert.deepEqual([1, 2, 3, 4].filter(W.LUDO.canTeam), [2, 4]);
  P[0].tokens[0] = at(W, 0, 2); P[2].tokens[0] = at(W, 2, 4);
  assert.equal((await g.move(0, g.legalMoves(0, 2).find(m => m.ti === 0))).captured, ''); assert.equal(g.canEnterHome(2), false);
  P[0].tokens[0] = at(W, 0, 2); P[1].tokens[0] = at(W, 1, 4); P[3].tokens[0] = at(W, 3, 4);
  assert.equal((await g.move(0, g.legalMoves(0, 2).find(m => m.ti === 0))).captured, 'B & D');
  assert.equal(P[2].tokens[0].t >= 0, true); assert.equal(g.canEnterHome(2), true); assert.equal(g.canEnterHome(1), false);
});

test('2 vs 2: whole games between computers end with one winning pair', async () => {
  for (let k = 0; k < 12; k++) {
    const W = world({ instant: true }), g = pairGame(W, { killRule: k % 3 === 0 }); await g.run();
    const P = g.st.players, w = P.findIndex(p => p.rank === 1);
    assert.equal(g.st.over, true); assert.ok(W.LUDO.allHome(P[w]) && W.LUDO.allHome(P[w + 2])); assert.deepEqual(P.map(p => p.rank), w ? [2, 1, 2, 1] : [1, 2, 1, 2]);
  }
});

test('2 vs 2: the board results name both partners, one row per side', () => {
  const W = world(), g = pairGame(W), P = g.st.players; home(P[1]); home(P[3]); assert.equal(g.teamWon(3), true);
  assert.match(g.st.msg, /^D & B: all 8/);
  const html = W.LudoView.resultsHTML(g.st); assert.match(html, /B & D win!/); assert.equal(html.match(/class="lp /g).length, 2); assert.match(html, /<b>A & C<\/b>/);
});

test('2 vs 2 in a room: everyone has one colour, and only the player whose turn it is moves, also when helping', async () => {
  const W = world({ instant: true }), host = room(W, FAMILY); dice(W, 1); host.handle('h', { t: 'start' });
  assert.deepEqual(clone(host.engine.game.st.players.map(p => p.id)), ['h', 'g-Mom', 'g-Dad', 'g-Sis']); assert.equal(host.engine.game.st.pairs, true);
  await pendingFor(host, 0, 'roll'); act(host, 'g-Dad', { type: 'roll' }); assert.ok(host.engine.pending, 'the partner can’t roll for me'); assert.equal(host.viewFor('g-Dad').game.you, false); assert.equal(host.viewFor('g-Dad').game.me, 2);
  const st = setUp(host, s => { home(s.players[0]); s.players[2].tokens[0] = { t: 3, h: -1 }; s.players[2].tokens[1] = { t: 9, h: -1 }; }); dice(W, 4); await pendingFor(host, 0, 'roll');
  act(host, 'h', { type: 'roll' }); await pendingFor(host, 0, 'pick'); assert.match(st.msg, /^Akhil \(for Dad\)/);
  for (const [id, a] of [['g-Dad', { ti: 1, p: 2 }], ['h', { ti: 1, p: 0 }]]) { act(host, id, { type: 'pick', ...a }); assert.ok(host.engine.pending, 'ignored'); }
  act(host, 'h', { type: 'pick', ti: 1, p: 2 }); await pendingFor(host, 1, 'roll'); assert.equal(st.players[2].tokens[1].t, 13);
  host.handle('g-Sis', { t: 'leave' }); assert.deepEqual(clone(host.engine.game.st.players.map(p => p.kind)), ['human', 'human', 'human', 'cpu'], 'only the seat of the one who left');
  const snap = clone(host.snapshot()); host.stopGame();
  const back = new W.RoomHost({ id: 'h', name: 'Akhil' }, noop, snap); assert.equal(back.engine.game.st.pairs, true); back.close();
});

test('2 vs 2 in a room: both partners win, share the place and points and are cheered; off is the ordinary game', async () => {
  const W = world({ instant: true }), events = [], host = room(W, FAMILY); host.onLocalEvent = e => events.push(e); host.handle('h', { t: 'start' }); await pendingFor(host, 0, 'roll');
  setUp(host, s => { home(s.players[0]); home(s.players[2]); s.players[2].tokens[0] = { t: 50, h: 4 }; s.players[2].kills = 2; s.players[1].tokens[0] = { ...HOME }; }); dice(W, 1); await pendingFor(host, 0, 'roll');
  act(host, 'h', { type: 'roll' }); await until(() => host.result, 'the result');
  assert.deepEqual(clone(host.result.winners.map(w => w.id)), ['h', 'g-Dad']); assert.equal(host.result.detail, 'all 8 tokens home · 2 captures');
  assert.deepEqual(clone(host.result.ranking.map(r => [r.id, r.place, r.detail])), [['h', 1, '2 captures'], ['g-Dad', 1, '2 captures'], ['g-Mom', 2, '1 of 8 tokens home'], ['g-Sis', 2, '1 of 8 tokens home']]);
  const pts = Object.fromEntries(clone(host.winsView().table).map(e => [e.name, e.pts])); assert.equal(pts.Akhil, pts.Dad); assert.equal(pts.Mom, pts.Sis); assert.ok(pts.Akhil > pts.Mom);
  assert.deepEqual(clone(events.filter(e => e.name === 'finish').map(e => e.who)), [['h', 'g-Dad']]); host.close();
  const off = room(W, { ...FAMILY, teams: false }); off.handle('h', { t: 'start' }); assert.ok(!off.engine.game.st.teams && !('pairs' in off.engine.game.st)); off.close();
});
