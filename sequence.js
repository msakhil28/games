// Sequence — the board-and-card game. A 10×10 board shows every card (except the Jacks) twice, with four free corners.
//  Each turn: play a card from your hand and put a chip of your team's colour on one of its two spaces, then draw.
//  Two-eyed Jacks (♦ ♣) are wild: put a chip on any empty space. One-eyed Jacks (♠ ♥) remove one opponent chip that
//  is not part of a finished sequence. A card whose two spaces are both taken is dead: swap it (once per turn).
//  Five in a row (across, down or diagonally; corners count for everyone) is a sequence; two sequences may share
//  one chip. Two teams need 2 sequences to win, three teams need 1.
//   SEQ          : board, cards and the pure rules (targets, dead cards, sequence detection, computer strategy)
//   SequenceGame : rules engine (no DOM) — runs on this phone, or on the room host for online play
//   SeqView      : draws the board, players and your hand for any player
//   Sequence     : the single-phone screen (you against computer players)
const SEQ = (() => {
  const SUITS = ['♠', '♥', '♦', '♣'];
  const SL = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const RL = { A: 1, T: 10, J: 11, Q: 12, K: 13 };
  // the standard board, row by row ('XX' = free corner)
  const LAYOUT = `XX 2S 3S 4S 5S 6S 7S 8S 9S XX
    6C 5C 4C 3C 2C AH KH QH TH TS
    7C AS 2D 3D 4D 5D 6D 7D 9H QS
    8C KS 6C 5C 4C 3C 2C 8D 8H KS
    9C QS 7C 6H 5H 4H AH 9D 7H AS
    TC TS 8C 7H 2H 3H KH TD 6H 2D
    QC 9S 9C 8H 9H TH QH QD 5H 3D
    KC 8S TC QC KC AC AD KD 4H 4D
    AC 7S 6S 5S 4S 3S 2S 2H 3H 5D
    XX AD KD QD TD 9D 8D 7D 6D XX`.trim().split(/\s+/);
  const BOARD = LAYOUT.map(k => k === 'XX' ? null : { r: RL[k[0]] || +k[0], s: SL[k[1]] });
  const CORNERS = [0, 9, 90, 99];
  const isCorner = i => BOARD[i] === null;
  const key = c => c.r + c.s;
  const SPOTS = {};   // 'r♠' → its two board indexes
  BOARD.forEach((c, i) => { if (c) (SPOTS[key(c)] ||= []).push(i); });
  const spotsOf = c => SPOTS[key(c)] || [];
  const twoEyed = c => c.r === 11 && (c.s === '♦' || c.s === '♣');
  const oneEyed = c => c.r === 11 && (c.s === '♠' || c.s === '♥');

  const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  function deck() { const d = []; let i = 0; for (let k = 0; k < 2; k++) for (const s of SUITS) for (let r = 1; r <= 13; r++) d.push({ i: i++, r, s }); return d; }

  // standard hand sizes by number of players
  const handSize = n => n <= 2 ? 7 : n <= 4 ? 6 : n <= 6 ? 5 : n <= 9 ? 4 : 3;
  // supported table sizes and how they split into teams (players sit alternately: team = seat % teams)
  const teamsFor = (n, six = 2) => n === 3 ? 3 : n === 6 ? (six === 3 ? 3 : 2) : 2;
  const validCount = n => [2, 3, 4, 6].includes(n);
  const needFor = teams => teams === 3 ? 1 : 2;
  const TEAM = ['Blue', 'Green', 'Red'];

  const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
  // every 5-cell window (as board indexes) that contains cell c, in each direction, leftmost first
  const WIN = [];
  for (let c = 0; c < 100; c++) {
    const r0 = Math.floor(c / 10), c0 = c % 10, list = [];
    for (const [dr, dc] of DIRS) for (let k = -4; k <= 0; k++) {
      const w = [];
      for (let j = 0; j < 5; j++) { const r = r0 + (k + j) * dr, cc = c0 + (k + j) * dc; if (r < 0 || r > 9 || cc < 0 || cc > 9) break; w.push(r * 10 + cc); }
      if (w.length === 5) list.push(w);
    }
    WIN.push(list);
  }

  // chips: array of 100 team numbers (-1 = empty; corners stay -1 and count for every team)
  const owns = (chips, team, i) => isCorner(i) || chips[i] === team;
  const lockedSet = seqs => { const s = new Set(); seqs.forEach(q => q.cells.forEach(i => { if (!isCorner(i)) s.add(i); })); return s; };
  const overlap = (a, b) => { let n = 0; for (const x of a) if (b.includes(x)) n++; return n; };

  // the new sequences a chip of `team` on cell c completes (chips already include it).
  // A new sequence may share at most one chip with each of the team's other sequences.
  function newSequences(chips, seqs, team, c) {
    const mine = seqs.filter(q => q.team === team).map(q => q.cells), found = [];
    for (const w of WIN[c]) {
      if (!w.every(i => owns(chips, team, i))) continue;
      if ([...mine, ...found].some(s => overlap(s, w) > 1)) continue;
      found.push(w);
    }
    return found;
  }

  const isDead = (chips, card) => card.r !== 11 && spotsOf(card).every(i => chips[i] !== -1);
  // where `card` may go for `team`: { kind: 'place' | 'remove', cells }
  function targets(chips, seqs, team, card) {
    if (twoEyed(card)) return { kind: 'place', cells: chips.map((t, i) => (t === -1 && !isCorner(i) ? i : -1)).filter(i => i >= 0) };
    if (oneEyed(card)) { const lk = lockedSet(seqs); return { kind: 'remove', cells: chips.map((t, i) => (t >= 0 && t !== team && !lk.has(i) ? i : -1)).filter(i => i >= 0) }; }
    return { kind: 'place', cells: spotsOf(card).filter(i => chips[i] === -1) };
  }

  /* ---------------- computer strategy ---------------- */
  const W_OWN = [1, 6, 24, 110, 0];      // by how many other cells of a still-open 5-window are already ours
  const W_BLOCK = [0, 1, 4, 22, 450];    // by how many cells of a window one opponent holds (4 = they finish next turn)
  const W_BREAK = [0, 0, 1, 15, 900, 900]; // removing a chip from an opponent window, by how many cells they hold there
  // score putting a chip of `team` on empty cell c
  function placeScore(b, team, c) {
    const { chips, seqs, need } = b;
    chips[c] = team;
    const made = newSequences(chips, seqs, team, c).length;
    chips[c] = -1;
    let s = 0;
    if (made) { s += 3000 * made; if (seqs.filter(q => q.team === team).length + made >= need) s += 1e6; }
    const mine = seqs.filter(q => q.team === team).map(q => q.cells);
    for (const w of WIN[c]) {
      let ownN = 0, corners = 0, foeN = 0;
      const foes = new Set();
      for (const i of w) {
        if (i === c) continue;
        if (isCorner(i)) { corners++; continue; }
        const t = chips[i];
        if (t === team) ownN++; else if (t >= 0) { foes.add(t); foeN++; }
      }
      // building: no opponent chip in the window and it could still become a new sequence
      if (!foes.size && !mine.some(m => overlap(m, w) > 1)) s += W_OWN[Math.min(4, ownN + corners)];
      // blocking: the window is held only by one opponent (plus corners)
      if (foes.size === 1 && !ownN) {
        const foe = [...foes][0];
        if (!seqs.some(q => q.team === foe && overlap(q.cells, w) > 1)) s += W_BLOCK[Math.min(4, foeN + corners)];
      }
    }
    const r = Math.floor(c / 10), col = c % 10;
    s += (4.5 - Math.max(Math.abs(r - 4.5), Math.abs(col - 4.5))) * 0.3;
    return s;
  }
  // score removing the opponent chip on cell c
  function removeScore(b, team, c) {
    const { chips, seqs } = b, foe = chips[c];
    const theirs = seqs.filter(q => q.team === foe).map(q => q.cells);
    let s = 0;
    for (const w of WIN[c]) {
      if (theirs.some(m => overlap(m, w) > 1)) continue;
      let n = 0, ok = true;
      for (const i of w) { if (isCorner(i) || chips[i] === foe) n++; else if (chips[i] !== -1) { ok = false; break; } }
      if (ok) s += W_BREAK[n];
    }
    // the freed space might help us too
    chips[c] = -1; s += placeScore(b, team, c) * 0.25; chips[c] = foe;
    return s;
  }
  // best { card, cell, score } for `team` holding `hand`, or null if nothing is playable
  function bestMove(b, team, hand) {
    const chips = [...b.chips], bb = { ...b, chips };
    let best = null;
    const cache = new Map();
    for (const card of hand) {
      const t = targets(chips, b.seqs, team, card);
      const cost = twoEyed(card) ? 40 : oneEyed(card) ? 55 : 0;
      for (const c of t.cells) {
        const k = t.kind + c;
        if (!cache.has(k)) cache.set(k, t.kind === 'remove' ? removeScore(bb, team, c) : placeScore(bb, team, c));
        const v = cache.get(k) - cost + Math.random() * 0.5;
        if (!best || v > best.score) best = { card: card.i, cell: c, score: v };
      }
    }
    return best;
  }

  return { SUITS, BOARD, CORNERS, LAYOUT, TEAM, isCorner, spotsOf, twoEyed, oneEyed, shuffle, deck, handSize, teamsFor, validCount, needFor,
    WIN, owns, lockedSet, newSequences, isDead, targets, placeScore, removeScore, bestMove };
})();

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update(), decide(pi, phase, data) → Promise<action>, fx(name, pi, extra) }
//   phase 'play' data { canExchange } → { type: 'play', card: id, cell } | { type: 'dead', card: id }
class SequenceGame {
  // players: [{ id, name, kind: 'human'|'cpu' }] in seating order; six: teams to use with 6 players (2 or 3)
  constructor({ players, six = 2 }, io) {
    this.io = io; this.gen = 0;
    const n = players.length, teams = SEQ.teamsFor(n, six);
    this.st = {
      players: players.map((p, i) => ({ id: p.id || 'p' + i, name: p.name, kind: p.kind, team: i % teams, hand: [] })),
      teams, need: SEQ.needFor(teams), handSize: SEQ.handSize(n),
      deck: [], discard: [], chips: Array(100).fill(-1), seqs: [], turn: 0, exchanged: false,
      phase: 'start', msg: 'Shuffling…', log: [], last: null, over: false, winner: -1, moves: 0, passes: 0, seq: 0,
    };
  }
  static restore(st, io) { const g = Object.create(SequenceGame.prototype); g.io = io; g.gen = 0; g.st = st; return g; }
  sleep(ms) { const g = this.gen; return new Promise((res, rej) => setTimeout(() => (g === this.gen ? res() : rej(SequenceGame.ABORT)), ms)); }
  up() { this.st.seq++; this.io.update(); }
  stop() { this.gen++; }
  log(t) { GameLog.add(this.st, t); }
  P(pi) { return this.st.players[pi]; }
  board() { const st = this.st; return { chips: st.chips, seqs: st.seqs, need: st.need }; }
  teamName(t) { const st = this.st, solo = st.teams === st.players.length, p = solo && st.players.find(q => q.team === t); return p ? p.name : SEQ.TEAM[t]; }
  teamSeqs(t) { return this.st.seqs.filter(q => q.team === t).length; }

  async ask(pi, phase, data) {
    const p = this.P(pi);
    if (p.kind === 'cpu') { await this.sleep(650 + Math.random() * 450); return this.auto(pi); }
    const g = this.gen;
    const a = await this.io.decide(pi, phase, data);
    if (g !== this.gen) throw SequenceGame.ABORT;
    return a || this.auto(pi);
  }

  async run() { try { await this.loop(); } catch (e) { if (e !== SequenceGame.ABORT) console.error(e); } }
  async loop() {
    const st = this.st;
    if (st.phase === 'start') this.deal();
    while (!st.over) await this.turn();
  }

  deal() {
    const st = this.st, d = SEQ.shuffle(SEQ.deck());
    st.players.forEach(p => { p.hand = []; });
    for (let k = 0; k < st.handSize; k++) for (const p of st.players) p.hand.push(d.pop());
    st.deck = d; st.discard = []; st.chips = Array(100).fill(-1); st.seqs = []; st.last = null;
    st.turn = Math.floor(Math.random() * st.players.length); st.exchanged = false; st.phase = 'play';
    st.msg = `Cards dealt — ${this.P(st.turn).name} starts`; this.log(st.msg);
    this.io.fx('deal', -1); this.up();
  }

  // cards that can be played right now
  playable(pi) { const st = this.st, p = this.P(pi); return p.hand.filter(c => SEQ.targets(st.chips, st.seqs, p.team, c).cells.length); }
  deadCards(pi) { const st = this.st; return this.P(pi).hand.filter(c => SEQ.isDead(st.chips, c)); }
  // is action `a` legal for player pi right now?
  valid(pi, a) {
    const st = this.st, p = this.P(pi);
    if (!a || !p || st.over || st.turn !== pi) return false;
    const card = p.hand.find(c => c.i === +a.card); if (!card) return false;
    if (a.type === 'dead') return !st.exchanged && SEQ.isDead(st.chips, card);
    if (a.type === 'play') return SEQ.targets(st.chips, st.seqs, p.team, card).cells.includes(+a.cell);
    return false;
  }

  async turn() {
    const st = this.st, pi = st.turn;
    for (let guard = 0; guard < 6 && !st.over && st.turn === pi; guard++) {
      if (!this.playable(pi).length && (st.exchanged || !this.deadCards(pi).length)) return this.pass(pi);
      let a = await this.ask(pi, 'play', { canExchange: !st.exchanged });
      if (!this.valid(pi, a)) a = this.auto(pi);
      if (!this.valid(pi, a)) return this.pass(pi);
      if (a.type === 'dead') this.exchange(pi, +a.card);
      else return this.play(pi, +a.card, +a.cell);
    }
    if (!st.over && st.turn === pi) this.pass(pi);
  }
  draw(pi) {
    const st = this.st;
    if (!st.deck.length && st.discard.length) { st.deck = SEQ.shuffle(st.discard); st.discard = []; }
    const c = st.deck.pop(); if (c) this.P(pi).hand.push(c);
  }
  takeCard(pi, id) { const h = this.P(pi).hand, k = h.findIndex(c => c.i === id); return k >= 0 ? h.splice(k, 1)[0] : null; }
  exchange(pi, id) {
    const st = this.st, p = this.P(pi), card = this.takeCard(pi, id);
    st.discard.push(card); this.draw(pi); st.exchanged = true;
    st.msg = `${p.name} swapped a dead card`; this.log(`${p.name} swapped a dead ${SequenceGame.cardName(card)}`);
    this.io.fx('card', pi); this.up();
  }
  play(pi, id, cell) {
    const st = this.st, p = this.P(pi), card = this.takeCard(pi, id);
    st.discard.push(card);
    st.moves++; st.passes = 0;
    if (SEQ.oneEyed(card)) {
      const foe = st.chips[cell]; st.chips[cell] = -1;
      st.last = { cell, team: foe, by: p.team, pi, kind: 'remove', card, n: st.moves };
      st.msg = `${p.name} removed a ${this.teamName(foe)} chip`; this.log(`${p.name} played ${SequenceGame.cardName(card)} and removed a ${this.teamName(foe)} chip`);
      this.io.fx('capture', pi);
    } else {
      st.chips[cell] = p.team;
      st.last = { cell, team: p.team, by: p.team, pi, kind: 'place', card, n: st.moves };
      const made = SEQ.newSequences(st.chips, st.seqs, p.team, cell);
      made.forEach(cells => st.seqs.push({ team: p.team, cells }));
      st.msg = made.length ? `${p.name} made a sequence${made.length > 1 ? ' — two at once' : ''}!` : `${p.name} played ${SequenceGame.cardName(card)}`;
      this.log(`${p.name} played ${SequenceGame.cardName(card)}${made.length ? ` and made ${made.length > 1 ? 'two sequences' : 'a sequence'}!` : ''}`);
      this.io.fx(made.length ? 'sequence' : 'chip', pi);
      if (this.teamSeqs(p.team) >= st.need) { this.draw(pi); return this.finish(p.team, pi); }
    }
    this.draw(pi);
    if (st.moves >= 500) return this.finish(-1, pi);
    this.advance();
  }
  pass(pi) {
    const st = this.st;
    st.passes++; st.msg = `${this.P(pi).name} has no playable card — turn passes`; this.log(st.msg);
    if (st.passes >= st.players.length * 2) return this.finish(-1, pi);
    this.advance();
  }
  advance() { const st = this.st; st.turn = (st.turn + 1) % st.players.length; st.exchanged = false; this.up(); }
  finish(team, pi) {
    const st = this.st;
    st.over = true; st.phase = 'over'; st.winner = team;
    st.msg = team < 0 ? 'No more moves — it’s a draw' : st.teams === st.players.length ? `${this.P(pi).name} wins!` : `${this.teamName(team)} team wins!`;
    this.log(st.msg);
    this.io.fx(team < 0 ? 'draw' : 'winner', team < 0 ? -1 : pi); this.up();
  }
  forfeit(pi) { const p = this.P(pi); if (p && p.kind === 'human') { p.kind = 'cpu'; this.log(`${p.name} left — a computer plays on`); } }

  /* ---------------- computer players (also used when a person's time runs out) ---------------- */
  auto(pi) {
    const st = this.st, p = this.P(pi);
    if (!st.exchanged) { const d = this.deadCards(pi)[0]; if (d) return { type: 'dead', card: d.i }; }
    const m = SEQ.bestMove(this.board(), p.team, p.hand);
    return m ? { type: 'play', card: m.card, cell: m.cell } : null;
  }

  static cardName(c) { return `${{ 1: 'A', 11: 'J', 12: 'Q', 13: 'K' }[c.r] || c.r}${c.s}`; }
  // what a given player may see: their own hand, never the deck or other hands
  static viewFor(st, me) {
    const { deck, ...rest } = st;
    return { ...rest, deckN: deck.length, players: st.players.map((p, i) => i === me ? p : { ...p, hand: [], n: p.hand.length }) };
  }
}
SequenceGame.ABORT = Symbol('abort');

/* ======================================================================================= */
/*  View                                                                                   */
/* ======================================================================================= */
const SeqView = (() => {
  const esc = s => UI.esc(s);
  const RN = r => ({ 1: 'A', 11: 'J', 12: 'Q', 13: 'K' }[r] || String(r));
  const SUIT_NAMES = { '♠': 'spades', '♥': 'hearts', '♦': 'diamonds', '♣': 'clubs' };
  const longName = c => `${{ 1: 'Ace', 11: 'Jack', 12: 'Queen', 13: 'King' }[c.r] || c.r} of ${SUIT_NAMES[c.s]}`;
  const red = s => s === '♥' || s === '♦';
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)');
  let seenMove = null;   // { k, at } — so the newest chip drops in once, even across re-renders
  const clean = n => String(n).replace(/ ?🤖/g, '');

  function cell(i, st, ctx) {
    const c = SEQ.BOARD[i], t = st.chips[i];
    const cls = ['sq-c'], lk = ctx.locked.has(i);
    let inner = '', label;
    if (!c) { cls.push('corner'); inner = '<span class="sq-free">★</span>'; label = 'Free corner'; }
    else { cls.push(red(c.s) ? 'red' : 'blk'); inner = `<span class="sq-r">${RN(c.r)}</span><span class="sq-s">${c.s}</span>`; label = longName(c); }
    if (t >= 0) {
      const last = st.last && st.last.cell === i && st.last.kind === 'place';
      let style = '';
      if (last && ctx.anim) { cls.push('fresh'); style = ` style="--d:-${ctx.anim}ms"`; }
      inner += `<i class="sq-chip t${t}${lk ? ' lk' : ''}"${style}><b class="sq-g" aria-hidden="true"></b></i>`;
      label += `, ${SEQ.TEAM[t]} chip${lk ? ' (in a sequence)' : ''}`;
    }
    if (st.last && st.last.cell === i) { cls.push(st.last.kind === 'remove' ? 'gone' : 'last'); if (st.last.kind === 'remove') label += ', chip just removed'; }
    if (ctx.tg.has(i)) { cls.push(ctx.kind === 'remove' ? 'rm' : 'tgt'); label += ctx.kind === 'remove' ? ' — tap to remove' : ' — tap to place'; }
    else if (ctx.hint.has(i)) cls.push('hint');
    const tap = ctx.tg.has(i) || (c && t === -1);
    return `<button class="${cls.join(' ')}" data-q="${i}" aria-label="${esc(label)}"${tap ? '' : ' tabindex="-1"'}>${inner}</button>`;
  }
  // lines through finished sequences
  function lines(st) {
    return st.seqs.map(q => {
      const a = q.cells[0], b = q.cells[4];
      const x = i => (i % 10) * 10 + 5.8, y = i => Math.floor(i / 10) * 10 + 5.8;   // chips sit a little right of / below the centre
      return `<line class="t${q.team}" x1="${x(a)}" y1="${y(a)}" x2="${x(b)}" y2="${y(b)}"/>`;
    }).join('');
  }
  function handCard(c, o) {
    const cls = ['sq-hc'];
    if (o.sel) cls.push('sel'); if (o.dead) cls.push('dead'); if (o.ok) cls.push('ok');
    const tag = o.dead ? '<i class="sq-tag dead">Dead</i>' : SEQ.twoEyed(c) ? '<i class="sq-tag wild"><span>2 eyes</span><span>Wild</span></i>' : SEQ.oneEyed(c) ? '<i class="sq-tag rem"><span>1 eye</span><span>Remove</span></i>' : '';
    const what = o.dead ? ' (dead card)' : SEQ.twoEyed(c) ? ' (two-eyed Jack — wild, any empty space)' : SEQ.oneEyed(c) ? ' (one-eyed Jack — removes an opponent chip)' : '';
    return `<button class="${cls.join(' ')}" data-hc="${c.i}" aria-pressed="${!!o.sel}" aria-label="${esc(longName(c) + what)}">${UI.card({ r: c.r === 1 ? 14 : c.r, s: c.s }, null, 'md')}${tag}</button>`;
  }
  // o: { me, prompt:{phase,data}|null, sel: card id | null, timer, footer }
  function html(st, o) {
    const me = st.players[o.me], you = !!(o.prompt && !st.over);
    const hand = me ? me.hand : [];
    const selCard = o.sel != null ? hand.find(c => c.i === o.sel) : null;
    const locked = SEQ.lockedSet(st.seqs);
    let tg = new Set(), hint = new Set(), kind = 'place';
    if (selCard && me) {
      const t = SEQ.targets(st.chips, st.seqs, me.team, selCard); kind = t.kind;
      t.cells.forEach(i => tg.add(i));
      if (selCard.r !== 11) SEQ.spotsOf(selCard).forEach(i => { if (!tg.has(i)) hint.add(i); });
    }
    let anim = 0;
    if (st.last && st.last.kind === 'place' && !(reduced && reduced.matches)) {
      const k = st.last.n + ':' + st.last.cell;
      if (!seenMove || seenMove.k !== k) seenMove = { k, at: Date.now() };
      const age = Date.now() - seenMove.at; if (age < 600) anim = Math.max(1, age);
    }
    const ctx = { tg, hint, kind, locked, anim };
    const teamPill = t => `<span class="sq-team t${t}${me && me.team === t ? ' mine' : ''}"><i></i>${st.teams === st.players.length ? esc(st.players.find(q => q.team === t).name) : SEQ.TEAM[t]}${me && me.team === t ? ' (you)' : ''}<b>${st.seqs.filter(q => q.team === t).length}/${st.need}</b></span>`;
    const top = st.discard[st.discard.length - 1];
    const solo = st.teams === st.players.length;
    const players = st.players.map((p, i) => `<div class="sq-p t${p.team}${st.turn === i && !st.over ? ' turn' : ''}${i === o.me ? ' me' : ''}">
        <i class="sq-dot"></i><b>${esc(clean(p.name))}${p.kind === 'cpu' ? ' <small>🤖</small>' : ''}</b><small>${i === o.me ? hand.length : p.n ?? p.hand.length} cards${solo ? ` · ${st.seqs.filter(q => q.team === p.team).length}/${st.need} seq` : ''}</small></div>`).join('');
    // action line
    let act = '';
    if (me && !st.over) {
      if (!you) act = `<span class="sq-wait">${esc(clean(st.players[st.turn]?.name || ''))} is thinking…</span>`;
      else if (!selCard) act = `<span class="your-turn">Your turn — pick a card${o.timer || ''}</span>`;
      else if (kind === 'place' && SEQ.isDead(st.chips, selCard)) act = `<span class="sq-tip">Dead card — both spaces are taken.</span>${o.prompt.data && o.prompt.data.canExchange ? '<button class="b b-raise small-b2" data-sx="swap">Swap it</button>' : '<span class="sq-tip">One swap per turn.</span>'}`;
      else if (!tg.size) act = `<span class="sq-tip">${kind === 'remove' ? 'One-eyed Jack — no eligible opponent chip right now.' : 'Nowhere to play this card.'}</span>`;
      else act = `<span class="your-turn">${kind === 'remove' ? 'One-eyed Jack — tap an unprotected opponent chip' : SEQ.twoEyed(selCard) ? 'Two-eyed Jack — wild, tap any empty space' : 'Tap a glowing space'}${o.timer || ''}</span>`;
    }
    const deadSet = new Set(me ? hand.filter(c => SEQ.isDead(st.chips, c)).map(c => c.i) : []);
    const canPlay = c => !!me && SEQ.targets(st.chips, st.seqs, me.team, c).cells.length > 0;
    return `<div class="seq${you ? ' you' : ''}">
      <div class="sq-side">
        <div class="sq-players">${players}</div>
        <div class="sq-info">${solo ? '' : `<div class="sq-teams">${Array.from({ length: st.teams }, (_, t) => teamPill(t)).join('')}</div>`}
          <div class="sq-piles"><span class="sq-deck" aria-label="${st.deckN ?? 0} cards left in the deck"><i></i>${st.deckN ?? 0}</span>${top ? `<span class="sq-disc" aria-label="Last card played: ${esc(longName(top))}">${UI.card({ r: top.r === 1 ? 14 : top.r, s: top.s }, null, 'sm')}</span>` : ''}</div></div>
        <div class="sq-msg" role="status">${esc(clean(st.msg))}</div>
      </div>
      <div class="sq-board-wrap"><div class="sq-board${selCard ? ' picking' : ''}">
        ${SEQ.BOARD.map((_, i) => cell(i, st, ctx)).join('')}
        <svg class="sq-lines" viewBox="0 0 100 100" aria-hidden="true">${lines(st)}</svg>
      </div></div>
      ${st.over ? resultHTML(st, o) : ''}
      ${me && !st.over ? `<div class="sq-dock">
        <div class="sq-hand" role="group" aria-label="Your hand">${hand.map(c => handCard(c, { sel: o.sel === c.i, dead: deadSet.has(c.i), ok: you && canPlay(c) })).join('')}</div>
        <div class="sq-act">${act}</div>
      </div>` : !me && !st.over ? '<p class="hint">You’re watching this game.</p>' : ''}
      ${o.footer ? `<div class="sq-foot">${o.footer}</div>` : ''}
    </div>`;
  }
  function resultHTML(st, o) {
    const me = st.players[o.me], solo = st.teams === st.players.length;
    const won = me && st.winner === me.team;
    const head = st.winner < 0 ? 'Draw' : won ? (solo ? 'You win!' : 'Your team wins!') : solo ? `${esc(clean(st.players.find(p => p.team === st.winner).name))} wins` : `${SEQ.TEAM[st.winner]} team wins`;
    const rows = Array.from({ length: st.teams }, (_, t) => `<div class="sq-row t${t}${t === st.winner ? ' win' : ''}"><i></i><span>${solo ? '' : `<b>${SEQ.TEAM[t]}</b> · `}${st.players.filter(p => p.team === t).map(p => esc(clean(p.name))).join(', ')}</span><b>${st.seqs.filter(q => q.team === t).length} seq</b></div>`).join('');
    return `<div class="sq-result${won ? ' won' : ''}"><h3>${st.winner >= 0 ? (won ? '🏆 ' : '') : ''}${head}</h3>${rows}<small>${st.moves} cards played</small></div>`;
  }
  return { html };
})();

// taps on the Sequence table. ui: { sel: card id | null }; act(action) delivers an action to the engine (or the host)
function sequenceClick(b, st, me, prompt, ui, act) {
  const p = st.players[me]; if (!p || st.over) return false;
  if (b.dataset.hc !== undefined) { const id = +b.dataset.hc; ui.sel = ui.sel === id ? null : id; return true; }
  if (b.dataset.sx === 'swap') {
    if (prompt && ui.sel != null) { const id = ui.sel; ui.sel = null; act({ type: 'dead', card: id }); }
    return true;
  }
  if (b.dataset.q !== undefined) {
    const q = +b.dataset.q, card = p.hand.find(c => c.i === ui.sel);
    if (card && prompt && SEQ.targets(st.chips, st.seqs, p.team, card).cells.includes(q)) { ui.sel = null; act({ type: 'play', card: card.i, cell: q }); return true; }
    // otherwise: pick the card from your hand that belongs on this space (a normal card first, else nothing)
    const bc = SEQ.BOARD[q];
    if (bc) { const m = p.hand.find(c => c.r === bc.r && c.s === bc.s); if (m) { ui.sel = m.i; return true; } }
    if (card) { ui.sel = null; return true; }
    return true;
  }
  return false;
}

/* ======================================================================================= */
/*  Single-phone screen                                                                    */
/* ======================================================================================= */
const Sequence = (() => {
  const KEY = 'cardroom.sequence';
  const CPU = ['Nisha', 'Leo', 'Priya', 'Omar', 'Tara'];
  // table modes: players + teams with 6
  const MODES = { 2: [2, 2, '2 players · you vs 1'], 3: [3, 2, '3 players · everyone for themselves'], 4: [4, 2, '4 players · 2 teams of 2'], 6: [6, 2, '6 players · 2 teams of 3'], 63: [6, 3, '6 players · 3 teams of 2'] };
  let el = null, game = null, waiter = null, ui = { sel: null };
  let setup = load('setup') || { mode: 2 };
  function load(k) { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } }
  function save() { try { if (game) localStorage.setItem(KEY + '.game', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }
  const io = {
    update() { save(); draw(); },
    decide(pi, phase, data) { return new Promise(r => { waiter = { r, phase, data }; draw(); navigator.vibrate?.(60); Sfx.turn(); }); },
    fx(name, pi) {
      const mine = pi >= 0 && game && game.st.players[pi] && game.st.players[pi].team === game.st.players[0].team;
      if (name === 'deal') Sfx.deal();
      else if (name === 'chip') Sfx.chip();
      else if (name === 'capture') Sfx.capture();
      else if (name === 'card') Sfx.flip();
      else if (name === 'sequence') { if (mine) UI.burst('Sequence!', 'win'); else Sfx.chips(); }
      else if (name === 'winner') { if (mine) UI.burst(game.st.teams === game.st.players.length ? 'You win!' : 'Your team wins!', 'big'); else Sfx.lose(); }
    },
  };
  function draw() {
    if (!el || !game) return;
    const st = game.st, me = st.players[0];
    if (ui.sel != null && !me.hand.some(c => c.i === ui.sel)) ui.sel = null;
    const y = el.scrollTop;
    el.innerHTML = SeqView.html(SequenceGame.viewFor(st, 0), { me: 0, prompt: waiter && { phase: waiter.phase, data: waiter.data }, sel: ui.sel,
      footer: st.over ? '<button class="b b-raise big" data-k="again">Play again</button><button class="b b-ghost wide small-b2" data-k="menu">Change setup</button>' : '<button class="b b-ghost wide small-b2" data-k="menu">Setup / quit</button>' });
    el.scrollTop = y;
  }
  function renderSetup() {
    const saved = load('game');
    el.innerHTML = `<div class="ludo-setup">
      <div class="ludo-hero biz-hero sq-hero"><i class="sq-chip t0"></i><i class="sq-chip t1"></i><i class="sq-chip t2"></i></div>
      <h2 class="wordmark small">Sequence</h2>
      <p class="tagline">Five in a row</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone — create a room and pick Sequence</small></div><span class="go">›</span></a>
      <div class="or"><span>or play against the computer</span></div>
      <div class="opts">
        <label>Table <select data-o="mode">${Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${String(setup.mode) === k ? 'selected' : ''}>${m[2]}</option>`).join('')}</select></label>
      </div>
      <p class="hint small">Play a card, put your chip on one of its two spaces on the board, then draw. Get <b>five in a row</b> — across, down or diagonally — for a sequence; the four ★ corners count for everyone. Two teams need <b>2 sequences</b>, three teams need <b>1</b>. <b>Two-eyed Jacks</b> (♦ ♣) are wild; <b>one-eyed Jacks</b> (♠ ♥) remove an opponent chip that is not in a sequence. A card whose two spaces are taken is <b>dead</b> — swap it, once per turn. Partners sit alternately.</p>
      ${saved && !saved.over ? '<button class="b b-ghost wide" data-k="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-k="start">Start game</button>
    </div>`;
  }
  function start(st) {
    game?.stop(); waiter = null; ui = { sel: null };
    const m = MODES[setup.mode] || MODES[2];
    game = st ? SequenceGame.restore(st, io) : new SequenceGame({ players: [{ name: 'You', kind: 'human' }, ...CPU.slice(0, m[0] - 1).map(n => ({ name: n + ' 🤖', kind: 'cpu' }))], six: m[1] }, io);
    save(); draw(); game.run();
  }
  const act = a => { const w = waiter; if (w) { waiter = null; w.r(a); } return true; };
  function onClick(e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (!game) {
      if (b.dataset.k === 'start') return start();
      if (b.dataset.k === 'resume') return start(load('game'));
      return;
    }
    const k = b.dataset.k;
    if (k === 'again') return start();
    if (k === 'menu') { const go = () => { game.stop(); save(); game = null; waiter = null; renderSetup(); }; if (!game.st.over) UI.ask('Leave this game? It is saved — you can resume it later.', 'Leave').then(ok => ok && go()); else go(); return; }
    if (sequenceClick(b, game.st, 0, waiter && { phase: waiter.phase, data: waiter.data }, ui, act)) draw();
  }
  function onChange(e) { const o = e.target.dataset.o; if (o) { setup[o] = +e.target.value; save(); } }
  function mount(container) { el = container; el.onclick = onClick; el.onchange = onChange; game = null; renderSetup(); }
  function unmount() { game?.stop(); if (game && !game.st.over) save(); game = null; waiter = null; if (el) el.onclick = el.onchange = null; el = null; }
  return { mount, unmount, get game() { return game; } };
})();
