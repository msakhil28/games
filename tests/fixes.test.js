// Regression tests for bugs found by the full QA pass. Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const noop = () => {};
function load(files, expose, extra = {}) {
  const ctx = vm.createContext({ console, JSON, Math, Date, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Set, Map, WeakMap, Symbol, Object, Array, Number,
    UI: { esc: s => String(s), card: () => '' }, Sfx: new Proxy({}, { get: () => noop }), localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    document: { addEventListener: noop, body: { appendChild: noop }, querySelector: noop, getElementById: noop, createElement: () => ({ setAttribute: noop, remove: noop, isConnected: true }) }, MutationObserver: class { observe() {} }, MouseEvent: class {}, ...extra });
  vm.runInContext(files.map(read).join('\n;') + ';' + expose.map(n => `this.${n} = ${n};`).join(''), ctx);
  return ctx;
}
const c = (r, s) => ({ r, s });

test('rummy: a wild-joker-rank card at its own value in a same-suit run keeps the run pure', () => {
  const { RUM } = load(['rummy.js'], ['RUM']);
  assert.equal(RUM.meldType([c(4, '♠'), c(5, '♠'), c(6, '♠')], 5), 'pure');
  assert.equal(RUM.meldType([c(4, '♠'), c(5, '♥'), c(6, '♠')], 5), 'seq', 'off-suit wild card is only a joker here');
  assert.equal(RUM.meldType([c(4, '♠'), c(0, 'J'), c(6, '♠')], 5), 'seq', 'a printed joker still makes it impure');
  assert.equal(RUM.meldType([c(4, '♠'), c(5, '♠'), c(6, '♠')], 8), 'pure');
});

test('carrom: nobody wins while the queen is still on the board (either side)', async () => {
  const ctx = load(['gamelog.js', 'carrom.js'], ['CarromGame'], { setTimeout: f => setImmediate(f) });
  let bad = 0, finished = 0;
  for (let n = 0; n < 10; n++) {
    const g = new ctx.CarromGame({ players: ['A', 'B', 'C', 'D'].slice(0, n % 2 ? 4 : 2).map(name => ({ name, kind: 'cpu' })), level: 1 + (n % 3) }, { update: noop, fx: noop, shot: noop, decide: async () => null });
    await Promise.race([g.run(), new Promise(r => setTimeout(r, 15000))]);
    g.stop?.();
    if (g.st.over) { finished++; if (g.st.queen.s === 'board' || g.st.queen.s === 'pending') bad++; }
  }
  assert.ok(finished >= 5, `${finished} games finished`);
  assert.equal(bad, 0, 'a game was won with the queen still on the board');
});

test('settlers: resuming mid-discard only asks the players who still have to discard', async () => {
  const ctx = load(['gamelog.js', 'catan.js'], ['CatanGame', 'CAT']);
  const g = new ctx.CatanGame({ players: [{ name: 'A', kind: 'cpu' }, { name: 'B', kind: 'cpu' }] }, { update: noop, fx: noop, decide: async () => null });
  const hand = p => ctx.CAT.R.hand(p);
  g.st.players[0].res = { wood: 4, brick: 3, sheep: 3, wheat: 0, ore: 0 };   // 10 cards, still has to discard
  g.st.players[1].res = { wood: 2, brick: 2, sheep: 2, wheat: 2, ore: 2 };   // 10 cards, already discarded before the reload (now 5 in the saved game would be 5)
  g.st.players[1].res = { wood: 1, brick: 1, sheep: 1, wheat: 1, ore: 1 };   // already down to 5
  g.st.discarding = [0];
  await g.discards();
  assert.equal(hand(g.st.players[0]), 5, 'the player still owing cards discards half');
  assert.equal(hand(g.st.players[1]), 5, 'the player who already discarded is left alone');
  assert.equal(g.st.discarding, null);
});

test('mega ludo: with "must capture first" a token that has passed its home entry still gets in on the next lap', () => {
  const { MegaLudoGame } = load(['gamelog.js', 'megaludo.js'], ['MegaLudoGame']);
  const g = new MegaLudoGame({ seats: Array.from({ length: 5 }, (_, i) => ({ kind: 'cpu', name: 'P' + i })), killRule: true, tokens: 2 }, { update: noop, fx: noop });
  const M = g.G.M, p = g.st.players[0];
  p.tokens[0] = { t: M - 1, h: -1 };   // went past the entry square before capturing anything
  let entered = false;
  for (let k = 0; k < 2 * M && !entered; k++) {
    const path = g.path(0, 0, 1); const step = path[0];
    p.tokens[0] = { t: step.t, h: step.h };
    if (step.h >= 0) entered = true;
    p.kills = k > M / 2 ? 1 : 0;     // captures something part-way round the second lap
  }
  assert.ok(entered, 'the token reaches its home column');
});

test('money: damaged or absurd saved values fall back instead of blanking the app; amounts are capped; Reset keeps the same bot objects', () => {
  const mk = raw => { const ctx = load(['store.js'], ['Store'], { localStorage: { getItem: () => raw, setItem: noop, removeItem: noop } }); return ctx.Store; };
  assert.equal(mk('{"bank":null}').s.bank, 1000);
  assert.equal(mk('{"bank":"abc"}').s.bank, 1000);
  assert.equal(mk('{"bank":"500"}').s.bank, 500);
  assert.equal(mk('[1,2]').s.bank, 1000);
  assert.equal(mk('{"bank":1e308,"bots":[null,{"stack":"x"}]}').s.bank, 1e9);
  const S = mk('{}');
  S.addMoney(1e308); assert.equal(S.s.bank, 1e9);
  S.addMoney(-1e308); assert.equal(S.s.bank, 0);
  S.addMoney(NaN); assert.equal(S.s.bank, 0);
  const bot = S.s.bots[0]; bot.stack = 5; S.s.bank = 7; S.reset();
  assert.equal(S.s.bots[0], bot, 'the poker table keeps pointing at the same bot object');
  assert.equal(bot.stack, 1000); assert.equal(S.s.bank, 1000);
});

test('tambola announcer: picks a woman’s voice (best quality, Indian English first), never a man’s', () => {
  const { TamView } = load(['gamelog.js', 'tambola.js'], ['TamView']);
  const pick = list => list.map(([name, lang, local = true]) => ({ name, lang, localService: local })).map(v => [TamView._voiceScore(v), v.name]).sort((a, b) => b[0] - a[0])[0][1];
  assert.equal(pick([['Daniel', 'en-GB'], ['Rishi', 'en-IN'], ['Samantha', 'en-US'], ['Karen', 'en-AU'], ['Veena', 'en-IN'], ['Alex', 'en-US']]), 'Veena');
  assert.equal(pick([['Daniel', 'en-GB'], ['Samantha (Enhanced)', 'en-US'], ['Veena', 'en-IN']]), 'Samantha (Enhanced)');
  assert.equal(pick([['Google UK English Male', 'en-GB'], ['Google UK English Female', 'en-GB'], ['Google US English', 'en-US']]), 'Google UK English Female');
  assert.equal(pick([['Microsoft Mark - English (United States)', 'en-US'], ['Microsoft Zira - English (United States)', 'en-US'], ['Microsoft Neerja Online (Natural) - English (India)', 'en-IN', false], ['Microsoft Ravi - English (India)', 'en-IN']]), 'Microsoft Neerja Online (Natural) - English (India)');
  assert.equal(pick([['Serena (Premium)', 'en-GB'], ['Daniel', 'en-GB'], ['Rishi', 'en-IN']]), 'Serena (Premium)');
  assert.ok(pick([['Thomas', 'fr-FR'], ['Daniel', 'en-GB'], ['Zira', 'en-US']]) === 'Zira', 'a non-English voice is never picked');
  assert.ok(TamView._voiceScore({ name: 'Daniel', lang: 'en-GB' }) < 0, 'a man’s voice scores below every woman’s');
});
