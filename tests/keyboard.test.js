// The iPhone's keyboard pushes the page up; it has to come back down afterwards.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').split('// Appearance:')[0];
function page() {
  const on = {}, timers = [], listen = k => (n, f) => (on[k + n] ||= []).push(f), field = { tagName: 'INPUT', type: 'text' };
  const vv = { height: 800, scale: 1, addEventListener: listen('vv ') };
  const doc = { activeElement: null, hidden: false, body: { scrollTop: 0, appendChild() {} }, documentElement: { style: { setProperty() {} } }, querySelector: () => null, addEventListener: listen('doc ') };
  const w = { document: doc, visualViewport: vv, screen: {}, innerHeight: 800, outerHeight: 800, scrollY: 0, navigator: { userAgent: 'iPhone', standalone: true }, matchMedia: () => ({ matches: true }), addEventListener: listen('win '),
    scrollTo: () => { w.scrollY = 0; }, setTimeout: f => timers.push(f), setInterval: () => 0, clearInterval() {}, requestAnimationFrame() {}, CSS: { supports: () => false } };
  w.window = w; vm.runInContext(src, vm.createContext(w)); timers.length = 0;
  return { w, doc, vv, field, fire: n => (on[n] || []).forEach(f => f({})), run: () => timers.splice(0).forEach(f => f()) };
}
test('stays up while typing, comes back when the field is left', () => {
  const p = page(); p.doc.activeElement = p.field; p.w.scrollY = 400; p.fire('win scroll'); p.fire('doc touchend'); p.run(); assert.equal(p.w.scrollY, 400);
  p.doc.activeElement = null; p.fire('doc focusout'); p.run(); assert.equal(p.w.scrollY, 0);
});
test('comes back when the keyboard goes away with the field still selected, but not when it only changes size', () => {
  const p = page(); p.doc.activeElement = p.field; p.w.scrollY = 400; p.vv.height = 380; p.fire('vv resize'); assert.equal(p.w.scrollY, 400);
  p.vv.height = 500; p.fire('vv resize'); assert.equal(p.w.scrollY, 400); p.vv.height = 800; p.fire('vv resize'); assert.equal(p.w.scrollY, 0);
});
test('a page found shifted is put back on a tap, on choosing from a list and on coming back to the app; a zoomed page is left alone', () => {
  for (const ev of ['doc touchend', 'doc change', 'win scroll', 'win pageshow', 'doc visibilitychange']) { const p = page(); p.doc.activeElement = { tagName: 'SELECT' }; p.w.scrollY = 400; p.fire(ev); p.run(); assert.equal(p.w.scrollY, 0, ev); }
  const z = page(); z.vv.scale = 2; z.w.scrollY = 400; z.fire('doc touchend'); z.run(); assert.equal(z.w.scrollY, 400);
});
