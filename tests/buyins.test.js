// Poker / Blackjack rooms: buy-ins (host top-up or take-away, a new player sitting down mid-game) land in the game log.
// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
function world() {
  const store = {}, localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const ctx = vm.createContext({
    console, JSON, Math, Date, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, localStorage, Promise, Set, Map,
    UI: { esc: s => String(s), card: () => '' }, Store: { fmt: n => '$' + n, onChange() {}, onBank() {}, s: { bank: 0, bots: [], botCount: 3 } }, Net: {},
    Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [], changed: false }; } } },
  });
  vm.runInContext(['gamelog.js', 'scoreboard.js', 'sequence.js', 'poker.js', 'mp-host.js', 'mp-poker.js', 'mp-blackjack.js', 'mp-games.js'].map(read).join('\n') + ';this.RoomHost = RoomHost;', ctx);
  return ctx;
}
const guest = n => ({ id: 'g-' + n, name: n, chips: 1000, online: true, conn: { send() {}, close() {} }, lastSeen: Date.now() });

for (const game of ['poker', 'blackjack']) {
  test(`${game}: host top-ups, take-aways and late joiners are written to the game log`, () => {
    const host = new (world().RoomHost)({ id: 'h', name: 'Akhil' }, () => {});
    host.members.push(guest('Mom'));
    host.settings.game = game; host.settings.bots = 0;
    host.startGame();
    assert.ok(host.engine, 'a game is running');
    const log = () => host.engine.log.join('\n');

    host.handle('h', { t: 'chips', id: 'g-Mom', amount: 500 });
    assert.equal(host.member('g-Mom').chips, 1500);
    assert.match(log(), /Host added \$500 for Mom \(now \$1500\)/);

    host.handle('h', { t: 'chips', id: 'g-Mom', amount: -200 });
    assert.match(log(), /Host took \$200 from Mom \(now \$1300\)/);

    host.handle('h', { t: 'chips', id: 'g-Mom', amount: -99999 });   // can't go below zero: the log shows what really moved
    assert.equal(host.member('g-Mom').chips, 0);
    assert.match(log(), /Host took \$1300 from Mom \(now \$0\)/);

    host.hello({ send() {}, close() {}, on() {} }, { id: 'new1', name: 'Dad' });
    assert.match(log(), /Dad bought in with \$1000/);
  });
}

test('buy-in totals follow top-ups, take-aways, late joiners, stack resets and survive a host reload', () => {
  const W = world(), host = new W.RoomHost({ id: 'h', name: 'Akhil' }, () => {});
  host.members.push(guest('Mom')); host.members[1].buyIn = 1000;
  host.settings.game = 'poker'; host.settings.bots = 0;
  const view = () => Object.fromEntries(host.viewFor('h').members.map(m => [m.name, [m.buyIn, m.chips]]));
  assert.deepEqual(JSON.parse(JSON.stringify(view())), { Akhil: [1000, 1000], Mom: [1000, 1000] });
  host.handle('h', { t: 'chips', id: 'g-Mom', amount: 500 });
  host.handle('h', { t: 'chips', id: 'h', amount: -300 });
  host.hello({ send() {}, close() {}, on() {} }, { id: 'new1', name: 'Dad' });
  assert.deepEqual(JSON.parse(JSON.stringify(view())), { Akhil: [700, 700], Mom: [1500, 1500], Dad: [1000, 1000] });
  host.members[1].chips = 400;   // Mom lost some chips at the table: bought in 1500, holds 400
  assert.deepEqual(JSON.parse(JSON.stringify(view())).Mom, [1500, 400]);
  const copy = new (W.RoomHost)({ id: 'h', name: 'Akhil' }, () => {}, JSON.parse(JSON.stringify(host.snapshot())));
  const v2 = Object.fromEntries(copy.viewFor('h').members.map(m => [m.name, [m.buyIn, m.chips]]));
  assert.deepEqual(JSON.parse(JSON.stringify(v2)).Mom, [1500, 400]);
  host.handle('h', { t: 'settings', patch: { startChips: 2000 } });
  assert.deepEqual(JSON.parse(JSON.stringify(view())).Mom, [2000, 2000]);
});
