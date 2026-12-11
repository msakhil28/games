// Room host: game-over standings, placement points that persist, ready-for-another-round and the one-tap rematch.
// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
function world() {
  const store = {}, localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const ctx = vm.createContext({
    console, JSON, Math, Date, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, localStorage,
    UI: { esc: s => String(s), card: () => '' }, Store: { fmt: n => '$' + n }, Net: {},
    Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [], changed: false }; } } },
  });
  vm.runInContext(['gamelog.js', 'scoreboard.js', 'sequence.js', 'mp-host.js', 'mp-games.js'].map(read).join('\n') + ';this.RoomHost = RoomHost; this.Scoreboard = Scoreboard;', ctx);
  return { ctx, store, RoomHost: ctx.RoomHost };
}
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

function room(w, guests = ['Mom', 'Dad']) {
  const host = new w.RoomHost({ id: 'h', name: 'Akhil' }, () => {});
  host.settings.game = 'sequence';
  for (const n of guests) host.members.push({ id: 'g-' + n, name: n, chips: 1000, online: true, conn: { send() {}, close() {} }, lastSeen: Date.now() });
  host.settings.bots = 0;
  return host;
}
// finish the running Sequence game with the team of seat `winSeat` winning
function finish(host, winSeat) {
  const g = host.engine.game;
  g.finish(g.st.players[winSeat].team, winSeat);
  host.update();
}

test('a finished Sequence game produces ranked standings and awards placement points', async () => {
  const w = world(), host = room(w);
  host.startGame();
  assert.equal(host.phase, 'sequence');
  finish(host, 1);
  assert.ok(host.result, 'result is kept for the game-over sheet');
  const r = host.result;
  assert.equal(r.game, 'Sequence');
  assert.deepEqual(r.winners.map(x => x.name), ['Mom']);
  assert.equal(r.ranking.length, 3);
  assert.equal(r.ranking[0].name, 'Mom');
  assert.equal(r.ranking[0].place, 1);
  assert.equal(r.deltas.Mom, 3);
  const table = host.winsView().table;
  assert.equal(table[0].name, 'Mom');
  assert.equal(table[0].pts, 3);
  assert.equal(host.winsView().board[0].n, 1, 'the room win tally still works');
  assert.ok(host.viewFor('h').over, 'the sheet data reaches every member');
  host.close();
});

test('the scoreboard is saved on the host device and loaded again when a new room is made', () => {
  const w = world();
  const a = room(w);
  a.startGame(); finish(a, 0);
  assert.ok(w.store['cardroom.scoreboard.v1']);
  const b = new w.RoomHost({ id: 'h2', name: 'Akhil' }, () => {});
  const t = b.winsView().table;
  assert.equal(t[0].name, 'Akhil');
  assert.equal(t[0].pts, 3);
  b.hostCommand({ t: 'resetboard' });
  assert.equal(b.winsView().table.length, 0);
  assert.equal(new w.RoomHost({ id: 'h3', name: 'X' }, () => {}).winsView().table.length, 0);
  a.close(); b.close();
});

test('guests can mark themselves ready; the host sees who, and a rematch restarts the same game fresh', async () => {
  const w = world(), host = room(w);
  host.startGame();
  finish(host, 0);
  host.handle('g-Mom', { t: 'ready' });
  assert.deepEqual([...host.ready], ['g-Mom']);
  assert.deepEqual(host.viewFor('h').over.ready, ['g-Mom']);
  host.handle('h', { t: 'ready' });   // the host never needs to be "ready"
  assert.equal(host.ready.size, 1);
  host.handle('g-Dad', { t: 'rematch' });   // only the host may restart
  assert.ok(host.result);

  const before = host.engine;
  host.handle('h', { t: 'rematch' });
  assert.equal(host.phase, 'sequence');
  assert.notEqual(host.engine, before, 'a brand new engine');
  assert.equal(host.engine.game.st.over, false);
  assert.equal(host.result, null);
  assert.equal(host.ready.size, 0);
  assert.equal(host.viewFor('h').over, null);
  assert.equal(host.settings.game, 'sequence');
  assert.equal(host.engine.game.st.players.length, 3);
  await tick(20);
  // points from the first game stay on the scoreboard
  assert.equal(host.winsView().table.find(e => e.name === 'Akhil').pts, 3);
  host.close();
});

test('a player who joined mid-game is a watcher, then plays in the rematch', () => {
  const w = world(), host = room(w, ['Mom']);
  host.startGame();
  host.members.push({ id: 'g-Late', name: 'Late', chips: 1000, online: true, conn: { send() {}, close() {} }, lastSeen: Date.now() });
  const v = host.viewFor('g-Late');
  assert.equal(v.game.me, -1);
  assert.deepEqual([...v.watching], ['g-Late']);
  finish(host, 0);
  host.handle('h', { t: 'rematch' });
  assert.equal(host.engine.game.st.players.length, 3);
  assert.equal(host.viewFor('g-Late').game.me, 2);
  assert.equal(host.viewFor('h').watching.length, 0);
  host.close();
});

test('a rematch that is no longer possible drops back to the lobby with a message', () => {
  const w = world(), host = room(w, ['Mom', 'Dad', 'Sis']);   // 4 players: fine for Sequence
  host.startGame();
  assert.equal(host.phase, 'sequence');
  host.members.push({ id: 'g-X', name: 'X', chips: 1000, online: true, conn: null, lastSeen: Date.now() });
  host.handle('h', { t: 'rematch' });
  assert.equal(host.phase, 'lobby');
  host.close();
});

test('poker session: placement is awarded by chips when the host ends a session that played hands', () => {
  const w = world(), host = room(w);
  host.phase = 'poker'; host.engine = { stop() {} };   // a running Poker session (the engine itself isn't needed here)
  host.record('Poker', [{ id: 'g-Mom', name: 'Mom' }], 'won $40');    // a hand: wins only, no points
  assert.equal(host.winsView().table.length, 0);
  host.members.find(m => m.id === 'g-Mom').chips = 1500;
  host.members.find(m => m.id === 'g-Dad').chips = 500;
  host.stopGame();
  const t = host.winsView().table;
  assert.deepEqual(t.map(e => [e.name, e.pts]), [['Mom', 3], ['Akhil', 2], ['Dad', 1]]);
});
