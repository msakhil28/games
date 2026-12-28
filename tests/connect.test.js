// Pure logic behind the join / rejoin / lobby work: game player limits and fit, remembered-room expiry, retry backoff.
// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const host = vm.createContext({ console });
vm.runInContext(read('mp-host.js') + ';this.GAME_LIMITS = GAME_LIMITS; this.gameFit = gameFit;', host);
const { GAME_LIMITS, gameFit } = host;

const net = vm.createContext({ console, location: { search: '' }, crypto: require('node:crypto').webcrypto, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, URLSearchParams, BroadcastChannel: function () {} });
vm.runInContext(read('net.js') + ';this.RoomMemory = RoomMemory; this.RoomRetry = RoomRetry; this.Ice = Ice; this.iceTrace = iceTrace;', net);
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
  assert.equal(RoomRetry.delay(2), 1000, 'quick at first: the host may just be reloading');
  assert.equal(RoomRetry.delay(5), 3000);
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

test('relay list: Metered (a plain list) and Cloudflare ({ iceServers }) answers are both understood; useless entries are dropped', () => {
  const p = x => JSON.parse(JSON.stringify(net.Ice.parse(x)));
  assert.deepEqual(p([{ urls: 'stun:a:80' }, { urls: 'turns:b:443?transport=tcp', username: 'u', credential: 'c' }]), [{ urls: ['stun:a:80'] }, { urls: ['turns:b:443?transport=tcp'], username: 'u', credential: 'c' }]);
  assert.deepEqual(p({ iceServers: { urls: ['turn:c:53?transport=udp', 'turn:c:3478'], username: 'u', credential: 'c' } }), [{ urls: ['turn:c:3478'], username: 'u', credential: 'c' }]);
  assert.deepEqual(p({ error: 'no' }), []); assert.deepEqual(p(null), []);
  assert.ok(net.Ice.config.iceServers.some(s => [].concat(s.urls).some(u => /^stun:/.test(u))) && net.Ice.config.iceServers.some(s => [].concat(s.urls).some(u => /^turns?:.*tcp/.test(u))), 'STUN and a TCP relay are there without any set-up');
  assert.equal(net.Ice.config.iceTransportPolicy, 'all');
});

test('host: the lobby hears about friends who are still connecting, and an app of another version is told which side to update', () => {
  const c = vm.createContext({ console, Math, JSON, Date, queueMicrotask, setTimeout: () => 0, clearTimeout() {}, setInterval() {}, clearInterval() {}, localStorage: fakeStore(), Voice: { VoiceRoster: class { drop() {} view() { return []; } } }, Store: { fmt: n => '$' + n }, GameLog: { add() {} } });
  vm.runInContext(read('scoreboard.js') + ';' + read('mp-host.js') + ';this.RoomHost = RoomHost; this.PROTO = ROOM_PROTO;', c);
  const h = new c.RoomHost({ id: 'H', name: 'Host' }, () => {}), st = () => h.joining.map(x => x.state).join();
  h.attempt({ id: 1, state: 'connecting' }); assert.equal(st(), 'connecting'); h.attempt({ id: 1, state: 'failed', detail: 'why' }); assert.equal(st(), 'failed'); assert.equal(h.joining[0].detail, 'why');
  h.attempt({ id: 2, state: 'connecting' }); assert.equal(st(), 'connecting', 'a new try clears the old failure'); h.attempt({ id: 2, state: 'open' }); assert.equal(st(), '');
  const hello = m => { const got = []; h.hello({ send: x => got.push(x), close() {}, onData() {}, onClose() {} }, { t: 'hello', id: 'G' + Math.random(), name: 'Sam', secret: 's', ...m }); return got.find(x => x.t === 'welcome' || x.t === 'error'); };
  assert.equal(hello({}).t, c.PROTO === 1 ? 'welcome' : 'error', 'an app from before version numbers counts as 1');
  assert.equal(hello({ proto: c.PROTO }).t, 'welcome'); assert.equal(hello({ proto: c.PROTO + 1 }).code, 'version'); assert.match(hello({ proto: c.PROTO + 1 }).msg, /host’s Card Room is an older/);
  assert.match(hello({ id: 'H' }).msg, /already the host/);
});
