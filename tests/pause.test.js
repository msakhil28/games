// The host's pause: games played in turns stand still at once, for everyone, and carry on from there.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), noop = () => {};
const TURNS = ['ludo', 'megaludo', 'business', 'catan', 'rummy', 'carrom', 'sequence', 'lastcard', 'pool'];
function world() {   // the games' own steps run 40 times faster; turn clocks (8 s and up) keep their time
  const ctx = vm.createContext({
    console, JSON, Date, Math, clearTimeout, setInterval, clearInterval, queueMicrotask, Promise, performance, structuredClone, URLSearchParams,
    setTimeout: (f, ms) => setTimeout(f, ms < 8000 ? ms / 40 : ms), localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    UI: { esc: String }, Store: new Proxy({}, { get: (_, k) => (k === 'fmt' ? n => '$' + n : noop) }), Net: {}, Sfx: new Proxy({}, { get: () => noop }),
    document: { addEventListener: noop, querySelector: noop, getElementById: noop }, addEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }), MutationObserver: class { observe() {} },
    Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [], changed: false }; } } },
  });
  vm.runInContext(['gamelog.js', 'scoreboard.js', 'poker.js', 'blackjack.js', 'ludo.js', 'megaludo.js', 'business.js', 'catan.js', 'tambola.js', 'rummy.js', 'carrom.js', 'sequence.js', 'airhockey.js', 'foosball.js', 'lastcard.js', 'pool.js', 'mafia.js',
    'mp-host.js', 'mp-poker.js', 'mp-blackjack.js', 'mp-games.js', 'mp-lastcard.js', 'mp-pool.js', 'mp-mafia.js'].map(read).join('\n;') + ';this.RoomHost = RoomHost;', ctx);
  return ctx;
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 600; i++) { if (f()) return; await wait(5); } assert.fail('never happened: ' + what); };
function room(kind, { bots = 1, timer = 0 } = {}) {
  const W = world(), host = new W.RoomHost({ id: 'h', name: 'Host' }, noop); host.events = []; host.event = e => host.events.push(e);
  host.members.push({ id: 'g', name: 'Mom', chips: 1000, online: true, conn: { send() {}, close() {} }, lastSeen: Date.now() });
  for (let i = 0; i < bots; i++) host.members.push({ id: 'b' + i, name: 'Bot' + i, bot: true, chips: 1000, online: true });
  host.handle('h', { t: 'settings', patch: { game: kind } }); host.settings.timer = timer; host.startGame(); return { W, host, e: host.engine };
}
const waiting = e => (e.pend ? Object.values(e.pend)[0] : e.pending), person = e => e.game.st.players[e.pend ? +Object.keys(e.pend)[0] : e.pending.pi].id;
// a person's phone plays: whatever the game would choose for them
const play = e => { for (const pi of e.pend ? Object.keys(e.pend) : [0]) e.pend ? e.resolve(+pi, e.game.auto(+pi, e.pend[pi].phase, e.pend[pi].data)) : e.pending && e.resolve(e.auto(e.pending)); };
const pause = (host, on) => host.handle('h', { t: 'pause', on });

for (const kind of TURNS) test(`${kind}: stands still while paused, wherever it is, and carries on`, async () => {
  const { host, e } = room(kind, { bots: ['carrom', 'pool'].includes(kind) ? 2 : 1 }), st = () => JSON.stringify(e.game.st);
  assert.ok(e, 'the game starts');
  for (let k = 0; k < 6 && !e.game.st.over; k++) {
    await until(() => waiting(e) || e.game.st.over, 'a person’s turn'); if (e.game.st.over) break;
    play(e); if (k % 2) await wait(k * 3);   // pause at different points of the steps that follow
    pause(host, true); assert.equal(e.view('g').paused, true); assert.equal(e.view('g').held, true);
    await wait(130); const was = st(); await wait(110); assert.equal(st(), was, 'nothing moves');
    pause(host, false); assert.equal(e.view('g').held, false);
    await until(() => st() !== was || waiting(e), 'going on');
  }
  host.stopGame();
});

test('taps do nothing while paused; only the host can pause; the clock keeps what was left', async () => {
  const { host, e } = room('ludo', { bots: 0, timer: 30 });
  await until(() => e.pending, 'a turn'); const id = person(e);
  host.handle('g', { t: 'pause', on: true }); assert.equal(e.paused, false, 'not a guest');
  e.until = Date.now() + 12000; pause(host, true);
  assert.equal(e.view(id).turnRemaining, null, 'no clock on screen'); const p = e.pending;
  host.handle(id, { t: 'act', a: { type: 'roll' } }); assert.equal(e.pending, p, 'the tap is ignored');
  await wait(60); pause(host, false); const left = e.view(id).turnRemaining; assert.ok(left > 11000 && left <= 12000, 'left ' + left);
  assert.equal(e.view(id).timerTotal, 30000); host.handle(id, { t: 'act', a: { type: 'roll' } }); assert.notEqual(e.pending, p); host.stopGame();
});
test('nobody is played for while paused, even if their phone drops', async () => {
  for (const kind of ['megaludo', 'catan']) {
    const { host, e } = room(kind, { bots: 0 }); await until(() => waiting(e), 'a turn');
    pause(host, true); const id = person(e), m = host.member(id); m.online = false; m.offAt = Date.now() - 60000; e.presence(id);
    assert.equal(e.view('h').turnRemaining, null); pause(host, false); assert.ok(e.view(id).turnRemaining > 7000); host.stopGame();
  }
});
test('someone leaving during a pause does not set the game going', async () => {
  const { host, e } = room('megaludo', { bots: 1 }); await until(() => waiting(e), 'a turn'); pause(host, true); host.removeMember('g', 'left');
  await wait(130); const was = JSON.stringify(e.game.st); await wait(110); assert.equal(JSON.stringify(e.game.st), was); assert.equal(e.paused, true); host.stopGame();
});
test('Business: an offer does not lapse during a pause', async () => {
  const { host, e } = room('business', { bots: 0 }); await until(() => waiting(e), 'a turn');
  e.game.st.offer = { from: 0, to: 1 }; e.armOffer(); pause(host, true); assert.equal(e.offerTimer._destroyed, true); pause(host, false); assert.equal(e.offerTimer._destroyed, false); e.game.st.offer = null; host.stopGame();
});
test('the wait before the next deal goes on from where it was', async () => {
  for (const [kind, ph] of [['rummy', 'dealover'], ['lastcard', 'roundover']]) {
    const { host, e } = room(kind, { bots: 0 }); e.stop(); e.game.st.phase = ph; e.game.st.nextAt = Date.now() + 5000; const at = e.game.st.nextAt;
    pause(host, true); await wait(80); pause(host, false); assert.ok(e.game.st.nextAt - at >= 75, kind); host.stopGame();
  }
});
for (const kind of [...TURNS, 'tambola', 'airhockey', 'foosball', 'mafia', 'poker', 'blackjack']) test(`${kind}: still paused after the host’s phone reloaded, until the host resumes`, async () => {
  const bots = { mafia: 4, airhockey: 0, foosball: 0, carrom: 2, pool: 2 }[kind] ?? 1, { W, host } = room(kind, { bots }); assert.ok(host.engine, 'starts');
  pause(host, true); assert.equal(host.engine.paused, true); const snap = JSON.parse(JSON.stringify(host.snapshot())); host.stopGame();
  const back = new W.RoomHost({ id: 'h', name: 'Host' }, noop, snap); back.event = noop; back.members.forEach(m => { m.online = true; }); back.armRecovery();
  const e = back.engine; assert.equal(back.recovering, null); assert.equal(e.paused, true); assert.equal(e.view('h').paused, true);
  if (TURNS.includes(kind)) { await wait(130); const was = JSON.stringify(e.game.st); await wait(110); assert.equal(JSON.stringify(e.game.st), was); }
  pause(back, false); assert.equal(e.paused, false); if (TURNS.includes(kind)) await until(() => waiting(e), 'going on'); back.stopGame();
});
test('short windows (split screen): the reactions panel is placed in the whole game, not in the emotes row below the screen', () => {
  assert.match(read('fit.css'), /\.mp-game\.emo > #g-emotes \{ grid-area: auto; display: grid;[^}]*position: absolute;/);
});
