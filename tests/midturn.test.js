// A reload in the middle of a turn must not hand out a second dice roll. Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const noop = () => {};
const ctx = vm.createContext({ console, JSON, Math, Date, setTimeout, clearTimeout, Promise, Set, Map, Symbol, Object, Array, Number,
  Store: { fmt: n => '$' + n, onChange: noop, s: {} }, UI: { esc: s => String(s) }, Sfx: new Proxy({}, { get: () => noop }),
  document: { addEventListener: noop, querySelector: noop, getElementById: noop }, addEventListener: noop, MutationObserver: class { observe() {} } });
vm.runInContext(['gamelog.js', 'business.js', 'ludo.js', 'megaludo.js'].map(read).join('\n;') + ';this.B = BizGame; this.L = LudoGame; this.M = MegaLudoGame;', ctx);
const clone = o => JSON.parse(JSON.stringify(o));
// io whose decide() records the phase and parks forever, so the game waits where a human would
const park = () => { const seen = []; return { seen, update: noop, fx: noop, decide: (pi, phase) => { seen.push(phase); return new Promise(noop); } }; };
const wait = ms => new Promise(r => setTimeout(r, ms));

test('Business: reload at "end turn" resumes there, no second roll', async () => {
  const io = park(), g = new ctx.B({ players: [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'human' }], cash: 1500, rounds: 0 }, io);
  g.run();
  await wait(20);
  g.st.phase = 'end'; g.st.dice = [2, 3]; g.st.players[0].pos = 5;   // as if A had rolled, moved and landed
  g.stop();
  const io2 = park(), r = ctx.B.restore(clone(g.st), io2);
  r.run(); await wait(50);
  assert.deepEqual(io2.seen, ['end']);
  assert.equal(r.st.turn, 0); assert.equal(r.st.players[0].pos, 5);
});
test('Business: reload with an unbought property asks to buy again', async () => {
  const io2 = park(), g = new ctx.B({ players: [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'human' }], cash: 1500, rounds: 0 }, park());
  g.st.players[0].pos = 1; g.st.players[0].cash = 9000; g.st.dice = [1, 1]; g.st.phase = 'buy';
  const r = ctx.B.restore(clone(g.st), io2); r.run(); await wait(50);
  assert.equal(io2.seen[0], 'buy');
});
test('Business: reload before the roll still asks for the roll', async () => {
  const g = new ctx.B({ players: [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'human' }], cash: 1500, rounds: 0 }, park());
  const io2 = park(), r = ctx.B.restore(clone(g.st), io2); r.run(); await wait(30);
  assert.equal(io2.seen[0], 'roll');
});
for (const [name, key] of [['Ludo', 'L'], ['Mega Ludo', 'M']]) {
  test(`${name}: reload while picking a token keeps the dice thrown`, async () => {
    const seats = [0, 1, 2, 3].map(i => i < 2 ? { id: 'p' + i, name: 'P' + i, kind: 'human' } : { kind: 'none', name: 'Empty' });
    const g = key === 'L' ? new ctx.L({ seats, killRule: false }, park()) : new ctx.M({ seats: seats.slice(0, 2), arms: 4 }, park());
    // two tokens on the track so a 4 gives a real choice
    const p = g.st.players[g.st.turn]; p.tokens[0].t = 3; p.tokens[1].t = 9; g.st.dice = 4; g.st.phase = 'pick'; g.st.sixes = 0;
    const io2 = park(), r = g.constructor.restore(clone(g.st), io2); r.run(); await wait(50);
    assert.deepEqual(io2.seen, ['pick']);
    assert.equal(r.st.dice, 4);
  });
}
