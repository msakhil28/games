// Ludo and Mega Ludo: every player sees their own house nearest to them. The board is only drawn turned; the rules don't know about it.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const W = vm.createContext({ console, JSON, Math, Date, Promise, setTimeout, UI: { esc: String }, Sfx: {}, Store: {}, document: {}, addEventListener() {}, localStorage: { getItem: () => null } });
vm.runInContext(['gamelog.js', 'ludo.js', 'megaludo.js'].map(read).join('\n;') + ';this.LudoView = LudoView; this.MEGA = MEGA;', W);
const close = (a, b, what) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 0.01, `${what}: ${a} ≠ ${b}`));

test('Mega Ludo: for every seat, their yard is lowest on the screen, and the whole board is the same board turned', () => {
  for (let n = 4; n <= 8; n++) for (let f = 0; f < n; f++) {
    const G = W.MEGA.board(n), F = W.MEGA.board(n, f), a = -f * 2 * Math.PI / n, turn = ([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    const low = Math.max(...F.yard.map(y => y[1])); assert.ok(Math.abs(F.yard[f][1] - low) < 0.01, `${n} players, seat ${f}`);
    if (n > 4) assert.ok(Math.abs(F.yard[f][0]) < 0.01, 'in the middle of the bottom'); else assert.ok(F.yard[f][0] < 0, 'bottom left');
    F.ring.forEach((p, i) => close(p, turn(G.ring[i]), `${n}/${f} square ${i}`)); F.end.forEach((p, i) => close(p, turn(G.end[i]), 'end'));
    F.home.forEach((h, k) => h.forEach((p, i) => close(p, turn(G.home[k][i]), 'home column')));
    assert.deepEqual([...F.starts], [...G.starts]); assert.deepEqual([...F.safe], [...G.safe]); assert.ok(Math.abs(F.R - G.R) < 0.02);
    F.label.forEach(l => assert.ok(Math.abs(l.rot) <= 90.01, 'no name upside down'));
  }
});
