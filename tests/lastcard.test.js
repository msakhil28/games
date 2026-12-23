// Last Card (Uno-style): every rule, the computer players, and what the room host sends.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const noop = () => {};
function world(files = []) {
  const ctx = vm.createContext({ console, Math, JSON, Date, Promise, Set, Map, setTimeout, clearTimeout, queueMicrotask, UI: { esc: String, reduced: { matches: true } }, Sfx: {}, localStorage: { getItem: () => null, setItem: noop },
    Store: { fmt: n => '$' + n }, Net: {}, Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [], changed: false }; } } } });
  vm.runInContext(['gamelog.js', 'lastcard.js', ...files].map(read).join('\n;') + ';Object.assign(this, { LC, LastCardGame }, typeof RoomHost === "undefined" ? {} : { RoomHost });', ctx);
  return ctx;
}
const { LC, LastCardGame } = world();
const DECK = LC.deck(), arr = x => JSON.parse(JSON.stringify(x));
const COL = { R: 0, Y: 1, G: 2, B: 3 };
// a table with known cards: hands like 'R5 Bs W F', top card, and the draw pile (next card first)
function table(hands, top, stock = '', o = {}) {
  const pool = DECK.map(c => ({ ...c }));
  const take = t => { const c = t === 'W' ? -1 : t === 'F' ? -1 : COL[t[0]], v = t === 'W' ? 'w' : t === 'F' ? 'f' : /\d/.test(t[1]) ? +t[1] : t[1]; const k = pool.findIndex(x => x.c === c && x.v === v); assert.ok(k >= 0, 'no card ' + t); return pool.splice(k, 1)[0]; };
  const list = s => s.split(' ').filter(Boolean).map(take);
  const g = new LastCardGame({ players: hands.map((_, i) => ({ name: 'P' + i, kind: 'human' })), ...o }, { update: noop, fx: noop, decide: () => new Promise(noop) });
  Object.assign(g.st, { phase: 'play', turn: 0, dir: 1, round: 1, dealer: hands.length - 1 });
  hands.forEach((h, i) => { g.st.players[i].hand = list(h); });
  g.st.discard = [take(top)]; g.st.colour = o.colour ?? g.st.discard[0].c;
  const next = list(stock); g.st.stock = o.dry ? next.reverse() : [...pool, ...next.reverse()];
  return g;
}
const card = (g, pi, t) => { const c = t === 'W' || t === 'F' ? -1 : COL[t[0]], v = t === 'W' ? 'w' : t === 'F' ? 'f' : /\d/.test(t[1]) ? +t[1] : t[1]; return g.st.players[pi].hand.find(x => x.c === c && x.v === v).i; };
const play = (g, t, colour) => { const pi = g.st.turn, a = { type: 'play', card: card(g, pi, t), colour }; assert.ok(g.valid(pi, a), `${t} should be allowed`); g.apply(pi, a); };
const n = (g, i) => g.st.players[i].hand.length;
const all = g => [...g.st.stock, ...g.st.discard, ...g.st.players.flatMap(p => p.hand)];
const whole = g => { const ids = all(g).map(c => c.i); assert.equal(ids.length, 108); assert.equal(new Set(ids).size, 108); };

test('the deck: 108 cards, 25 of each colour, 4 wilds and 4 wild draw fours, and their values', () => {
  assert.equal(DECK.length, 108);
  for (let c = 0; c < 4; c++) { const q = DECK.filter(x => x.c === c); assert.equal(q.length, 25); assert.equal(q.filter(x => x.v === 0).length, 1); for (const v of [1, 5, 9, 's', 'r', 'd']) assert.equal(q.filter(x => x.v === v).length, 2); }
  assert.equal(DECK.filter(x => x.v === 'w').length, 4); assert.equal(DECK.filter(x => x.v === 'f').length, 4);
  assert.deepEqual([7, 's', 'r', 'd', 'w', 'f'].map(v => LC.pts(DECK.find(x => x.v === v))), [7, 20, 20, 20, 50, 50]);
});

test('a card must match the colour, the number or the symbol; wilds always fit', () => {
  const g = table(['R5 B5 B7 Gs W F', 'R1 R2'], 'R9');
  assert.deepEqual(arr(LC.playable(g.st, g.st.players[0].hand, 'play')).map(c => LC.name(c)), ['Red 5', 'Wild', 'Wild Draw Four']);
  assert.equal(g.valid(0, { type: 'play', card: card(g, 0, 'B7') }), false);
  assert.equal(g.valid(1, { type: 'play', card: card(g, 1, 'R1') }), false, 'not their turn');
  assert.equal(g.valid(0, { type: 'play', card: card(g, 0, 'W') }), false, 'a wild needs a colour');
  assert.equal(g.valid(0, { type: 'play', card: card(g, 0, 'W'), colour: 7 }), false);
  play(g, 'R5'); assert.equal(g.st.turn, 1); play(g, 'R1'); play(g, 'W', 3); assert.equal(g.st.colour, 3);
  const h = table(['B5 G2', 'R1 R2'], 'R5'); play(h, 'B5'); assert.equal(h.st.colour, 3, 'same number, new colour');
  const k = table(['Bs G2 G3', 'R1 R2', 'R3 R4'], 'Rs'); play(k, 'Bs'); assert.equal(k.st.turn, 2, 'same symbol');
  const w = table(['R5 B5', 'R1 R2'], 'W', '', { colour: 3 }); assert.deepEqual(arr(LC.playable(w.st, w.st.players[0].hand, 'play')).map(c => LC.name(c)), ['Blue 5'], 'after a wild only the chosen colour counts');
});

test('Skip, Reverse and Draw Two, with three players and with two', () => {
  let g = table(['Rs R1 R2', 'R3 R4', 'R5 R6'], 'R9'); play(g, 'Rs'); assert.equal(g.st.turn, 2);
  g = table(['Rr R1 R2', 'R3 R4', 'R5 R6'], 'R9'); play(g, 'Rr'); assert.equal(g.st.turn, 2); assert.equal(g.st.dir, -1); play(g, 'R5'); assert.equal(g.st.turn, 1);
  g = table(['Rd R1 R2', 'R3 R4', 'R5 R6'], 'R9'); play(g, 'Rd'); assert.equal(n(g, 1), 4); assert.equal(g.st.turn, 2);
  for (const t of ['Rs', 'Rr', 'Rd']) { g = table([t + ' R1 R2', 'R3 R4'], 'R9'); play(g, t); assert.equal(g.st.turn, 0, t + ' gives the turn back with two players'); assert.equal(n(g, 1), t === 'Rd' ? 4 : 2); }
  whole(g);
});

test('drawing: one card, which may be played at once, but nothing else from the hand', () => {
  let g = table(['B1 R3', 'R4 R5'], 'R9', 'R7'); g.apply(0, { type: 'draw' });
  assert.equal(g.st.phase, 'drawn'); assert.equal(g.st.turn, 0);
  assert.equal(g.valid(0, { type: 'play', card: card(g, 0, 'R3') }), false); assert.equal(g.valid(0, { type: 'draw' }), false);
  play(g, 'R7'); assert.equal(g.st.turn, 1);
  g = table(['B1 B2', 'R4 R5'], 'R9', 'R7'); g.apply(0, { type: 'draw' }); g.apply(0, { type: 'keep' }); assert.equal(n(g, 0), 3); assert.equal(g.st.turn, 1); assert.equal(g.st.drawn, -1);
  g = table(['B1 B2', 'R4 R5'], 'R9', 'G7'); g.apply(0, { type: 'draw' }); assert.equal(g.st.turn, 1, 'a card that does not fit ends the turn');
  g = table(['B1 B2', 'R4 R5'], 'R9', 'G7 G8 Y1 R2'); g.st.until = true; g.apply(0, { type: 'draw' }); assert.equal(n(g, 0), 6); assert.equal(g.st.phase, 'drawn', 'house rule: draws until one fits');
});

test('an empty draw pile is made from the discard pile, keeping the top card', () => {
  const g = table(['B1 B2', 'R4 R5'], 'R9', 'G7', { dry: true }), extra = DECK.filter(c => c.c === 1).slice(0, 5).map(c => ({ ...c })); g.st.discard = [...extra, g.st.discard[0]];
  g.st.players[0].hand.push(...[]); g.draw(0, 3); assert.equal(n(g, 0), 5); assert.equal(g.st.discard.length, 1); assert.equal(LC.name(g.st.discard[0]), 'Red 9'); assert.equal(g.st.stock.length, 3);
  const e = table(['B1 B2', 'G4 G5'], 'R9', '', { dry: true });
  for (let i = 0; i < 4 && !e.st.over; i++) e.apply(e.st.turn, { type: 'draw' });
  assert.ok(e.st.over, 'nobody can play or draw: the round ends'); assert.equal(e.st.winner, 0, 'with the lowest hand');
});

test('Wild Draw Four: legal without the colour, a bluff can be challenged, a wrong challenge costs six', () => {
  let g = table(['F B1 B2', 'R3 R4', 'R5 R6'], 'R9'); play(g, 'F', 2); assert.equal(g.st.phase, 'penalty'); assert.equal(g.st.turn, 1); assert.equal(g.st.bluff, false);
  g.apply(1, { type: 'take' }); assert.equal(n(g, 1), 6); assert.equal(g.st.turn, 2); assert.equal(g.st.colour, 2);
  g = table(['F B1 B2', 'R3 R4', 'R5 R6'], 'R9'); play(g, 'F', 2); g.apply(1, { type: 'challenge' }); assert.equal(n(g, 1), 8); assert.equal(n(g, 0), 2); assert.equal(g.st.turn, 2);
  g = table(['F R1 B2', 'R3 R4', 'R5 R6'], 'R9'); play(g, 'F', 2); assert.equal(g.st.bluff, true); g.apply(1, { type: 'challenge' }); assert.equal(n(g, 0), 6); assert.equal(n(g, 1), 2); assert.equal(g.st.turn, 1, 'the challenger plays on'); assert.equal(g.st.phase, 'play');
  g = table(['F B9 Yd', 'R3 R4'], 'R9'); play(g, 'F', 2); assert.equal(g.st.bluff, false, 'holding the same number is fine: only the colour matters');
  assert.equal(g.valid(1, { type: 'play', card: card(g, 1, 'R3') }), false); whole(g);
});

test('stacking (house rule): the total passes on; off by default', () => {
  let g = table(['Rd R1 R2', 'Bd B3 B4', 'Y5 Y6'], 'R9', '', { stack: true }); play(g, 'Rd'); assert.equal(g.st.phase, 'penalty'); assert.equal(n(g, 1), 3);
  play(g, 'Bd'); assert.equal(g.st.pen.n, 4); assert.equal(g.valid(2, { type: 'challenge' }), false); g.apply(2, { type: 'take' }); assert.equal(n(g, 2), 6); assert.equal(g.st.turn, 0); assert.equal(g.st.pen, null);
  g = table(['F B1 B2', 'F B3 B4', 'Y5 Y6 Rd'], 'R9', '', { stack: true }); play(g, 'F', 3); play(g, 'F', 1); assert.equal(g.st.pen.n, 8); assert.equal(g.st.bluff, true, 'had blue');
  assert.equal(g.valid(2, { type: 'play', card: card(g, 2, 'Rd') }), false, 'only the same kind stacks');
  g.apply(2, { type: 'challenge' }); assert.equal(n(g, 1), 10); assert.equal(n(g, 2), 3); assert.equal(g.st.turn, 2);
  g = table(['Rd R1 R2', 'Bd B3 B4', 'Y5 Y6'], 'R9'); play(g, 'Rd'); assert.equal(n(g, 1), 5); assert.equal(g.st.turn, 2);
});

test('“Last card!”: before or after playing; caught in time costs two; too late once the next player moves', () => {
  let g = table(['R1 R2', 'R3 R4', 'R5 R6'], 'R9'); play(g, 'R1'); assert.equal(g.st.open, 0); assert.equal(g.grab(0), false, 'you cannot catch yourself');
  assert.equal(g.grab(2), true); assert.equal(n(g, 0), 3); assert.equal(g.st.open, -1); assert.equal(g.grab(1), false, 'only once');
  g = table(['R1 R2', 'R3 R4', 'R5 R6'], 'R9'); assert.equal(g.call(1), false, 'not on somebody else’s turn'); assert.equal(g.call(0), true); play(g, 'R1'); assert.equal(g.st.open, -1); assert.equal(g.grab(1), false); assert.ok(g.st.players[0].called);
  g = table(['R1 R2', 'R3 R4', 'R5 R6'], 'R9'); play(g, 'R1'); assert.equal(g.call(0), true); assert.equal(g.grab(1), false);
  g = table(['R1 R2', 'R3 R4', 'R5 R6'], 'R9'); play(g, 'R1'); play(g, 'R3'); assert.equal(g.st.open, 1, 'now the next player is the one to catch'); assert.equal(g.call(0), false);
  g = table(['B1 B2', 'R3 R4'], 'R9'); assert.equal(g.call(0), false, 'nothing to play, nothing to call');
  g = table(['R1 R2', 'R3 R4'], 'R9', 'B3'); g.call(0); g.apply(0, { type: 'draw' }); assert.equal(g.st.players[0].called, false, 'drawing cancels the call');
});

test('going out: scores the other hands, and a last Draw card still counts', () => {
  let g = table(['R5', 'B7 Bs W', 'Y1 Yd'], 'R9'); play(g, 'R5'); assert.ok(g.st.over); assert.equal(g.st.winner, 0); assert.equal(g.st.result.pts, 7 + 20 + 50 + 1 + 20);
  g = table(['Rd', 'R3 R4', 'R5'], 'R9'); play(g, 'Rd'); assert.equal(n(g, 1), 4); assert.ok(g.st.over);
  g = table(['F', 'R3 R4', 'R5'], 'R9'); play(g, 'F', 1); assert.equal(n(g, 1), 6); assert.ok(g.st.over); whole(g);
  g = table(['R5', 'B7 W'], 'R9', '', { to: 200 }); play(g, 'R5'); assert.equal(g.st.phase, 'roundover'); assert.equal(g.st.over, false); assert.equal(g.st.players[0].score, 57);
  g.st.players[0].score = 150; g.st.phase = 'play'; g.st.turn = 0; g.st.players[0].hand = [DECK[5]]; g.st.discard.push(DECK[6]); g.st.colour = 0; g.apply(0, { type: 'play', card: 5 }); assert.ok(g.st.over, 'reaching the target ends the game');
  assert.deepEqual(arr(g.standings()).map(r => r.pi), [0, 1]);
});

test('the first card: Skip, Reverse, Draw Two and Wild take effect, a Wild Draw Four goes back', () => {
  const seen = {};
  for (let k = 0; k < 3000; k++) {
    const g = new LastCardGame({ players: Array.from({ length: 2 + k % 7 }, (_, i) => ({ name: 'P' + i, kind: 'human' })) }, { update: noop, fx: noop }), N = g.st.players.length;
    g.deal(); whole(g); const top = g.st.discard[0], d = g.st.dealer, first = (d + 1) % N; seen[top.v] = 1;
    const want = { s: (d + 2) % N, d: (d + 2) % N, r: d }[top.v] ?? first; assert.equal(g.st.turn, want, `${N} players, first card ${top.v}`);
    assert.equal(g.st.phase, top.v === 'w' ? 'colour' : 'play'); assert.equal(g.st.dir, top.v === 'r' ? -1 : 1);
    g.st.players.forEach((p, i) => assert.equal(p.hand.length, top.v === 'd' && i === first ? 9 : 7));
    if (top.v === 'w') { g.apply(first, { type: 'colour', colour: 2 }); assert.equal(g.st.colour, 2); assert.equal(g.st.turn, first); }
  }
  assert.ok(seen.w && seen.s && seen.r && seen.d); assert.ok(!seen.f);
});

test('thousands of computer games, every size and house rule, all finish with 108 cards', async () => {
  LastCardGame.PACE = 0; let games = 0, caught = 0, bluffs = 0; const wins = [0, 0];
  for (let k = 0; k < 2240; k++) {
    const N = 2 + k % 7, o = { level: k % 3, stack: !!(k & 8), until: !!(k & 16), to: k % 40 === 0 ? 200 : 0 };
    const g = new LastCardGame({ players: Array.from({ length: N }, (_, i) => ({ name: 'P' + i, kind: 'cpu' })), ...o }, { update: noop, fx: (e) => { if (e === 'lccaught') caught++; } });
    const ap = g.apply.bind(g); let t = 0; g.apply = (pi, a) => { assert.ok(g.valid(pi, a), `${JSON.stringify(a)} in ${g.st.phase}`); if (++t > 9000) throw Error('endless game'); ap(pi, a); if (g.st.bluff) bluffs++; if (t % 9 === 0) whole(g); };
    if (o.to) g.sleep = async () => {};
    await g.loop(); assert.ok(g.st.over); whole(g); games++;
  }
  for (let k = 0; k < 1200; k++) {   // Hard beats Easy more often than not
    const g = new LastCardGame({ players: [{ name: 'A', kind: 'cpu' }, { name: 'B', kind: 'cpu' }] }, { update: noop, fx: noop }), auto = g.auto.bind(g);
    g.auto = (pi, ph) => { g.st.level = pi === 0 ? 2 : 0; return auto(pi, ph); }; await g.loop(); wins[g.st.winner]++;
  }
  LastCardGame.PACE = 1; assert.equal(games, 2240); assert.ok(caught > 50 && bluffs > 5, `${caught} caught, ${bluffs} bluffs`); assert.ok(wins[0] > wins[1] * 1.1, wins.join('–'));
});

test('a saved game carries on, and somebody who leaves is played by the computer', async () => {
  LastCardGame.PACE = 0;
  const g = new LastCardGame({ players: [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'cpu' }, { name: 'C', kind: 'human' }], to: 0 }, { update: noop, fx: noop, decide: () => new Promise(noop) });
  g.run(); await new Promise(r => setTimeout(r, 20)); const st = arr(g.st); g.stop();
  const b = LastCardGame.restore(st, { update: noop, fx: noop, decide: () => new Promise(noop) }); b.forfeit(0); b.forfeit(2); await b.run(); assert.ok(b.st.over); whole(b);
  LastCardGame.PACE = 1;
});

test('online: nobody is sent anyone else’s cards, the draw pile, the drawn card or whether a +4 was a bluff', async () => {
  const W = world(['scoreboard.js', 'mp-host.js', 'mp-games.js', 'mp-lastcard.js']); W.LastCardGame.PACE = 0.0001;
  const host = new W.RoomHost({ id: 'h', name: 'Ann' }, noop), sent = { b: [], c: [] };
  for (const id of ['b', 'c']) host.members.push({ id, name: id, chips: 0, online: true, conn: { send: m => sent[id].push(arr(m)), close: noop }, lastSeen: Date.now() });
  Object.assign(host.settings, { game: 'lastcard', bots: 2, lcStack: true, timer: 0 }); host.syncBots(); host.startGame();
  assert.equal(host.phase, 'lastcard'); const e = host.engine; let moves = 0;
  for (let k = 0; k < 4000 && !e.game.st.over; k++) {
    await new Promise(r => setTimeout(r, 0)); const p = e.pending; if (!p) continue;
    const id = e.game.st.players[p.pi].id, a = e.game.auto(p.pi, p.phase); moves++;
    host.handle(id === 'h' ? 'b' : 'c', { t: 'act', a: { type: 'draw' } });   // someone else’s tap changes nothing
    assert.ok(e.pending === p || id === (id === 'h' ? 'b' : 'c'));
    if (e.pending === p) host.handle(id, { t: 'act', a: arr(a) });
  }
  assert.ok(e.game.st.over && moves > 5); await new Promise(r => setTimeout(r, 5));
  for (const id of ['b', 'c']) {
    const views = sent[id].filter(m => m.t === 'state' && m.s.game); assert.ok(views.length > 10);
    for (const { s: { game: g } } of views) {
      const me = g.st.players.findIndex(p => p.id === id); assert.equal(g.me, me);
      assert.ok(!('stock' in g.st) && !('bluff' in g.st)); assert.ok(g.st.discard.length <= 4); assert.equal(typeof g.st.stockN, 'number');
      if (g.st.turn !== me) { assert.equal(g.st.drawn, -1); assert.equal(g.prompt, null); }
      if (!g.st.over) g.st.players.forEach((p, i) => { if (i !== me) assert.deepEqual(p.hand, []); assert.equal(typeof p.n, 'number'); });
    }
    const last = sent[id].filter(m => m.t === 'state').pop().s; assert.equal(last.over.game, 'Last Card'); assert.equal(last.over.ranking.length, 5); assert.equal(last.over.winners.length, 1);
  }
  host.rematch(); assert.equal(host.phase, 'lastcard'); assert.notEqual(host.engine, e); host.stopGame();
});

test('online: a player who is away or out of time is played for, and one who leaves becomes a computer', async () => {
  const W = world(['scoreboard.js', 'mp-host.js', 'mp-games.js', 'mp-lastcard.js']); W.LastCardGame.PACE = 0.0001;
  const real = W.setTimeout, waits = []; W.setTimeout = (f, ms, ...a) => { if (ms >= 5000) { waits.push(ms); ms = 1; } return real(f, ms, ...a); };
  const host = new W.RoomHost({ id: 'h', name: 'Ann' }, noop);
  for (const id of ['b', 'c']) host.members.push({ id, name: id, chips: 0, online: id === 'b', conn: { send: noop, close: noop }, lastSeen: Date.now() });
  Object.assign(host.settings, { game: 'lastcard', bots: 0, timer: 30 }); host.startGame(); const e = host.engine;
  e.left('b');
  for (let k = 0; k < 3000 && !e.game.st.over; k++) await new Promise(r => setTimeout(r, 1));
  assert.ok(e.game.st.over, 'the round finishes with nobody touching a phone'); whole(e.game);
  assert.equal(e.game.st.players[1].kind, 'cpu'); assert.ok(waits.includes(30000) && waits.includes(8000), waits.slice(0, 8).join()); host.stopGame();
});
