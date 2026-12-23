// Pure logic behind the join / rejoin / lobby work: game player limits and fit, remembered-room expiry, retry backoff.
// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const host = vm.createContext({ console });
vm.runInContext(read('mp-host.js') + ';this.GAME_LIMITS = GAME_LIMITS; this.gameFit = gameFit;', host);
const { GAME_LIMITS, gameFit } = host;

const net = vm.createContext({ console, location: { search: '' }, URLSearchParams, BroadcastChannel: function () {} });
vm.runInContext(read('net.js') + ';this.RoomMemory = RoomMemory; this.RoomRetry = RoomRetry;', net);
const { RoomMemory, RoomRetry } = net;

const fakeStore = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };

test('every lobby game has a limit entry with a name', () => {
  for (const g of ['poker', 'blackjack', 'ludo', 'business', 'catan', 'tambola', 'rummy', 'carrom', 'sequence', 'airhockey', 'foosball', 'lastcard', 'pool', 'mafia']) assert.ok(GAME_LIMITS[g] && GAME_LIMITS[g].name, g);
});

test('player ranges and fit', () => {
  assert.equal(gameFit('poker', 1).ok, false);
  assert.equal(gameFit('poker', 2).ok, true);
  assert.equal(gameFit('poker', 8).ok, true);
  assert.equal(gameFit('poker', 8).range, '2–8');
  assert.equal(gameFit('blackjack', 1).ok, true);
  assert.equal(gameFit('blackjack', 1).range, '1–8');
  assert.equal(gameFit('ludo', 5).ok, false);
  assert.equal(gameFit('ludo', 5).reason, 'Takes up to 4 players – you have 5');
  assert.equal(gameFit('poker', 1).reason, 'Needs at least 2 players – you have 1');
  assert.equal(gameFit('business', 6).ok, true);
  assert.equal(gameFit('business', 7).ok, false);
  assert.equal(gameFit('tambola', 8).ok, true);
  assert.equal(gameFit('rummy', 7).ok, false);
  assert.equal(gameFit('catan', 4).ok, true);
});

test('carrom takes exactly 2 or 4, sequence 2, 3, 4 or 6', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(n => gameFit('carrom', n).ok), [false, true, false, true, false]);
  assert.equal(gameFit('carrom', 3).reason, 'Needs 2 or 4 players – you have 3');
  assert.equal(gameFit('carrom', 3).range, '2 or 4');
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(n => gameFit('sequence', n).ok), [false, true, true, true, false, true, false]);
  assert.equal(gameFit('sequence', 5).reason, 'Needs 2, 3, 4 or 6 players – you have 5');
});

test('fit follows edits to the shared table (other agents change limits there)', () => {
  const old = GAME_LIMITS.catan.max;
  GAME_LIMITS.catan.max = 6;
  assert.equal(gameFit('catan', 6).ok, true);
  assert.equal(gameFit('catan', 6).range, '2–6');
  GAME_LIMITS.catan.max = old;
});

test('remembered room: saved, loaded, expires after 6 hours, cleared', () => {
  const s = fakeStore(), t0 = 1_000_000_000_000;
  assert.equal(RoomMemory.load(s, t0), null);
  RoomMemory.save(s, 'ABCDE', 'Sam', t0);
  assert.deepEqual({ ...RoomMemory.load(s, t0 + 3600e3) }, { code: 'ABCDE', name: 'Sam', at: t0 });
  assert.ok(RoomMemory.load(s, t0 + 5.9 * 3600e3));
  assert.equal(RoomMemory.load(s, t0 + 6 * 3600e3 + 1), null);
  assert.equal(s.getItem(RoomMemory.KEY), null, 'an expired entry is removed');
  RoomMemory.save(s, 'ABCDE', 'Sam', t0);
  RoomMemory.clear(s);
  assert.equal(RoomMemory.load(s, t0), null);
});

test('remembered room ignores junk', () => {
  const s = fakeStore();
  s.setItem(RoomMemory.KEY, 'not json');
  assert.equal(RoomMemory.load(s), null);
  s.setItem(RoomMemory.KEY, JSON.stringify({ code: 'abc', at: Date.now() }));
  assert.equal(RoomMemory.load(s), null, 'bad code');
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(RoomMemory.load(broken), null);
  assert.doesNotThrow(() => RoomMemory.save(broken, 'ABCDE', 'x'));
});

test('retry window is about ten minutes with gentle backoff', () => {
  assert.equal(RoomRetry.WINDOW, 10 * 60 * 1000);
  assert.equal(RoomRetry.delay(1), 500);
  assert.equal(RoomRetry.delay(2), 3000);
  assert.ok(RoomRetry.delay(20) > RoomRetry.delay(5));
  assert.ok(RoomRetry.delay(100) >= RoomRetry.delay(20));
  let t = 0, n = 0; while (t < RoomRetry.WINDOW) t += RoomRetry.delay(++n);
  assert.ok(n > 40 && n < 120, 'attempts in the window: ' + n);
});

test('elapsed time reads naturally', () => {
  assert.equal(RoomRetry.since(0), '0s');
  assert.equal(RoomRetry.since(45000), '45s');
  assert.equal(RoomRetry.since(80000), '1m 20s');
  assert.equal(RoomRetry.since(360000), '6m');
});
