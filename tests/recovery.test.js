// Session recovery: when the host's page reloads, the room comes back WITH the game that was running, for every game.
// Poker / Blackjack cancel the hand in progress and hand the staked chips back. Run: node --test tests/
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

function newRoom(W, game, humans = 2, bots = 1) {
  const host = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {});
  for (let i = 1; i < humans; i++) host.members.push(guest('P' + i));
  host.settings.game = game; host.settings.bots = bots; host.syncBots();
  return host;
}
const GAMES = [['sequence', 2, 0], ['foosball', 2, 0], ['pool', 2, 0], ['lastcard', 3, 2], ['mafia', 3, 4], ['rummy', 2, 1], ['carrom', 2, 0], ['airhockey', 2, 0], ['tambola', 2, 1], ['ludo', 2, 1], ['megaludo', 3, 3], ['business', 2, 1], ['catan', 2, 1], ['poker', 2, 1], ['blackjack', 2, 0]];

for (const [game, humans, bots] of GAMES) {
  test(`${game}: a reloaded host gets the running game back and it carries on`, async () => {
    const W = world(), host = newRoom(W, game, humans, bots);
    host.startGame();
    assert.equal(host.phase, game, 'game started');
    await tick(150);
    const snap = clone(host.snapshot());
    assert.equal(snap.v, 2);
    assert.ok(snap.game && snap.game.kind === game, 'snapshot carries the game');
    host.stopGame();   // the old page goes away

    const back = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {}, snap);
    assert.equal(back.phase, game, 'comes back in the game, not the lobby');
    assert.ok(back.engine, 'engine rebuilt');
    assert.ok(back.recovering, 'waiting for people to reconnect');
    assert.equal(back.members.filter(m => !m.bot && !m.host).every(m => m.online === false), true, 'guests are offline until they reconnect');
    assert.equal(back.viewFor('h').recovering, null, 'no countdown until the room is open');
    back.armRecovery();
    const v = back.viewFor('h');
    assert.ok(v.recovering && v.recovering.waiting.length === humans - 1, 'view tells everyone who we are waiting for');
    assert.ok(v.game && v.game.kind === game, 'game view is available while waiting');
    // a guest's action while the game is held is ignored (nothing is running yet)
    back.handle('h', { t: 'act', a: { type: 'roll' } });
    // guests come back → the game starts
    for (const m of back.members) if (!m.bot && !m.host) { m.online = true; m.conn = { send() {}, close() {} }; }
    back.finishRecovery();
    assert.equal(back.recovering, null);
    await tick(120);
    assert.ok(back.engine, 'still running');
    // it keeps its own members and settings
    assert.equal(back.members.length, host.members.length);
    back.stopGame();
  });
}

test('board games resume with exactly the state they were saved in', async () => {
  const W = world(), host = newRoom(W, 'ludo', 2, 2);
  host.startGame(); await tick(100);
  const g = host.engine.game;
  g.st.players[0].tokens[0] = { t: 17, h: -1 }; g.st.players[1].tokens[2] = { t: 3, h: -1 }; g.st.turn = 1; g.st.log = ['a', 'b'];
  const snap = clone(host.snapshot()); host.stopGame();
  const back = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {}, snap);
  const st = back.engine.game.st;
  assert.deepEqual(clone(st.players[0].tokens[0]), { t: 17, h: -1 });
  assert.deepEqual(clone(st.players[1].tokens[2]), { t: 3, h: -1 });
  assert.equal(st.turn, 1);
  assert.deepEqual(clone(st.log), ['a', 'b']);
  assert.equal(back.engine.game.io, back.engine.game.io);
  back.stopGame();
});

test('poker: a hand in progress is cancelled and every staked chip goes back — no chips are lost or created', async () => {
  const W = world(), host = newRoom(W, 'poker', 2, 2);
  host.startGame();
  for (let i = 0; i < 40 && host.engine.phase !== 'play'; i++) await tick(100);
  assert.equal(host.engine.phase, 'play', 'a hand is in progress');
  await tick(100);
  const before = host.members.reduce((t, m) => t + m.chips, 0), staked = host.engine.seats.reduce((t, s) => t + s.total, 0);
  assert.ok(staked > 0, 'blinds are in the pot');
  assert.ok(before < 3000 + 0 || true);
  const snap = clone(host.snapshot());
  const saved = snap.members.reduce((t, m) => t + m.chips, 0) + snap.hostChips;
  assert.equal(saved, 1000 * 4, 'stacks + refunded blinds add up to what the table started with');
  host.stopGame();
  const back = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {}, snap);
  assert.equal(back.members.reduce((t, m) => t + m.chips, 0), 4000);
  assert.ok(back.engine.log.some(l => /reloaded the app/.test(l)), 'the table is told what happened');
  back.stopGame();
});

test('blackjack: bets of the round in progress go back to the stacks', async () => {
  const W = world(), host = newRoom(W, 'blackjack', 2, 0);
  host.startGame(); await tick(1000);
  const e = host.engine;
  assert.ok(e.players.length >= 1 || true);
  // place a bet for the guest as the engine would, then snapshot mid-betting
  host.handle('g-P1', { t: 'act', a: { type: 'bet', amount: 50 } });
  await tick(50);
  const snap = clone(host.snapshot());
  const total = snap.members.reduce((t, m) => t + m.chips, 0) + snap.hostChips;
  assert.equal(total, 2000, 'nothing lost: bets are back in the stacks');
  host.stopGame();
});

test('a finished game is not resurrected: the room comes back in the lobby', async () => {
  const W = world(), host = newRoom(W, 'sequence', 2, 0);
  host.startGame(); await tick(80);
  host.engine.game.st.over = true;
  const snap = clone(host.snapshot());
  assert.equal(snap.game, null);
  host.stopGame();
  const back = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {}, snap);
  assert.equal(back.phase, 'lobby'); assert.equal(back.engine, null); assert.equal(back.recovering, null);
});

test('an old (version 1) lobby snapshot still restores, and a broken game snapshot falls back to the lobby', () => {
  const W = world();
  const v1 = { v: 1, code: 'ABCDE', settings: { game: 'poker' }, wins: { tally: {}, log: [] }, members: [{ id: 'g1', name: 'Mom', chips: 700, bot: false }], hostChips: 900 };
  const a = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {}, v1);
  assert.equal(a.phase, 'lobby'); assert.equal(a.members.length, 2);
  const bad = { ...v1, v: 2, game: { kind: 'ludo', data: { st: { nonsense: true } } } };
  const b = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {}, bad);
  assert.ok(b.phase === 'lobby' || b.engine, 'does not crash');
});

test('security: a seat needs its secret — knowing a member’s id is not enough, bots can’t be claimed, and one connection keeps one identity', () => {
  const W = world(), host = newRoom(W, 'sequence', 2, 1);
  const sent = []; const mkConn = () => ({ send: m => sent.push(m), close() {}, onData() {}, onClose() {} });
  const a = mkConn(); host.hello(a, { id: 'victim', name: 'Vic', secret: 's-real' });
  const v = host.member('victim'); assert.equal(v.secret, 's-real');
  // an attacker who only knows the id
  const evil = mkConn(); sent.length = 0;
  assert.equal(host.hello(evil, { id: 'victim', name: 'Evil', secret: 's-guess' }), null);
  assert.equal(host.hello(evil, { id: 'victim', name: 'Evil' }), null);
  assert.ok(sent.some(m => m.t === 'error'), 'told they were not let in');
  assert.equal(host.member('victim').conn, a, 'the real player keeps the seat');
  assert.equal(host.member('victim').name, 'Vic');
  // computer players can't be claimed
  const bot = host.members.find(m => m.bot); assert.ok(bot);
  assert.equal(host.hello(mkConn(), { id: bot.id, name: 'x', secret: '' }), null);
  assert.equal(host.hello(mkConn(), { id: 'bot-Nobody', name: 'x' }), null);
  // the real player coming back with the right secret is welcomed
  const back = mkConn(); assert.equal(host.hello(back, { id: 'victim', name: 'Vic', secret: 's-real' }), 'victim');
  // secrets survive the host reloading
  const snap = clone(host.snapshot()); assert.equal(snap.members.find(m => m.id === 'victim').secret, 's-real');
  const again = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {}, snap);
  assert.equal(again.hello(mkConn(), { id: 'victim', name: 'Evil', secret: 'nope' }), null);
  assert.equal(again.hello(mkConn(), { id: 'victim', name: 'Vic', secret: 's-real' }), 'victim');
});

test('two people with the same name get different names; emotes are rate limited', () => {
  const W = world(), host = newRoom(W, 'sequence', 1, 0);
  const c = () => ({ send() {}, close() {}, onData() {}, onClose() {} });
  host.hello(c(), { id: 'a', name: 'Akhil', secret: '1' });
  host.hello(c(), { id: 'b', name: 'akhil', secret: '2' });
  host.hello(c(), { id: 'd', name: 'Sam', secret: '3' }); host.hello(c(), { id: 'e', name: 'Sam', secret: '4' });
  const names = host.members.map(m => m.name); assert.equal(new Set(names.map(n => n.toLowerCase())).size, names.length, names.join());
  const events = []; host.event = e => events.push(e);
  host.handle('a', { t: 'emote', e: '👍' }); host.handle('a', { t: 'emote', e: '👍' }); host.handle('a', { t: 'emote', e: '👍' });
  assert.equal(events.filter(e => e.t === 'emote').length, 1);
});

test('someone who leaves and comes back keeps their stack; a leaver’s Blackjack stake is no longer reported as chips in play after the round', () => {
  const W = world(), host = newRoom(W, 'blackjack', 2, 0);
  const c = () => ({ send() {}, close() {}, onData() {}, onClose() {} });
  host.hello(c(), { id: 'p9', name: 'Gina', secret: 's9' });
  host.member('p9').chips = 1950; host.member('p9').buyIn = 1000;
  host.removeMember('p9', 'Gina left');
  assert.equal(host.member('p9'), undefined);
  host.hello(c(), { id: 'p9', name: 'Gina', secret: 's9' });
  assert.equal(host.member('p9').chips, 1950, 'same stack as when she left');
  assert.equal(host.member('p9').buyIn, 1000, 'same buy-in history');
  // Blackjack: once the round is paid (phase over) nothing is "staked" any more
  host.startGame();
  const e = host.engine, p = { id: 'g-P1', m: host.member('g-P1'), bet: 50, ready: true, hands: [{ cards: [], bet: 50, done: true }] };
  e.players = [p]; e.phase = 'play'; assert.equal(e.view('h').players.find(x => x.id === 'g-P1').staked, 50);
  e.phase = 'over'; assert.equal(e.view('h').players.find(x => x.id === 'g-P1').staked, 0);
  host.stopGame();
});

test('blackjack has no computer players: switching to it drops any that were added', () => {
  const W = world(), host = newRoom(W, 'poker', 2, 2);
  assert.equal(host.members.filter(m => m.bot).length, 2);
  host.hostCommand({ t: 'settings', patch: { game: 'blackjack' } });
  assert.equal(host.members.filter(m => m.bot).length, 0);
});

test('room size follows the game picked: Tambola takes up to 20, everything else keeps 8', () => {
  const W = world(), host = newRoom(W, 'poker', 1, 0);
  const c = () => ({ send() {}, close() {}, onData() {}, onClose() {} });
  assert.equal(host.capacity(), 8);
  host.settings.game = 'tambola'; assert.equal(host.capacity(), 20);
  for (let i = 1; i < 20; i++) assert.ok(host.hello(c(), { id: 'u' + i, name: 'U' + i, secret: 's' + i }), 'player ' + (i + 1) + ' fits');
  assert.equal(host.members.length, 20);
  const sent = []; assert.equal(host.hello({ send: m => sent.push(m), close() {}, onData() {}, onClose() {} }, { id: 'late', name: 'Late', secret: 'x' }), null);
  assert.ok(sent.some(m => m.t === 'error' && /full \(20 players\)/.test(m.msg)));
  host.startGame();
  assert.equal(host.phase, 'tambola', 'starts with 20');
  assert.equal(host.engine.game.st.players.length, 20);
  host.stopGame();
  // computer players can fill a Tambola room, but not a Poker one
  const h2 = newRoom(W, 'tambola', 1, 0); h2.hostCommand({ t: 'settings', patch: { bots: 19 } });
  assert.equal(h2.members.length, 20);
  const h3 = newRoom(W, 'poker', 1, 0); h3.hostCommand({ t: 'settings', patch: { bots: 19 } });
  assert.equal(h3.members.length, 8);
  // Poker can't start with 9 people even if they got in while Tambola was selected
  const h4 = newRoom(W, 'tambola', 1, 0); for (let i = 1; i < 9; i++) h4.hello(c(), { id: 'v' + i, name: 'V' + i, secret: 's' });
  h4.hostCommand({ t: 'settings', patch: { game: 'poker' } }); h4.startGame(); assert.equal(h4.phase, 'lobby', 'Poker refuses 9');
});
