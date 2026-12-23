// Things that went wrong on real phones once, so they stay fixed.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const css = read('fit.css'), GAMES = ['poker', 'blackjack', 'ludo', 'megaludo', 'business', 'catan', 'tambola', 'rummy', 'carrom', 'sequence', 'airhockey', 'foosball', 'lastcard', 'pool', 'mafia'];

test('the shared layout is loaded last and works offline', () => {
  const sheets = [...read('index.html').matchAll(/<link rel="stylesheet" href="([^"?]+)/g)].map(m => m[1].replace('./', ''));
  assert.equal(sheets.at(-1), 'fit.css'); assert.match(read('sw.js'), /fit\.css/);
  assert.equal(css.split('{').length, css.split('}').length, 'braces match');
});

test('pool: the table’s own class never meets the chip stack’s, which ignores touch', () => {
  assert.doesNotMatch(read('pool.js'), /classList\.toggle\('stack'/); assert.match(read('pool.js'), /pool-stack/);
});

test('a won Tambola prize stays in its place in the grid', () => { assert.match(css, /\.prize\.won \{ position: static/); });

test('every game opens at the top, wherever its setup page was scrolled to', () => {
  for (const g of GAMES.filter(g => !['poker', 'blackjack'].includes(g))) assert.match(read(g + '.js'), /scrollTop = 0/, g);
});

test('rummy: a run is shown in order, with the joker standing in the gap', () => {
  const ctx = vm.createContext({ console, Math, Date, JSON, Set, Map, setTimeout, clearTimeout, localStorage: { getItem: () => null, setItem() {} }, document: { addEventListener() {} } });
  vm.runInContext(read('rummy.js') + ';this.RUM = RUM;', ctx);
  const c = (r, s) => ({ r, s }), show = cs => cs.map(x => x.r === 0 ? '*' : x.r).join(' ');
  assert.equal(show(ctx.RUM.ordered([c(7, '♠'), c(0, 'J'), c(5, '♠')], 9)), '5 * 7');
  assert.equal(show(ctx.RUM.ordered([c(6, '♥'), c(4, '♥'), c(5, '♥')], 9)), '4 5 6');
});

test('the Blackjack side-bet payouts are in the rules, now that the table no longer lists them', () => {
  const rules = read('app.js').split("blackjack: ['Blackjack'")[1].split("ludo: ['Ludo'")[0];
  for (const n of [5, 12, 25, 10, 30, 40, 100]) assert.match(rules, new RegExp(`<b>${n} to 1</b>`));
});

test('sideways, the host’s chip buttons sit beside the buy-ins table, not below it out of sight', () => {
  assert.match(css, /max-height: 600px\) \{\s*\.buyins-panel \{[^}]*flex-direction: row/);
});
