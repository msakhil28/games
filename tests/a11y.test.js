// Accessibility helpers: card names, Carrom slider shots, button contrast.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function loadUI() {
  const Sfx = new Proxy({}, { get: () => () => {} });
  const ctx = vm.createContext({ console, Math, Date, Sfx, matchMedia: () => ({ matches: true }), setInterval() {}, document: {} });
  vm.runInContext(read('ui.js') + ';this.UI = UI;', ctx);
  return ctx.UI;
}
const UI = loadUI();

test('every card gets a spoken name and its visible text is hidden from readers', () => {
  assert.strictEqual(UI.cardName({ r: 12, s: '♥' }), 'Queen of hearts');
  assert.strictEqual(UI.cardName({ r: 14, s: '♠' }), 'Ace of spades');
  assert.strictEqual(UI.cardName({ r: 1, s: '♣' }), 'Ace of clubs');
  assert.strictEqual(UI.cardName({ r: 10, s: '♦' }), '10 of diamonds');
  assert.strictEqual(UI.cardName({ r: 0, s: '' }), 'Joker');
  assert.strictEqual(UI.cardName(null), 'Face-down card');
  const face = UI.card({ r: 13, s: '♦' }, null, 'md');
  assert.match(face, /role="img" aria-label="King of diamonds"/);
  assert.strictEqual((face.match(/aria-hidden="true"/g) || []).length, 3);
  assert.match(UI.card(null, null, 'sm'), /role="img" aria-label="Face-down card"/);
});

function loadCar() {
  const ctx = vm.createContext({ console, Math, Sfx: {}, UI: {}, localStorage: {}, matchMedia: () => ({ matches: true }), ResizeObserver: class {} });
  vm.runInContext(read('carrom.js') + ';this.CAR = CAR;', ctx);
  return ctx.CAR;
}
const CAR = loadCar();

test('slider shots match the shape of drag shots', () => {
  const up = CAR.sliderShot(500, 0, 60);
  assert.ok(Math.abs(up.a + Math.PI / 2) < 1e-9, 'straight ahead is up the board');
  assert.strictEqual(up.p, 0.6);
  assert.strictEqual(up.x, 500);
  // aiming right is a larger angle than straight ahead, left is smaller
  assert.ok(CAR.sliderShot(500, 30, 50).a > up.a);
  assert.ok(CAR.sliderShot(500, -30, 50).a < up.a);
  // clamped to the slider range
  assert.ok(Math.abs(CAR.sliderShot(500, 999, 50).a - (-Math.PI / 2 + CAR.AIM_MAX * Math.PI / 180)) < 1e-9);
  assert.strictEqual(CAR.sliderShot(500, 0, 500).p, 1);
  assert.strictEqual(CAR.sliderShot(500, 0, 1).p, CAR.POW_MIN / 100);
});

test('a drag and the sliders describing the same pull give the same shot', () => {
  const sh = CAR.sliderShot(420, 20, 70);
  const pull = CAR.shotPull(sh);
  assert.ok(pull.y > CAR.BASE_Y, 'the pull point is behind the striker');
  const drag = CAR.dragShot(420, pull);
  assert.ok(Math.abs(drag.a - sh.a) < 1e-9 && Math.abs(drag.p - sh.p) < 1e-9 && drag.x === 420);
  assert.strictEqual(CAR.dragShot(420, { x: 420, y: CAR.BASE_Y + 10 }), null, 'tiny drags do nothing');
});

test('button labels meet 4.5:1 against every stop of their gradient', () => {
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const css = read('glass.css');
  const tail = css.slice(css.indexOf('Accessibility pass and small-phone table layout'));
  for (const sel of ['.b-call', '.b-fold, .btn.danger', '.btn.primary, .b-raise, .cs-go.primary']) {
    const line = tail.split('\n').find(l => l.startsWith(sel + ' {'));
    assert.ok(line, sel);
    for (const hex of line.match(/#[0-9a-f]{6}/gi).filter(h => h.toLowerCase() !== '#fff')) assert.ok(ratio(hex, '#ffffff') >= 4.5, `${sel} ${hex}`);
  }
});
