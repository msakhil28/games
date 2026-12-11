// Rules engine and computer player for Sequence.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');

function load() {
  const ctx = vm.createContext({ console, setTimeout, clearTimeout, Math, JSON, UI: { esc: s => String(s), card: () => '' } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gamelog.js'), 'utf8') + ';' + fs.readFileSync(path.join(__dirname, '..', 'sequence.js'), 'utf8') + ';this.SEQ = SEQ; this.SequenceGame = SequenceGame;', ctx);
  return ctx;
}
const { SEQ, SequenceGame } = load();
const at = (r, c) => r * 10 + c;
const C = (r, s, i = 1000 + r * 10 + '♠♥♦♣'.indexOf(s)) => ({ i, r, s });
const empty = () => Array(100).fill(-1);
const quietIo = () => ({ update() {}, fx() {}, decide: () => new Promise(() => {}) });
function game(n, six = 2) {
  const g = new SequenceGame({ players: Array.from({ length: n }, (_, i) => ({ name: 'P' + i, kind: 'human' })), six }, quietIo());
  g.deal(); g.st.turn = 0;
  return g;
}
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 2000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await tick(); } };

test('board: 100 spaces, 4 free corners, every non-Jack card exactly twice, no Jacks', () => {
  assert.equal(SEQ.BOARD.length, 100);
  assert.deepEqual([...SEQ.CORNERS], [0, 9, 90, 99]);
  assert.ok(SEQ.CORNERS.every(SEQ.isCorner));
  const count = {};
  SEQ.BOARD.forEach(c => { if (c) count[c.r + c.s] = (count[c.r + c.s] || 0) + 1; });
  assert.equal(Object.keys(count).length, 48);
  assert.ok(Object.values(count).every(n => n === 2));
  assert.ok(SEQ.BOARD.every(c => !c || c.r !== 11));
  assert.equal(SEQ.deck().length, 104);
});

test('hand sizes, teams and sequences needed follow the standard rules', () => {
  assert.deepEqual([2, 3, 4, 6, 8, 9, 10, 12].map(SEQ.handSize), [7, 6, 6, 5, 4, 4, 3, 3]);
  assert.deepEqual([2, 3, 4, 6].map(n => SEQ.teamsFor(n)), [2, 3, 2, 2]);
  assert.equal(SEQ.teamsFor(6, 3), 3);
  assert.equal(SEQ.needFor(2), 2); assert.equal(SEQ.needFor(3), 1);
  assert.ok(!SEQ.validCount(5) && SEQ.validCount(6) && !SEQ.validCount(1) && !SEQ.validCount(7));
  for (const [n, six, size, teams] of [[2, 2, 7, 2], [3, 2, 6, 3], [4, 2, 6, 2], [6, 2, 5, 2], [6, 3, 5, 3]]) {
    const g = game(n, six);
    assert.ok(g.st.players.every(p => p.hand.length === size), `${n} players get ${size} cards`);
    assert.equal(g.st.teams, teams);
    assert.deepEqual(g.st.players.map(p => p.team), g.st.players.map((_, i) => i % teams), 'partners sit alternately');
    assert.equal(g.st.deck.length, 104 - n * size);
  }
});

test('a normal card goes only on its own empty spaces', () => {
  const chips = empty();
  const spots = SEQ.spotsOf(C(5, '♦'));
  assert.equal(spots.length, 2);
  assert.deepEqual([...SEQ.targets(chips, [], 0, C(5, '♦')).cells], [...spots]);
  chips[spots[0]] = 1;
  assert.deepEqual([...SEQ.targets(chips, [], 0, C(5, '♦')).cells], [spots[1]]);
  assert.ok(!SEQ.isDead(chips, C(5, '♦')));
  chips[spots[1]] = 0;
  assert.equal(SEQ.targets(chips, [], 0, C(5, '♦')).cells.length, 0);
  assert.ok(SEQ.isDead(chips, C(5, '♦')), 'both spaces taken (by anyone) = dead');
});

test('two-eyed Jacks are wild, one-eyed Jacks remove an opponent chip that is not in a sequence', () => {
  const chips = empty();
  for (const s of ['♦', '♣']) { assert.ok(SEQ.twoEyed(C(11, s))); assert.equal(SEQ.targets(chips, [], 0, C(11, s)).cells.length, 96); }
  for (const s of ['♠', '♥']) { assert.ok(SEQ.oneEyed(C(11, s))); assert.equal(SEQ.targets(chips, [], 0, C(11, s)).cells.length, 0); }
  chips[at(4, 4)] = 0; chips[at(5, 5)] = 1;
  [51, 52, 53, 54, 55].forEach(i => { chips[i] = 1; });
  const seqs = [{ team: 1, cells: [51, 52, 53, 54, 55] }];
  const wild = SEQ.targets(chips, seqs, 0, C(11, '♣'));
  assert.equal(wild.kind, 'place'); assert.ok(!wild.cells.includes(at(4, 4)) && !wild.cells.includes(0));
  const rem = SEQ.targets(chips, seqs, 0, C(11, '♠'));
  assert.equal(rem.kind, 'remove');
  assert.deepEqual([...rem.cells], []);   // 55 = at(5,5) is in the sequence; own chip at (4,4) can't be removed
  chips[at(7, 7)] = 1;
  assert.deepEqual([...SEQ.targets(chips, seqs, 0, C(11, '♥')).cells], [at(7, 7)]);
  assert.ok(!SEQ.isDead(chips, C(11, '♠')) && !SEQ.isDead(chips, C(11, '♦')), 'Jacks are never dead');
});

test('sequences: rows, columns, diagonals and the free corners', () => {
  let chips = empty();
  [1, 2, 3].forEach(i => { chips[i] = 0; }); chips[4] = 0;
  assert.deepEqual(SEQ.newSequences(chips, [], 0, 4).map(w => [...w]), [[0, 1, 2, 3, 4]], 'corner counts for the team');
  assert.deepEqual(SEQ.newSequences(chips, [], 1, 4).map(w => [...w]), [], 'other team gets nothing from team 0 chips');
  chips = empty();
  [at(2, 7), at(3, 7), at(4, 7), at(5, 7), at(6, 7)].forEach(i => { chips[i] = 2; });
  assert.deepEqual(SEQ.newSequences(chips, [], 2, at(4, 7)).map(w => [...w]), [[27, 37, 47, 57, 67]]);
  chips = empty();
  [11, 22, 33, 44].forEach(i => { chips[i] = 1; });
  assert.deepEqual(SEQ.newSequences(chips, [], 1, 44).map(w => [...w]), [[0, 11, 22, 33, 44]], 'diagonal through a corner');
  chips = empty();
  [at(2, 6), at(3, 5), at(4, 4), at(5, 3), at(6, 2)].forEach(i => { chips[i] = 0; });
  assert.deepEqual(SEQ.newSequences(chips, [], 0, at(4, 4)).map(w => [...w]), [[26, 35, 44, 53, 62]], 'anti-diagonal');
  chips = empty(); [40, 41, 42, 43].forEach(i => { chips[i] = 0; }); chips[44] = 1;
  assert.equal(SEQ.newSequences(chips, [], 0, 43).length, 0, 'four in a row is not a sequence');
});

test('two sequences may share one chip but not two; nine in a row makes two', () => {
  let chips = empty();
  [50, 51, 52, 53, 55, 56, 57, 58].forEach(i => { chips[i] = 0; }); chips[54] = 0;
  assert.deepEqual(SEQ.newSequences(chips, [], 0, 54).map(w => [...w]), [[50, 51, 52, 53, 54], [54, 55, 56, 57, 58]]);
  chips = empty();
  [50, 51, 52, 53, 54, 55].forEach(i => { chips[i] = 0; });
  const seqs = [{ team: 0, cells: [50, 51, 52, 53, 54] }];
  assert.equal(SEQ.newSequences(chips, seqs, 0, 55).length, 0, 'a sixth chip does not make a second sequence');
  [56, 57, 58].forEach(i => { chips[i] = 0; });
  assert.deepEqual(SEQ.newSequences(chips, seqs, 0, 58).map(w => [...w]), [[54, 55, 56, 57, 58]], 'sharing exactly one chip is fine');
  // a column crossing an existing row shares one chip
  chips = empty(); [50, 51, 52, 53, 54, 12, 22, 32, 42].forEach(i => { chips[i] = 1; });
  assert.deepEqual(SEQ.newSequences(chips, [{ team: 1, cells: [50, 51, 52, 53, 54] }], 1, 42).map(w => [...w]), [[12, 22, 32, 42, 52]]);
});

test('engine: placing, removing, locked chips and the win condition (2 teams need 2, 3 teams need 1)', () => {
  const g = game(2), st = g.st, p0 = st.players[0];
  // a one-eyed Jack removes, but not from a finished sequence
  [60, 61, 62, 63, 64].forEach(i => { st.chips[i] = 1; }); st.seqs.push({ team: 1, cells: [60, 61, 62, 63, 64] }); st.chips[77] = 1;
  p0.hand[0] = C(11, '♠', 900);
  assert.ok(!g.valid(0, { type: 'play', card: 900, cell: 62 }), 'locked chip');
  assert.ok(g.valid(0, { type: 'play', card: 900, cell: 77 }));
  g.play(0, 900, 77);
  assert.equal(st.chips[77], -1); assert.equal(st.last.kind, 'remove'); assert.equal(p0.hand.length, 7, 'drew a replacement');
  assert.equal(st.turn, 1);
  // team 0: first sequence does not win in a 2-team game, the second does
  st.turn = 0; [10, 11, 12, 13].forEach(i => { st.chips[i] = 0; });
  p0.hand[0] = C(11, '♦', 901);
  g.play(0, 901, 14);
  assert.equal(g.teamSeqs(0), 1); assert.ok(!st.over);
  st.turn = 0; [41, 42, 43, 44].forEach(i => { st.chips[i] = 0; });
  p0.hand[0] = C(11, '♣', 902);
  g.play(0, 902, 40);
  assert.ok(st.over); assert.equal(st.winner, 0); assert.equal(g.teamSeqs(0), 2);

  const g3 = game(3), s3 = g3.st;
  assert.equal(s3.need, 1);
  [1, 2, 3].forEach(i => { s3.chips[i] = 2; }); s3.turn = 2;
  s3.players[2].hand[0] = C(11, '♦', 903);
  g3.play(2, 903, 4);
  assert.ok(s3.over); assert.equal(s3.winner, 2, 'one sequence (with the corner) wins with three teams');
});

test('engine: dead card swap once per turn, invalid actions fall back to a legal move', async () => {
  const prompts = [];
  const io = { update() {}, fx() {}, decide: (pi, phase, data) => new Promise(r => prompts.push({ pi, data, r })) };
  const g = new SequenceGame({ players: [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'human' }] }, io);
  g.deal(); const st = g.st; st.turn = 0;
  const dead = C(2, '♠', 950);
  SEQ.spotsOf(dead).forEach(i => { st.chips[i] = 1; });
  // the deal is random: make sure no OTHER copy of this face sits in the hand (it would be dead too and break the count below)
  const sameFace = c => c.r === dead.r && c.s === dead.s;
  st.players[0].hand[0] = dead;
  st.players[0].hand = st.players[0].hand.filter((c, k) => k === 0 || !sameFace(c));
  while (st.players[0].hand.length < 7) { const k = st.deck.findIndex(c => !sameFace(c)); st.players[0].hand.push(st.deck.splice(k, 1)[0]); }
  st.deck = st.deck.filter(c => !sameFace(c));   // …and none can be drawn later in the test either
  assert.deepEqual(g.deadCards(0).map(c => c.i), [950]);
  g.run();
  await until(() => prompts.length === 1);
  assert.equal(prompts[0].pi, 0); assert.equal(prompts[0].data.canExchange, true);
  prompts[0].r({ type: 'dead', card: 950 });
  await until(() => prompts.length === 2);
  assert.equal(prompts[1].pi, 0, 'still your turn after swapping');
  assert.equal(prompts[1].data.canExchange, false);
  assert.ok(!st.players[0].hand.some(c => c.i === 950)); assert.equal(st.players[0].hand.length, 7);
  assert.equal(st.discard[st.discard.length - 1].i, 950);
  assert.ok(!g.valid(0, { type: 'dead', card: st.players[0].hand[0].i }), 'only one swap per turn');
  prompts[1].r({ type: 'play', card: 12345, cell: 0 });   // nonsense → a legal move is made instead
  await until(() => prompts.length === 3);
  assert.equal(prompts[2].pi, 1); assert.equal(st.moves, 1); assert.equal(st.players[0].hand.length, 7);
  assert.equal(st.chips.filter(t => t === 0).length, 1);
  g.stop();
});

test('computer: completes its own sequence, blocks a four, breaks a four with a one-eyed Jack', () => {
  const b = (chips, seqs = []) => ({ chips, seqs, need: 2 });
  let chips = empty(); [10, 11, 12, 13].forEach(i => { chips[i] = 0; }); chips[at(5, 5)] = 1;
  let m = SEQ.bestMove(b(chips), 0, [C(5, '♥'), C(2, '♣')]);   // 2♣ sits at (1,4)
  assert.equal(m.cell, 14);
  chips = empty(); [41, 42, 43, 44].forEach(i => { chips[i] = 1; });
  m = SEQ.bestMove(b(chips), 0, [C(4, '♥'), C(2, '♠')]);       // 4♥ at (4,5) blocks; its other space (7,8) does not
  assert.equal(m.cell, 45);
  m = SEQ.bestMove(b(chips), 0, [C(11, '♠', 7), C(2, '♠')]);
  assert.equal(m.card, 7); assert.ok([41, 42, 43, 44].includes(m.cell));
  // with nothing urgent it keeps its Jacks
  chips = empty(); chips[55] = 1;
  m = SEQ.bestMove(b(chips), 0, [C(11, '♦', 8), C(11, '♥', 9), C(6, '♦')]);
  assert.notEqual(m.card, 8); assert.notEqual(m.card, 9);
});

test('computer players finish games quickly and never stall', async () => {
  for (const [n, six] of [[2, 2], [3, 2], [4, 2], [6, 3]]) {
    for (let k = 0; k < 4; k++) {
      const g = new SequenceGame({ players: Array.from({ length: n }, (_, i) => ({ name: 'B' + i, kind: 'cpu' })), six }, quietIo());
      g.ask = async pi => g.auto(pi);
      await g.loop();
      assert.ok(g.st.over); assert.ok(g.st.moves < 300, `${n} players, ${g.st.moves} moves`);
    }
  }
});

test('each phone only sees its own hand', () => {
  const g = game(4), v = SequenceGame.viewFor(g.st, 2);
  assert.ok(!('deck' in v)); assert.equal(v.deckN, g.st.deck.length);
  v.players.forEach((p, i) => { if (i === 2) assert.equal(p.hand.length, 6); else { assert.equal(p.hand.length, 0); assert.equal(p.n, 6); } });
  assert.equal(g.st.players[0].hand.length, 6, 'the real state is untouched');
});
