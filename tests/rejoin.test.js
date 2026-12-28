// Coming back to a room: people switch to another app mid-game and return, on a guest's phone or on the host's.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const noop = () => {};
// a world whose clock and timers are driven by hand, so a phone can be put to sleep
function world() {
  let now = 1e12, seq = 0; const timers = new Map();
  const add = (f, ms, every) => { timers.set(++seq, { at: now + (ms || 0), f, every }); return seq; }, del = id => { timers.delete(id); };
  class FakeDate extends Date { static now() { return now; } }
  const stub = () => new Proxy(function () {}, { get: (_, k) => k === 'esc' ? String : stub(), apply: () => stub() });
  const ctx = vm.createContext({
    console, JSON, Math, Date: FakeDate, setTimeout: (f, ms) => add(f, ms), clearTimeout: del, setInterval: (f, ms) => add(f, ms, ms), clearInterval: del, queueMicrotask, Promise, Set, Map, WeakMap, Symbol, Object, Array, Number,
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    UI: { esc: String, card: () => '' }, Store: { fmt: n => '$' + n, onChange: noop, onBank: noop, s: { bank: 0, bots: [], botCount: 3 } },
    Sfx: new Proxy({}, { get: () => noop }), Net: {}, MutationObserver: class { observe() {} }, MouseEvent: class {}, addEventListener: noop, requestAnimationFrame: noop,
    document: { addEventListener: noop, body: { appendChild: noop }, querySelector: noop, getElementById: noop, createElement: () => ({ setAttribute: noop, remove: noop, getContext: () => stub() }) },
    Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [], changed: false }; } } },
  });
  const files = ['gamelog.js', 'scoreboard.js', 'poker.js', 'ludo.js', 'megaludo.js', 'business.js', 'catan.js', 'tambola.js', 'rummy.js', 'carrom.js', 'sequence.js', 'airhockey.js', 'foosball.js', 'lastcard.js', 'pool.js', 'mafia.js', 'mp-host.js', 'mp-poker.js', 'mp-blackjack.js', 'mp-games.js', 'mp-lastcard.js', 'mp-pool.js', 'mp-mafia.js'];
  vm.runInContext(files.map(read).join('\n;') + ';this.RoomHost = RoomHost;', ctx);
  const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  ctx.flush = flush;
  ctx.run = async ms => { const end = now + ms; for (;;) { await flush(); let id = 0, t = null; for (const [k, v] of timers) if (v.at <= end && (!t || v.at < t.at)) { id = k; t = v; } if (!t) break; now = Math.max(now, t.at); if (t.every) t.at = now + t.every; else timers.delete(id); t.f(); } now = end; await flush(); };
  ctx.sleep = async ms => { now += ms; await ctx.run(0); };   // the phone was frozen: time jumped, and everything overdue goes off at once
  return ctx;
}
const phone = () => { const c = { sent: [], open: true, send(o) { c.sent.push(o); }, onData(f) { c.say = f; }, onClose(f) { c.lost = f; }, close() { if (c.open) { c.open = false; c.lost?.(); } } }; return c; };
const join = (host, id) => { const c = phone(); host.accept(c); c.say({ t: 'hello', id, name: id, secret: 's' + id, proto: 1 }); return c; };
async function room(game, { timer = 0 } = {}) {
  const W = world(); let refreshed = 0;
  W.Net.host = async (_, want) => ({ code: want || 'ABCDE', close: noop, refresh: () => { refreshed++; } });
  const host = new W.RoomHost({ id: 'h', name: 'Host' }, noop); await host.open();
  const c = join(host, 'g'); host.settings.game = game; host.settings.timer = timer;
  host.startGame(); await W.run(10);
  return { W, host, c, refreshed: () => refreshed };
}
const beat = async (W, c, ms) => { for (let t = 0; t < ms; t += 2000) { await W.run(2000); c.say({ t: 'pong' }); } };
// Ludo: make it the guest's turn to roll
async function guestTurn(o) { const { host, W } = o; o.seat = host.engine.seatOf('g'); o.seatTurn = () => host.engine.pending?.pi === o.seat; host.engine.game.st.turn = o.seat; host.engine.stop(); host.engine.game.run(); await W.run(10); assert.ok(o.seatTurn()); return o; }
const rolls = o => o.host.engine.game.st.rollNo || 0;

test('a guest who drops has 30 seconds to come back before a move is made for them, then 8 seconds a turn', async () => {
  const o = await guestTurn(await room('ludo')), { W, host, c } = o;
  c.close(); await W.run(29000);
  assert.equal(rolls(o), 0, 'still their turn');
  await W.run(3000); assert.equal(rolls(o), 1, 'then it is played for them');
  assert.equal(host.awayMs('g'), 8000);
});

test('a guest who is back in time keeps the turn, and no countdown is left running', async () => {
  const o = await guestTurn(await room('ludo')), { W, host, c } = o;
  c.close(); await W.run(20000);
  const c2 = join(host, 'g'); await W.run(10);
  assert.ok(c2.sent.some(m => m.t === 'welcome')); assert.ok(c2.sent.some(m => m.t === 'state' && m.s.game.you), 'gets the table, with the turn');
  await beat(W, c2, 60000);
  assert.equal(rolls(o), 0); assert.ok(o.seatTurn());
  c2.say({ t: 'act', a: { type: 'roll' } }); await W.run(1000); assert.equal(rolls(o), 1);
});

test('blackjack: coming back in time with the turn clock off stops the countdown', async () => {
  const { W, host, c } = await room('blackjack'); const e = host.engine;
  let done = null; e.pending = { id: 'g', res: a => { done = a; }, timer: null };
  c.close(); assert.ok(e.turnUntil);
  const c2 = join(host, 'g'); assert.equal(e.turnUntil, null);
  await beat(W, c2, 40000); assert.equal(done, null, 'nobody stands for them');
});

test('host asleep past the turn clock: the turn starts over, it is not played for someone who could not reach the table', async () => {
  const o = await guestTurn(await room('ludo', { timer: 30 })), { W, host } = o;
  await W.sleep(60000);
  assert.equal(rolls(o), 0); assert.ok(host.engine.until, 'a fresh clock');
  const c2 = join(host, 'g'); await beat(W, c2, 20000); assert.equal(rolls(o), 0);
});

test('host asleep: phones that are still connected are not thrown out, phones that stay silent are', async () => {
  const { W, host, c } = await room('ludo');
  await beat(W, c, 6000);
  await W.sleep(20000); assert.ok(host.member('g').online, 'given a moment to answer');
  c.say({ t: 'pong' }); await beat(W, c, 20000); assert.ok(host.member('g').online && c.open);
  await W.sleep(20000); await W.run(12000); assert.equal(host.member('g').online, false);
});

test('host back from another app: a longer absence renews the line to the room service, a glance does not', async () => {
  const { host, refreshed } = await room('ludo');
  host.woke(3000); assert.equal(refreshed(), 0); host.woke(45000); assert.equal(refreshed(), 1);
});

test('sync: a returning phone gets an answer and the current table straight away', async () => {
  const { W, c } = await room('ludo'); c.sent.length = 0;
  c.say({ t: 'sync' }); await W.flush(); assert.deepEqual(c.sent.slice(0, 2).map(m => m.t), ['ping', 'state']);
});

test('the key that holds the room code survives a reload', async () => {
  const { W, host } = await room('ludo'); const snap = JSON.parse(JSON.stringify(host.snapshot()));
  assert.ok(snap.key.length >= 16);
  let got = null; W.Net.host = async (_, want, __, key) => { got = { want, key }; return { code: want, close: noop }; };
  const back = new W.RoomHost({ id: 'h', name: 'Host' }, noop, snap); await back.open();
  assert.deepEqual(got, { want: 'ABCDE', key: snap.key }); assert.ok(!JSON.stringify(back.viewFor('g')).includes(snap.key), 'never sent to guests');
});
