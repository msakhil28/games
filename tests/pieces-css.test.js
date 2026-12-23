// Tokens, dice and pawns vanished on iOS when their transform / opacity / filter was animated (see the @property note in styles.css).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const css = ['styles.css', 'glass.css', 'newgames.css', 'lastcard.css'].map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
for (const name of ['hopHint', 'dieReady', 'dieRoll', 'catTumble', 'pawnbob', 'lc-pulse', 'rumGo']) {
  test(`${name}: game pieces are not animated on a graphics layer of their own`, () => {
    const m = css.match(new RegExp(`@keyframes ${name} \\{((?:[^{}]|\\{[^{}]*\\})*)\\}`));
    assert.ok(m, 'keyframes found');
    assert.doesNotMatch(m[1], /(^|[\s;{])(transform|translate|rotate|scale|opacity|filter)\s*:/);
  });
}
