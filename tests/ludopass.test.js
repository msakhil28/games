// Ludo pass and play: 2 to 4 people on one phone.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), noop = () => {};
const wait = (ms = 10) => new Promise(r => setTimeout(r, ms)), clone = o => JSON.parse(JSON.stringify(o));
const until = async (f, what) => { for (let i = 0; i < 300; i++) { if (f()) return; await wait(5); } assert.fail('never happened: ' + what); };
// the real screen on a stand-in page: taps go through its own click handler, and what it hands to the board is kept
function phone(store = {}) {
  const bursts = [], ctx = vm.createContext({
    console, JSON, Date: class extends Date { static now() { return Date.now() + ctx.skip; } }, skip: 0, Math: Object.create(Math, { random: { value: Math.random, writable: true } }), Promise,
    setTimeout: f => setImmediate(f), setInterval: () => 0, clearInterval: noop, clearTimeout: noop,
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    UI: { esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), burst: t => bursts.push(t) }, Sfx: new Proxy({}, { get: () => noop }), GameLog: { add: (st, t) => st.log.push(t) },
  });
  vm.runInContext(read('ludo.js').replace('const LudoView = (() => {', 'const LudoView = { mount() {}, update() {}, resultsHTML: () => "" }; const RealView = (() => {') + ';this.Ludo = Ludo; this.LUDO = LUDO; this.LudoGame = LudoGame; this.LudoView = RealView;', ctx);
  const el = { innerHTML: '', scrollTop: 0, querySelector: () => ({ focus: noop, checked: false }) };
  ctx.Ludo.mount(el);
  const tap = (dataset, cls = '') => el.onclick({ target: { closest: () => ({ dataset, classList: { contains: c => c === cls } }) } });
  return { ctx, el, tap, bursts, store, dice: n => { ctx.Math.random = () => (n - 0.5) / 6; }, get st() { return ctx.Ludo.game.st; }, stop: () => ctx.Ludo.unmount(),
    name: (i, value) => el.oninput({ target: { dataset: { name: String(i) }, value } }), who: (i, value) => el.onchange({ target: { dataset: { who: String(i) }, value } }),
    roll: () => { ctx.skip += 1000; tap({}, 'ludo-die'); } };
}
const kinds = p => clone(p.st.players.map(x => x.kind)), names = p => clone(p.st.players.map(x => x.name));

test('four people, one colour each: named, and the dice goes round everyone', async () => {
  const p = phone(); p.tap({ pass: '1' }); p.name(0, 'Akhil'); p.name(1, 'Mom'); p.dice(1); p.tap({ l: 'start' });
  assert.equal(p.st.shared, true); assert.ok(!p.st.teams); assert.deepEqual(kinds(p), ['human', 'human', 'human', 'human']); assert.deepEqual(names(p), ['Akhil', 'Mom', 'Player 3', 'Player 4']);
  for (const who of ['Akhil', 'Mom', 'Player 3', 'Player 4', 'Akhil']) { await until(() => p.st.phase === 'roll' && p.st.msg === `${who}: tap the dice`, who); p.roll(); }
  p.stop();
});
test('a hurried second tap does not roll for the next player', async () => {
  const p = phone(); p.tap({ pass: '1' }); p.dice(1); p.tap({ l: 'start' }); await until(() => p.st.phase === 'roll', 'red'); p.roll();
  await until(() => p.st.turn === 1 && p.st.phase === 'roll', 'green'); p.tap({}, 'ludo-die'); await wait(20); assert.equal(p.st.turn, 1); assert.equal(p.st.phase, 'roll');
  p.roll(); await until(() => p.st.turn === 2, 'yellow'); p.stop();
});
test('2 vs 2: partners opposite each other, a computer can fill a seat, and the winning pair is named', async () => {
  const p = phone(); p.tap({ pass: '1' }); p.tap({ teams: '2' }); ['A', 'B', 'C', 'D'].forEach((n, i) => p.name(i, n)); p.who(3, 'cpu'); p.dice(1); p.tap({ l: 'start' });
  assert.equal(p.st.pairs, true); assert.equal(p.st.teams, true); assert.deepEqual(kinds(p), ['human', 'human', 'human', 'cpu']); assert.deepEqual(names(p), ['A', 'B', 'C', 'Priya 🤖']);
  await until(() => p.st.phase === 'roll', 'red'); const P = p.st.players; for (const i of [0, 2]) P[i].tokens = [0, 1, 2, 3].map(() => ({ t: 50, h: 5 })); P[2].tokens[0].h = 4;
  p.ctx.Ludo.game.teamWon(0); assert.equal(p.st.over, false); P[2].tokens[0].h = 5; p.ctx.Ludo.game.teamWon(2); assert.deepEqual(p.bursts, ['A & C win!']); p.stop();
});
test('2 colours each: two names, two colours apiece', () => {
  const p = phone(); p.tap({ pass: '1' }); p.tap({ teams: '1' }); p.name(0, 'A'); p.tap({ l: 'start' });
  assert.deepEqual(names(p), ['A', 'Player 2', 'A', 'Player 2']); assert.equal(p.ctx.LUDO.duo(p.st), true); assert.deepEqual(kinds(p), ['human', 'human', 'human', 'human']); p.stop();
});
test('empty seats: two people sit opposite each other and keep their names; never fewer than two', () => {
  const p = phone(); p.tap({ pass: '1' }); p.name(0, 'A'); p.name(1, 'B'); p.who(3, 'none'); p.who(2, 'none'); p.tap({ l: 'start' });
  assert.deepEqual(kinds(p), ['human', 'none', 'human', 'none']); assert.equal(names(p)[2], 'B'); p.tap({ l: 'menu' });
  p.name(2, ''); p.who(2, 'none'); p.tap({ l: 'start' }); assert.deepEqual(kinds(p), ['human', 'none', 'human', 'none']); assert.equal(names(p)[2], 'Player 2'); p.stop();
});
test('saved, resumed and separate from the game against computers', async () => {
  const p = phone(); p.tap({ pass: '1' }); p.name(0, '<b>"A'); p.dice(1); p.tap({ l: 'start' }); await until(() => p.st.phase === 'roll', 'red'); p.roll(); await until(() => p.st.turn === 1 && p.st.phase === 'roll', 'green'); p.stop();
  const q = phone(p.store); assert.ok(q.el.innerHTML.includes('value="&lt;b>&quot;A"')); q.tap({ pass: '0' }); q.tap({ l: 'resume' }); assert.equal(q.st.shared, true); assert.equal(q.st.turn, 1); q.tap({ l: 'menu' });
  assert.match(q.el.innerHTML, /data-pass="1" class="on"/); q.tap({ pass: '0' }); q.tap({ l: 'start' }); assert.ok(!('shared' in q.st)); assert.deepEqual(names(q)[0], 'You'); assert.deepEqual(kinds(q), ['human', 'cpu', 'cpu', 'cpu']); q.stop();
  const bad = phone({ 'cardroom.ludo.setup': '{"seats":["human","cpu","cpu","cpu"],"pass":true,"pSeats":7,"names":[1,null]}' }); bad.tap({ l: 'start' }); assert.equal(names(bad)[0], 'Player 1'); bad.stop();
});
