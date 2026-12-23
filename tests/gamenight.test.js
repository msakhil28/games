// Game night: several games in a row, points added up, one overall winner. Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const noop = () => {};
function world() {
  const store = {}, localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  const stub = () => new Proxy(function () {}, { get: (_, k) => k === 'esc' ? (s => String(s)) : stub(), apply: () => stub() });
  const ctx = vm.createContext({
    console, JSON, Math, Date, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, localStorage, Promise, Set, Map, WeakMap, Symbol, Object, Array, Number,
    UI: { esc: s => String(s), card: () => '' }, Store: { fmt: n => '$' + n, onChange: noop, onBank: noop, s: { bank: 0, bots: [], botCount: 3 } },
    Sfx: new Proxy({}, { get: () => noop }), Net: {},
    document: { addEventListener: noop, body: { appendChild: noop }, querySelector: noop, getElementById: noop, createElement: () => ({ setAttribute: noop, remove: noop, isConnected: true, getContext: () => stub() }) },
    MutationObserver: class { observe() {} }, MouseEvent: class {}, addEventListener: noop, requestAnimationFrame: f => setTimeout(f, 16),
    Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [], changed: false }; } } },
  });
  const files = ['gamelog.js', 'scoreboard.js', 'poker.js', 'ludo.js', 'megaludo.js', 'business.js', 'catan.js', 'tambola.js', 'rummy.js', 'carrom.js', 'sequence.js', 'airhockey.js', 'foosball.js', 'lastcard.js', 'pool.js', 'mafia.js', 'mp-host.js', 'mp-poker.js', 'mp-blackjack.js', 'mp-games.js', 'mp-lastcard.js', 'mp-pool.js', 'mp-mafia.js'];
  vm.runInContext(files.map(read).join('\n;') + ';this.RoomHost = RoomHost;', ctx);
  return ctx;
}
const tick = ms => new Promise(r => setTimeout(r, ms));
const guest = (n, chips = 1000) => ({ id: 'g-' + n, name: n, chips, buyIn: chips, online: true, conn: { send() {}, close() {} }, lastSeen: Date.now() });
const clone = o => JSON.parse(JSON.stringify(o));

function newRoom(W, people = 3, bots = 0) {
  const host = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {});
  for (let i = 1; i < people; i++) host.members.push(guest(['Mom', 'Dad', 'Sis', 'Bro', 'Gran', 'Uncle', 'Aunt'][i - 1]));
  host.settings.bots = bots; host.syncBots();
  return host;
}
const night = (host, op, more = {}) => host.handle('h', { t: 'night', op, ...more });
function plan(host, games) {
  host.settings.game = games[0]; night(host, 'on');
  for (const g of games.slice(1)) night(host, 'toggle', { game: g });
}
// end the running board game with this order of ids (first = winner)
function finish(host, order, draw) {
  const e = host.engine, name = id => host.member(id).name;
  e.result = () => ({ winners: draw ? [] : [{ id: order[0], name: name(order[0]) }], draw, detail: '', ranking: order.map((id, i) => ({ id, name: name(id), place: draw ? 1 : i + 1 })) });
  host.update();
}
const bots = host => host.members.filter(m => m.bot).length;

test('three games in a row: points add up and the overall winner is crowned', () => {
  const W = world(), host = newRoom(W);
  plan(host, ['ludo', 'lastcard', 'rummy']);
  assert.deepEqual([...host.night.games], ['ludo', 'lastcard', 'rummy']);
  host.handle('h', { t: 'start' });
  assert.equal(host.phase, 'ludo');
  finish(host, ['g-Mom', 'h', 'g-Dad']);
  assert.deepEqual({ ...host.result.night.gain }, { 'g-Mom': 3, h: 2, 'g-Dad': 1 });
  assert.equal(host.viewFor('g-Dad').night.i, 1, 'guests see the progress');
  night(host, 'next'); assert.equal(host.phase, 'lastcard'); assert.equal(host.result, null);
  finish(host, ['h', 'g-Mom', 'g-Dad']);
  host.update(); assert.equal(host.night.played.length, 2, 'a game is only counted once');
  night(host, 'next'); assert.equal(host.phase, 'rummy');
  finish(host, ['h', 'g-Dad', 'g-Mom']);
  night(host, 'next');
  assert.equal(host.phase, 'lobby');
  assert.ok(host.result.final); assert.equal(host.result.title, 'Akhil wins the night!');
  assert.deepEqual(host.night.last.table.map(t => [t.name, t.pts, t.wins]), [['Akhil', 8, 2], ['Mom', 6, 1], ['Dad', 4, 0]].map(x => x));
  assert.equal(host.night.started, false); assert.equal(host.night.games.length, 3, 'the plan is kept for another night');
  assert.equal(host.winsView().table[0].pts, 8, 'the family scoreboard counts the same games once');
  host.handle('h', { t: 'start' }); assert.equal(host.phase, 'ludo'); assert.equal(host.result, null); assert.equal(host.nightTable()[0].pts, 0, 'a new night starts from zero');
  host.close();
});

test('level on points: more wins decides, and a full tie shares the crown', () => {
  const W = world(), host = newRoom(W, 2);
  plan(host, ['ludo', 'lastcard']); host.handle('h', { t: 'start' });
  finish(host, ['h', 'g-Mom']); night(host, 'next'); finish(host, ['g-Mom', 'h']); night(host, 'next');
  assert.equal(host.result.title, 'Akhil and Mom share the crown!'); assert.equal(host.result.winners.length, 2);
  const T = host.night.table = { a: { name: 'A', pts: 5, wins: 1 }, b: { name: 'B', pts: 5, wins: 0 } };
  const t = host.nightTable(); assert.deepEqual(t.filter(x => T[x.id]).map(x => [x.name, x.place]), [['A', 1], ['B', 2]]);
  host.close();
});

test('draws score nothing, computers never score, and the best person is crowned', () => {
  const W = world(), host = newRoom(W, 2, 1);
  plan(host, ['ludo', 'lastcard']); host.handle('h', { t: 'start' });
  const bot = host.members.find(m => m.bot).id;
  finish(host, [bot, 'h', 'g-Mom']);
  assert.deepEqual({ ...host.result.night.gain }, { h: 2, 'g-Mom': 1 });
  night(host, 'next'); finish(host, ['h', 'g-Mom'], true);
  assert.deepEqual({ ...host.result.night.gain }, {});
  night(host, 'next'); assert.equal(host.result.title, 'Akhil wins the night!'); assert.equal(host.night.last.table.length, 2);
  host.close();
});

test('computer players come and go so every game has the right number', () => {
  const W = world(), host = newRoom(W, 3, 0);
  plan(host, ['carrom', 'mafia', 'blackjack', 'ludo']); host.handle('h', { t: 'start' });
  assert.equal(host.phase, 'carrom'); assert.equal(bots(host), 1);
  finish(host, ['h', 'g-Mom', 'g-Dad']); night(host, 'next'); assert.equal(host.phase, 'mafia'); assert.equal(bots(host), 2);
  finish(host, ['h', 'g-Mom', 'g-Dad']); night(host, 'next'); assert.equal(host.phase, 'blackjack'); assert.equal(bots(host), 0);
  host.handle('h', { t: 'lobby' }); night(host, 'skip'); assert.equal(host.settings.game, 'ludo');
  host.handle('h', { t: 'start' }); assert.equal(host.phase, 'ludo'); assert.equal(bots(host), 0);
  host.stopGame(); host.close();
});

test('plans that cannot work are refused, and only the host is in charge', () => {
  const W = world(), host = newRoom(W, 6);
  host.settings.game = 'poker'; night(host, 'on'); host.handle('h', { t: 'start' });
  assert.equal(host.phase, 'lobby', 'one game is not a night');
  night(host, 'toggle', { game: 'ludo' }); host.handle('h', { t: 'start' }); assert.equal(host.phase, 'lobby', 'Ludo does not take 6 people');
  night(host, 'toggle', { game: 'nonsense' }); assert.equal(host.night.games.length, 2);
  host.handle('g-Mom', { t: 'night', op: 'toggle', game: 'ludo' }); assert.equal(host.night.games.length, 2);
  night(host, 'toggle', { game: 'ludo' }); night(host, 'toggle', { game: 'rummy' }); night(host, 'up', { game: 'rummy' });
  assert.deepEqual([...host.night.games], ['rummy', 'poker']);
  host.close();
});

test('someone joins and a later game no longer fits: it is skipped, the night goes on', () => {
  const W = world(), host = newRoom(W, 4);
  plan(host, ['lastcard', 'ludo', 'rummy']); host.handle('h', { t: 'start' });
  host.members.push(guest('Late')); finish(host, ['h', 'g-Mom', 'g-Dad', 'g-Sis']);
  night(host, 'next'); assert.equal(host.phase, 'rummy'); assert.equal(host.night.played[1].skipped, 'players');
  finish(host, ['g-Late', 'h', 'g-Mom', 'g-Dad', 'g-Sis']); night(host, 'next');
  assert.equal(host.night.last.table.find(t => t.name === 'Late').pts, 3);
  host.close();
});

test('back to the lobby mid-game does not count it; the night can be ended early', () => {
  const W = world(), host = newRoom(W, 2);
  plan(host, ['ludo', 'lastcard', 'rummy']); host.handle('h', { t: 'start' }); finish(host, ['h', 'g-Mom']); night(host, 'next');
  host.handle('h', { t: 'lobby' }); assert.equal(host.phase, 'lobby'); assert.equal(host.night.i, 1); assert.equal(host.settings.game, 'lastcard');
  host.handle('h', { t: 'settings', patch: { game: 'poker', lcTo: 200 } }); assert.equal(host.settings.game, 'lastcard'); assert.equal(host.settings.lcTo, 200);
  night(host, 'end'); assert.equal(host.result.title, 'Akhil wins the night!'); assert.equal(host.result.detail, '1 game');
  night(host, 'off'); assert.equal(host.night, null); assert.equal(host.result, null);
  plan(host, ['ludo', 'rummy']); host.handle('h', { t: 'start' }); night(host, 'end');
  assert.equal(host.result, null, 'nothing was finished, so nobody is crowned'); assert.equal(host.phase, 'lobby');
  host.close();
});

test('Poker in a game night: level start, ends after the set hands, placed by what was won in it', () => {
  const W = world(), host = newRoom(W);
  host.member('g-Mom').chips = 3000;   // up 2000 from before
  plan(host, ['poker', 'ludo']); night(host, 'hands', { n: 5 }); night(host, 'hands', { n: 7 }); assert.equal(host.night.hands, 5);
  host.handle('h', { t: 'start' });
  const m = id => host.member(id), e = host.engine;
  assert.deepEqual(host.members.map(x => x.chips), [1000, 1000, 1000]);
  assert.equal(m('g-Mom').chips - m('g-Mom').buyIn, 2000, 'what she had won before is not lost');
  e.handNo = 4; e.phase = 'over'; assert.equal(host.handDone(), false);
  m('g-Dad').chips = 1500; m('g-Mom').chips = 700; m('h').chips = 800;
  host.handle('h', { t: 'chips', id: 'g-Mom', amount: 5000 });   // a top-up is not a win
  e.handNo = 5; assert.equal(host.handDone(), true);
  assert.deepEqual(host.result.ranking.map(r => [r.name, r.place, r.detail]), [['Dad', 1, 'won $500'], ['Akhil', 2, 'lost $200'], ['Mom', 3, 'lost $300']]);
  assert.equal(host.night.i, 1); assert.equal(host.handDone(), false, 'only once');
  night(host, 'next'); assert.equal(host.phase, 'ludo'); assert.equal(host.night.played.length, 1);
  host.stopGame(); host.close();
});

test('finishing Poker / Blackjack early hands back the bets exactly once', () => {
  for (const g of ['poker', 'blackjack']) {
    const W = world(), host = newRoom(W, 2);
    plan(host, [g, 'ludo']); host.handle('h', { t: 'start' });
    const e = host.engine, me = host.member('h');
    if (g === 'poker') { e.handNo = 3; e.phase = 'play'; e.seats = [{ id: 'h', m: me, total: 300, bet: 0 }]; me.chips = 700; }
    else { e.roundNo = 3; e.phase = 'play'; e.players = [{ id: 'h', m: me, bet: 300, hands: [{ bet: 300, cards: [] }] }]; me.chips = 700; }
    assert.equal(host.sessionCount(), 2);
    night(host, 'finish'); assert.equal(me.chips, 1000, g); assert.ok(host.result.draw, 'nobody won anything');
    night(host, 'next'); assert.equal(me.chips, 1000, g); assert.equal(host.phase, 'ludo');
    host.stopGame(); host.close();
  }
});

test('Poker does not wait forever when everyone else is broke', () => {
  const W = world(), host = newRoom(W, 2);
  plan(host, ['poker', 'ludo']); host.handle('h', { t: 'start' });
  host.engine.handNo = 2; host.engine.phase = 'waiting'; assert.equal(host.handStuck(), false);
  host.member('h').chips = 2000; host.member('g-Mom').chips = 0; assert.equal(host.handStuck(), true);
  assert.equal(host.result.winners[0].name, 'Akhil'); host.stopGame(); host.close();
});

test('the night survives a reload: during a game, between games, and after the crowning', async () => {
  const W = world(), host = newRoom(W, 2);
  plan(host, ['ludo', 'mafia', 'rummy']); host.handle('h', { t: 'start' }); finish(host, ['h', 'g-Mom']);
  const load = snap => { const b = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {}, clone(snap)); b.members.forEach(m => { if (!m.bot && !m.host) { m.online = true; m.conn = { send() {}, close() {} }; } }); return b; };
  const a = load(host.snapshot()); assert.equal(a.phase, 'lobby'); assert.equal(a.settings.game, 'mafia'); assert.equal(bots(a), 3); assert.equal(a.nightTable()[0].pts, 3);
  a.handle('h', { t: 'start' }); assert.equal(a.phase, 'mafia'); a.members.push(guest('Late'));   // someone watches: the running game keeps its computers
  const b = load(a.snapshot()); assert.equal(b.phase, 'mafia'); assert.equal(bots(b), 3); b.armRecovery(); b.finishRecovery();
  finish(b, ['g-Mom', 'h']); night(b, 'next'); finish(b, ['h', 'g-Mom']); night(b, 'next');
  const c = load(b.snapshot()); assert.deepEqual([...c.night.last.names], ['Akhil']); assert.equal(c.night.started, false);
  const old = clone(host.snapshot()); delete old.night; assert.equal(load(old).night, null, 'a room saved by an older copy');
  [host, a, b].forEach(x => x.stopGame()); [host, a, b, c].forEach(x => x.close());
});

test('real Poker and Blackjack engines stop after the set number of hands', async () => {
  const W = world(), run = g => { const host = newRoom(W, 2); host.settings.handPause = 0.01; plan(host, [g, 'ludo']); host.night.hands = 1; host.handle('h', { t: 'start' }); return host; };
  const p = run('poker'), t = setInterval(() => ['h', 'g-Mom'].forEach(id => p.handle(id, { t: 'act', a: { type: 'fold' } })), 40);
  const b = run('blackjack'), u = setInterval(() => ['h', 'g-Mom'].forEach(id => { b.handle(id, { t: 'act', a: { type: 'bet', amount: 10 } }); b.handle(id, { t: 'act', a: { type: 'stand' } }); }), 60);
  for (let i = 0; i < 250 && !(p.result && b.result); i++) await tick(80);
  clearInterval(t); clearInterval(u);
  assert.ok(p.result, 'poker ended'); assert.equal(p.result.detail, '1 hand'); assert.equal(p.members.reduce((s, m) => s + m.chips, 0), 2000);
  assert.ok(b.result, 'blackjack ended'); assert.equal(b.result.detail, '1 round');
  const no = p.engine.handNo; await tick(1500); assert.equal(p.engine.handNo, no, 'no more hands are dealt');
  p.stopGame(); b.stopGame(); p.close(); b.close();
});
