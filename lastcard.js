// Last Card — the Uno-style card game: match the colour, number or symbol and be the first to run out of cards.
//   LC           : the 108-card deck and the matching rules (no DOM)
//   LastCardGame : rules engine and computer players — runs on this phone, or on the room host for online play
//   LastCardView : the table and your hand, for any player
//   LastCard     : the single-phone screen (you against computer players)
// A card is { i, c, v }: i = its own number in the deck, c = colour 0–3 (red, yellow, green, blue) or -1 for a wild,
// v = 0–9, 's' skip, 'r' reverse, 'd' draw two, 'w' wild, 'f' wild draw four.
const LC = (() => {
  const COLOURS = ['red', 'yellow', 'green', 'blue'];
  const VNAME = { s: 'Skip', r: 'Reverse', d: 'Draw Two', w: 'Wild', f: 'Wild Draw Four' };
  const cap = s => s[0].toUpperCase() + s.slice(1);
  const wild = c => c.c < 0;
  const name = c => wild(c) ? VNAME[c.v] : `${cap(COLOURS[c.c])} ${VNAME[c.v] || c.v}`;
  function deck() {
    const d = [];
    for (let c = 0; c < 4; c++) for (const v of [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 's', 's', 'r', 'r', 'd', 'd']) d.push({ i: d.length, c, v });
    for (const v of ['w', 'f']) for (let k = 0; k < 4; k++) d.push({ i: d.length, c: -1, v });
    return d;
  }
  const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pts = c => wild(c) ? 50 : typeof c.v === 'number' ? c.v : 20;
  const sum = h => h.reduce((a, c) => a + pts(c), 0);
  // may this card go on the pile? (a Wild Draw Four always may, but doing it while holding the colour is a bluff that can be challenged)
  const fits = (c, top, colour) => wild(c) || c.c === colour || (!wild(top) && c.v === top.v);
  const order = c => (wild(c) ? 90 + (c.v === 'f') : c.c * 20 + (typeof c.v === 'number' ? c.v : 10 + 'srd'.indexOf(c.v)));
  const sort = h => [...h].sort((a, b) => order(a) - order(b) || a.i - b.i);
  // which cards of this hand the player may put down right now, given what the game is waiting for
  function playable(st, hand, phase, drawn) {
    const top = st.discard[st.discard.length - 1]; if (!top) return [];
    if (phase === 'penalty') return st.stack && st.pen ? hand.filter(c => c.v === st.pen.v) : [];
    if (phase === 'drawn') return hand.filter(c => c.i === drawn);
    return phase === 'play' ? hand.filter(c => fits(c, top, st.colour)) : [];
  }
  return { COLOURS, VNAME, cap, wild, name, deck, shuffle, pts, sum, fits, sort, playable };
})();

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update(), decide(pi, phase, data) → Promise<action>, fx(name, pi, extra) }
//   phase 'colour'   the first card turned up was a Wild            → { type: 'colour', colour }
//   phase 'play'                                                     → { type: 'play', card, colour? } | { type: 'draw' }
//   phase 'drawn'    the card just drawn fits                        → { type: 'play', card, colour? } | { type: 'keep' }
//   phase 'penalty'  st.pen = { v, n }: a draw card is aimed at you  → { type: 'take' } | { type: 'challenge' } | { type: 'play', … } (stacking)
// At any moment: call(pi) says "Last card!", grab(by) catches the player in st.open who forgot to.
class LastCardGame {
  constructor({ players, to = 0, level = 1, stack = false, until = false }, io) {
    this.io = io; this.gen = 0;
    this.st = {
      players: players.map((p, i) => ({ id: p.id || 'p' + i, name: p.name, kind: p.kind, hand: [], score: 0, called: false, no: -1 })),
      to, level, stack, until, round: 0, dealer: Math.floor(Math.random() * players.length), dir: 1, turn: -1, phase: 'start',
      stock: [], discard: [], colour: -1, drawn: -1, pen: null, bluff: false, open: -1, idle: 0,
      msg: 'Shuffling…', log: [], last: { n: 0, t: '', pi: -1, k: 0 }, result: null, nextAt: 0, nextNow: false, over: false, winner: -1, seq: 0,
    };
  }
  static restore(st, io) { const g = Object.create(LastCardGame.prototype); g.io = io; g.gen = 0; g.st = st; return g; }
  sleep(ms) {
    const g = this.gen; ms *= LastCardGame.PACE;
    return new Promise((res, rej) => { const f = () => (g === this.gen ? res() : rej(LastCardGame.ABORT)); if (ms > 0) setTimeout(f, ms); else queueMicrotask(f); });
  }
  up() { this.st.seq++; this.io.update(); }
  stop() { this.gen++; }
  say(t) {
    if (this.st.players.some(p => p.name === 'You')) {   // on one phone the person is called "You": "You draw", not "You draws"
      const V = { draws: 'draw', misses: 'miss', chooses: 'choose', starts: 'start', passes: 'pass', was: 'were' };
      t = t.split(/(?<=[.:!] )/).map(x => x.replace(/\bYou .*/, y => y.replace(/\b(draws|misses|chooses|starts|passes|was)\b/g, v => V[v]))).join('').replace(/caught You/, 'caught you');
    }
    this.st.msg = t; GameLog.add(this.st, t);
  }
  P(pi) { return this.st.players[pi]; }
  next(from, k = 1) { const st = this.st, n = st.players.length; return (((from + st.dir * k) % n) + n) % n; }
  top() { const d = this.st.discard; return d[d.length - 1]; }
  mark(t, pi, k = 1) { this.st.last = { n: this.st.last.n + 1, t, pi, k }; }

  async run() {
    if (this.st.open >= 0) this.watch();
    try { await this.loop(); } catch (e) { if (e !== LastCardGame.ABORT) console.error(e); }
  }
  async loop() {
    const st = this.st;
    while (!st.over) {
      if (st.phase === 'start') this.deal();
      else if (st.phase === 'roundover') {
        const humans = st.players.some(p => p.kind === 'human');
        while (humans && !st.nextNow && Date.now() < st.nextAt) await this.sleep(250);
        if (!humans) await this.sleep(2500);
        st.nextNow = false; st.phase = 'start';
      } else {
        const pi = st.turn, a = await this.ask(pi, st.phase);
        this.apply(pi, a);
      }
    }
  }
  nextRound() { if (this.st.phase === 'roundover') this.st.nextNow = true; }
  async ask(pi, phase) {
    const g = this.gen;
    if (phase === 'penalty' && this.st.pen.v === 'd' && !LC.playable(this.st, this.P(pi).hand, phase).length) { await this.sleep(700); return { type: 'take' }; }   // nothing to decide
    if (this.P(pi).kind === 'cpu') {
      await this.sleep((phase === 'drawn' ? 700 : 900) + Math.random() * 500);
      if (this.st.open >= 0 && this.st.open !== pi) await this.sleep(1900);   // somebody forgot to call: leave people time to notice
      return this.auto(pi, phase);
    }
    const a = await this.io.decide(pi, phase, {});
    if (g !== this.gen) throw LastCardGame.ABORT;
    return a;
  }

  /* ---------------- dealing and drawing ---------------- */
  deal() {
    const st = this.st, n = st.players.length, d = LC.shuffle(LC.deck());
    st.round++; if (st.round > 1) st.dealer = (st.dealer + 1) % n;
    Object.assign(st, { dir: 1, colour: -1, drawn: -1, pen: null, bluff: false, open: -1, idle: 0, result: null, phase: 'play' });
    st.players.forEach(p => { p.hand = d.splice(-7); p.called = false; p.no = -1; });
    while (d[d.length - 1].v === 'f') d.splice(Math.floor(Math.random() * d.length), 0, d.pop());   // a Wild Draw Four can't start the pile
    const c = d.pop(); st.discard = [c]; st.stock = d; st.colour = c.c;
    this.mark('deal', -1); this.io.fx('lcdeal', -1);
    const dealer = this.P(st.dealer).name, first = this.next(st.dealer);
    const head = `${st.to ? `Round ${st.round}: ` : ''}${dealer} dealt and turned up ${LC.name(c)}.`;
    if (c.v === 'w') { st.turn = first; st.phase = 'colour'; this.say(`${head} ${this.P(first).name} chooses the colour`); }
    else if (c.v === 'd') { const k = this.draw(first, 2).length; st.turn = this.next(first); this.say(`${head} ${this.P(first).name} draws ${k} and misses a turn`); }
    else if (c.v === 's') { st.turn = this.next(first); this.say(`${head} ${this.P(first).name} misses a turn`); }
    else if (c.v === 'r') { st.dir = -1; st.turn = st.dealer; this.say(`${head} Play goes the other way and ${dealer} starts`); }
    else { st.turn = first; this.say(`${head} ${this.P(first).name} starts`); }
    this.up();
  }
  // Takes up to n cards; when the draw pile runs out, everything under the top card of the discard pile is shuffled into a new one.
  draw(pi, n) {
    const st = this.st, p = this.P(pi), got = [];
    for (let k = 0; k < n; k++) {
      if (!st.stock.length && st.discard.length > 1) { const top = st.discard.pop(); st.stock = LC.shuffle(st.discard); st.discard = [top]; GameLog.add(st, 'The discard pile was shuffled into a new draw pile'); }
      const c = st.stock.pop(); if (!c) break;
      p.hand.push(c); got.push(c);
    }
    if (got.length) { if (p.hand.length !== 1) p.called = false; this.mark('draw', pi, got.length); this.io.fx('lcdraw', pi); }
    if (st.open === pi && p.hand.length !== 1) st.open = -1;
    return got;
  }

  /* ---------------- turns ---------------- */
  valid(pi, a) {
    const st = this.st; if (!a || pi !== st.turn) return false;
    if (st.phase === 'colour') return a.type === 'colour' && Number.isInteger(a.colour) && a.colour >= 0 && a.colour < 4;
    if (a.type === 'play') {
      const c = LC.playable(st, this.P(pi).hand, st.phase, st.drawn).find(x => x.i === a.card);
      return !!c && (!LC.wild(c) || (Number.isInteger(a.colour) && a.colour >= 0 && a.colour < 4));
    }
    return ({ play: ['draw'], drawn: ['keep'], penalty: st.pen && st.pen.v === 'f' ? ['take', 'challenge'] : ['take'] }[st.phase] || []).includes(a.type);
  }
  apply(pi, a) {
    const st = this.st, p = this.P(pi);
    if (!this.valid(pi, a)) a = this.auto(pi, st.phase);
    st.open = -1;   // someone has moved on: too late to catch whoever forgot to call
    if (a.type === 'colour') { st.colour = a.colour; st.phase = 'play'; this.say(`${p.name} chose ${LC.COLOURS[a.colour]}`); this.up(); return; }
    if (a.type === 'play') return this.play(pi, a.card, a.colour);
    if (a.type === 'draw') return this.drawTurn(pi);
    if (a.type === 'keep') { this.say(`${p.name} drew a card and kept it`); return this.pass(pi); }
    if (a.type === 'challenge') return this.challenge(pi);
    this.take(pi);
  }
  pass(pi) { this.st.drawn = -1; const p = this.P(pi); if (p.hand.length !== 1) p.called = false; this.go(this.next(pi)); }
  go(pi) { const st = this.st; st.turn = pi; st.phase = st.pen ? 'penalty' : 'play'; this.up(); }

  drawTurn(pi) {
    const st = this.st, p = this.P(pi); let c = null, n = 0;
    if (!LC.playable(st, p.hand, 'play').length) p.no = st.colour;   // everyone saw that they had nothing in this colour
    do { [c] = this.draw(pi, 1); if (c) n++; } while (c && st.until && !LC.fits(c, this.top(), st.colour));
    if (n) { st.last.k = n; st.idle = 0; }
    if (c && LC.fits(c, this.top(), st.colour)) { st.drawn = c.i; st.phase = 'drawn'; this.say(`${p.name} drew ${n > 1 ? n + ' cards' : 'a card'}`); this.up(); return; }
    this.say(n ? `${p.name} drew ${n > 1 ? n + ' cards' : 'a card'}` : `No cards left to draw: ${p.name} passes`);
    if (!n && ++st.idle >= st.players.length * 2) return this.blocked();
    this.pass(pi);
  }
  play(pi, id, colour) {
    const st = this.st, p = this.P(pi), k = p.hand.findIndex(c => c.i === id), c = p.hand[k], n = st.players.length;
    // the +4 rule: only legal when you hold no card of the colour in play (kept secret until somebody challenges)
    st.bluff = c.v === 'f' && p.hand.some(x => x.c === st.colour);
    p.hand.splice(k, 1); st.discard.push(c); st.drawn = -1; st.idle = 0; p.no = -1;
    st.colour = LC.wild(c) ? colour : c.c;
    this.mark('play', pi); this.io.fx('lcplay', pi, c.v);
    let line = `${p.name} played ${LC.name(c)}${LC.wild(c) ? ` and chose ${LC.COLOURS[colour]}` : ''}`;
    const victim = this.next(pi), vn = this.P(victim).name, add = c.v === 'd' ? 2 : c.v === 'f' ? 4 : 0, pile = add + (st.pen ? st.pen.n : 0);
    st.pen = null;
    if (!p.hand.length) {   // out! a last Draw card still counts, and the cards are added up afterwards
      if (add) line += `. ${vn} draws ${this.draw(victim, pile).length}`;
      this.say(line); return this.endRound(pi);
    }
    if (p.hand.length === 1) { if (p.called) { line += '. “Last card!”'; this.io.fx('lccall', pi); } else st.open = pi; }
    else p.called = false;
    let step = 1;
    if (c.v === 'r') { if (n > 2) { st.dir *= -1; line += '. Play turns round'; } else { step = 2; line += `. ${vn} misses a turn`; } }
    else if (c.v === 's') { step = 2; line += `. ${vn} misses a turn`; }
    else if (c.v === 'd' && !st.stack) { line += `. ${vn} draws ${this.draw(victim, 2).length} and misses a turn`; step = 2; }
    else if (add) st.pen = { v: c.v, n: pile, by: pi };
    this.say(line);
    this.go(this.next(pi, step));
    if (st.open >= 0) this.watch();
  }
  take(pi) {
    const st = this.st, n = this.draw(pi, st.pen.n).length;
    st.pen = null; st.bluff = false; this.say(`${this.P(pi).name} draws ${n} and misses a turn`); this.pass(pi);
  }
  // "You could have played that colour!" Right: they draw the cards themselves and you play on. Wrong: you draw two extra and miss your turn.
  challenge(pi) {
    const st = this.st, { by, n } = st.pen, me = this.P(pi).name, them = this.P(by).name, right = st.bluff;
    st.pen = null; st.bluff = false;
    if (right) { const k = this.draw(by, n).length; this.say(`${me} challenged and was right: ${them} had the colour and draws ${k}`); this.io.fx('lccaught', by); this.go(pi); }
    else { const k = this.draw(pi, n + 2).length; this.say(`${me} challenged but the card was fair: ${me} draws ${k} and misses a turn`); this.io.fx('lccaught', pi); this.pass(pi); }
  }

  /* ---------------- "Last card!" ---------------- */
  // On your turn with two cards left (just before playing), or right after playing if nobody has caught you yet.
  call(pi) {
    const st = this.st, p = this.P(pi); if (!p || p.called || st.over) return false;
    const early = p.hand.length === 2 && st.turn === pi && (st.phase === 'play' || st.phase === 'drawn' || st.phase === 'penalty') && LC.playable(st, p.hand, st.phase, st.drawn).length > 0;
    if (!early && st.open !== pi) return false;
    p.called = true;
    if (st.open === pi) { st.open = -1; this.say(`${p.name}: “Last card!”`); this.io.fx('lccall', pi); }
    this.up(); return true;
  }
  grab(by) {
    const st = this.st, pi = st.open; if (pi < 0 || pi === by || !this.P(by) || st.over) return false;
    st.open = -1; const k = this.draw(pi, 2).length;
    this.say(`${this.P(by).name} caught ${this.P(pi).name} not saying “Last card!”: ${k} more cards`);
    this.io.fx('lccaught', pi); this.up(); return true;
  }
  // computer players may notice that somebody forgot, after a fair moment
  async watch() {
    const st = this.st, who = st.open, mark = st.last.n;
    const bots = st.players.map((p, i) => i).filter(i => i !== who && this.P(i).kind === 'cpu');
    if (!bots.length || Math.random() > [0.3, 0.65, 0.95][st.level]) return;
    try { await this.sleep(1900 + Math.random() * 700); } catch { return; }
    if (st.open === who && st.last.n === mark) this.grab(bots[Math.floor(Math.random() * bots.length)]);
  }

  /* ---------------- scoring ---------------- */
  // nobody can play and there is nothing left to draw: the lowest hand wins the round
  blocked() { const s = this.st.players.map(p => LC.sum(p.hand)); this.say('Nobody can play and there are no cards left to draw'); this.endRound(s.indexOf(Math.min(...s))); }
  endRound(w) {
    const st = this.st, left = st.players.map(p => LC.sum(p.hand)), won = left.reduce((a, b, i) => a + (i === w ? 0 : b), 0), p = this.P(w);
    p.score += won;
    st.result = { winner: w, pts: won, left };
    Object.assign(st, { turn: -1, pen: null, bluff: false, drawn: -1, open: -1 });
    const s = p.name === 'You' ? '' : 's';
    if (!st.to || p.score >= st.to) {
      st.over = true; st.phase = 'over'; st.winner = w;
      this.say(st.to ? `${p.name} win${s} the game with ${p.score} points` : `${p.name} win${s}!`); this.io.fx('winner', w);
    } else {
      st.phase = 'roundover'; st.nextAt = Date.now() + 30000; st.nextNow = false;
      this.say(`${p.name} win${s} the round and score${s} ${won} points`); this.io.fx('lcround', w);
    }
    this.up();
  }
  // final places: by points in a longer game, by the value of the cards still held after a single round
  standings() {
    const st = this.st, v = i => st.to ? -st.players[i].score : i === st.winner ? -1 : st.result.left[i];
    return st.players.map((p, i) => ({ pi: i, id: p.id, name: p.name, v: v(i), detail: st.to ? `${p.score} points` : !p.hand.length ? 'out of cards' : `${p.hand.length} card${p.hand.length === 1 ? '' : 's'} left · ${st.result.left[i]} points` })).sort((a, b) => a.v - b.v);
  }
  forfeit(pi) { const p = this.P(pi); if (p && p.kind === 'human') { p.kind = 'cpu'; GameLog.add(this.st, `${p.name} left. A computer plays on`); } }

  /* ---------------- computer players (also used when a person's time runs out) ---------------- */
  // They use only what a person at the table could know: their own cards, how many the others hold, and who had to draw on which colour.
  auto(pi, phase) {
    const st = this.st, p = this.P(pi), lv = p.kind === 'cpu' ? st.level : 1, hand = p.hand, nx = this.P(this.next(pi));
    const colour = (skip = -1) => {   // our most useful colour; Hard steers towards one the next player couldn't follow
      if (lv === 0) return Math.floor(Math.random() * 4);
      const w = [0, 1, 2, 3].map(c => hand.reduce((a, x) => a + (x.c === c && x.i !== skip ? 10 + LC.pts(x) / 4 : 0), Math.random()) + (lv === 2 && nx.no === c ? 9 : 0));
      return w.indexOf(Math.max(...w));
    };
    if (phase === 'colour') return { type: 'colour', colour: colour() };
    let ok = LC.playable(st, hand, phase, st.drawn);
    if (phase === 'penalty') {
      if (ok.length && (lv < 2 || st.pen.v === 'd' || st.pen.n >= 8)) { this.sayLast(p, lv); return { type: 'play', card: ok[0].i, colour: colour(ok[0].i) }; }
      if (st.pen.v !== 'f') return { type: 'take' };
      const held = this.P(st.pen.by).hand.length;   // the more cards they hold, the likelier it is that one had the colour
      return { type: Math.random() < [0.04, held >= 5 ? 0.18 : 0.06, held >= 7 ? 0.3 : held >= 4 ? 0.12 : 0.02][lv] ? 'challenge' : 'take' };
    }
    const bluff = hand.some(c => c.c === st.colour);
    ok = ok.filter(c => c.v !== 'f' || !bluff || (lv === 2 && nx.hand.length <= 2 && Math.random() < 0.3) || (lv === 0 && Math.random() < 0.1));
    if (!ok.length) return { type: phase === 'drawn' ? 'keep' : 'draw' };
    let best = ok[0], top = -1e9;
    for (const c of ok) {
      let v = Math.random() * [40, 6, 2][lv];
      if (lv) {
        const danger = nx.hand.length <= 2, act = ['s', 'd', 'f'].includes(c.v) || (c.v === 'r' && (st.players.length === 2 || this.P(this.next(pi, -1)).hand.length > 2));
        v += LC.wild(c) ? (hand.length <= 2 ? 30 : -25) : 12 + LC.pts(c) / 3 + hand.filter(x => x !== c && x.c === c.c).length * 3;
        if (act) v += danger ? 45 : lv === 2 && !LC.wild(c) ? 4 : 0;
        if (lv === 2 && !LC.wild(c) && nx.no === c.c) v += 6;
        if (lv === 2 && LC.wild(c) && Math.min(...st.players.filter(q => q !== p).map(q => q.hand.length)) <= 2) v += 30;   // don't get caught with 50 points
      }
      if (v > top) { top = v; best = c; }
    }
    this.sayLast(p, lv);
    return { type: 'play', card: best.i, colour: colour(best.i) };
  }
  sayLast(p, lv) { if (p.hand.length === 2 && (p.kind !== 'cpu' || Math.random() > [0.35, 0.08, 0][lv])) p.called = true; }

  // What one player may see: their own hand and how many cards the others hold. Never the draw pile, anyone's cards, which card
  // was drawn, or whether a Wild Draw Four was a bluff. Hands are opened once the round is over.
  static viewFor(st, me) {
    const { stock, bluff, drawn, discard, ...rest } = st, open = st.phase === 'roundover' || st.over;
    return { ...rest, stockN: stock.length, discard: discard.slice(-4), discardN: discard.length, drawn: me >= 0 && st.turn === me ? drawn : -1,
      players: st.players.map((p, i) => ({ ...p, hand: i === me || open ? p.hand : [], n: p.hand.length })) };
  }
}
LastCardGame.ABORT = Symbol('abort');
LastCardGame.PACE = 1;   // tests set 0 to play at full speed

/* ======================================================================================= */
/*  View                                                                                   */
/* ======================================================================================= */
// Every colour also has its own shape (red triangle, yellow circle, green square, blue diamond), so nobody has to tell colours apart.
const LastCardView = (() => {
  const esc = s => UI.esc(s), clean = n => String(n).replace(/ ?🤖/gu, ''), still = () => UI.reduced.matches;
  const SHAPE = ['<path d="M12 3.2 22 20.5H2z"/>', '<circle cx="12" cy="12" r="9.6"/>', '<rect x="3" y="3" width="18" height="18" rx="2.5"/>', '<path d="M12 1.5 22 12 12 22.5 2 12z"/>'];
  const shape = c => `<svg class="lc-sh" viewBox="0 0 24 24" aria-hidden="true">${SHAPE[c]}</svg>`;
  const GLYPH = {
    s: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17zM6.2 6.2l11.6 11.6" fill="none" stroke="currentColor" stroke-width="3"/></svg>',
    r: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h13M13 4.5 17.8 9 13 13.5M20 15.5H7M11 11l-4.8 4.5L11 20" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    d: '+2', f: '+4', w: '',
  };
  const fan4 = `<span class="lc-four" aria-hidden="true">${[0, 1, 2, 3].map(c => `<i class="c${c}">${shape(c)}</i>`).join('')}</span>`;
  const cls = c => LC.wild(c) ? 'cw' : 'c' + c.c;
  const mark = c => GLYPH[c.v] ?? String(c.v);
  function face(c) {
    const ix = `<span class="lc-ix" aria-hidden="true"><b>${c.v === 'w' ? '★' : mark(c)}</b>${LC.wild(c) ? '' : shape(c.c)}</span>`;
    return LC.wild(c) ? `${ix}${fan4}${c.v === 'f' ? '<span class="lc-big" aria-hidden="true">+4</span>' : ''}`
      : `${ix}<span class="lc-bg" aria-hidden="true">${shape(c.c)}</span><span class="lc-big${c.v === 6 || c.v === 9 ? ' ul' : ''}" aria-hidden="true">${mark(c)}</span>`;
  }
  const small = c => `<span class="lc-c sm ${cls(c)}" role="img" aria-label="${LC.name(c)}">${face(c)}</span>`;

  // o: { act(action), foot() → html }.  set(st, me, prompt) redraws; cards are kept as elements so they can slide.
  function mount(root, o) {
    root.innerHTML = `<div class="lcg"><div class="lc-top"><div class="lc-opps"></div>
        <div class="lc-table"><button type="button" class="lc-pile" data-lc="draw"><span class="lc-c back"></span><span class="lc-c back"></span><small></small></button>
          <div class="lc-mid"></div><div class="lc-disc"></div></div>
        <p class="lc-msg" role="status"></p></div>
      <div class="lc-dock"><div class="lc-acts"></div><div class="lc-tip" role="status"></div><div class="lc-hand" role="group" aria-label="Your cards"></div></div>
      <div class="lc-res"></div></div>`;
    const $ = q => root.querySelector(q), box = $('.lcg'), hand = $('.lc-hand'), disc = $('.lc-disc'), pile = $('.lc-pile'), els = new Map();
    let st = null, me = -1, prompt = null, ok = new Set(), pick = null, seen = null, tipT = null, topId = null, size = '';
    const put = (q, h) => { const n = $(q); if (n._h !== h) { n._h = h; n.innerHTML = h; } };
    const mine = () => (st && st.players[me]) || null;
    const box0 = n => n.getBoundingClientRect();

    function tip(t) { const n = $('.lc-tip'); n.textContent = t; n.classList.add('on'); clearTimeout(tipT); tipT = setTimeout(() => n.classList.remove('on'), 2600); }
    function set(s, i, p) {
      const old = st; st = s; me = i; prompt = p;
      if (!prompt || (pick != null && !mine()?.hand.some(c => c.i === pick))) pick = null;
      const my = mine(), done = st.over || st.phase === 'roundover';
      ok = new Set(my && prompt ? LC.playable(st, my.hand, prompt.phase, st.drawn).map(c => c.i) : []);
      if (prompt && prompt.phase === 'colour') pick = -1;
      box.classList.toggle('done', done); box.classList.toggle('watch', !my); box.classList.toggle('mine', !!prompt);
      opps(done); table(); acts(done);
      put('.lc-msg', esc(clean(st.msg)));
      put('.lc-res', done ? result() : '');
      cards(old); fly();
    }
    function opps() {
      const n = st.players.length, list = []; for (let k = me >= 0 ? 1 : 0; k < (me >= 0 ? n : n); k++) list.push(me >= 0 ? (me + k) % n : k);
      $('.lc-opps').dataset.n = list.length;
      put('.lc-opps', list.map(i => {
        const p = st.players[i], c = p.n ?? p.hand.length, one = c === 1 && !st.over;
        return `<div class="lc-op${st.turn === i ? ' turn' : ''}${one ? ' one' : ''}" data-pi="${i}" role="img" aria-label="${esc(clean(p.name))}: ${c} card${c === 1 ? '' : 's'}${st.to ? `, ${p.score} points` : ''}${st.turn === i ? ', playing now' : ''}">
          ${UI.avatar(p.name, p.id, p.kind === 'cpu')}<span class="lc-on"><b>${esc(clean(p.name))}</b><small>${one ? (p.called ? 'Last card!' : '1 card') : `${c} cards`}${st.to ? ` · ${p.score}` : ''}</small></span><span class="lc-n">${c}</span></div>`;
      }).join(''));
    }
    function table() {
      const can = !!prompt && prompt.phase === 'play';
      pile.disabled = !can; pile.classList.toggle('go', can && !ok.size);
      pile.setAttribute('aria-label', `Draw pile, ${st.stockN} cards${can ? '. Draw a card' : ''}`);
      pile.querySelector('small').textContent = st.stockN;
      const run = st.turn >= 0, nx = run ? st.players[(st.turn + st.dir + st.players.length) % st.players.length] : null, i = nx ? st.players.indexOf(nx) : -1;
      put('.lc-mid', `<div class="lc-col ${st.colour >= 0 ? 'c' + st.colour : ''}">${st.colour >= 0 ? `${shape(st.colour)}<span><small>Colour</small><b>${LC.cap(LC.COLOURS[st.colour])}</b></span>` : '<span><small>Colour</small><b>Any</b></span>'}</div>
        ${st.pen ? `<div class="lc-pen">+${st.pen.n}</div>` : ''}
        <div class="lc-dir" role="img" aria-label="Play goes to the ${st.dir > 0 ? 'right' : 'left'} along the row of players${nx ? `. Next: ${esc(clean(nx.name))}` : ''}"><svg class="${st.dir > 0 ? '' : 'rev'}" viewBox="0 0 40 16" aria-hidden="true"><path d="M3 8h30M26 2l7 6-7 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>${nx ? `<small>Next: <b>${i === me ? 'You' : esc(clean(nx.name))}</b></small>` : ''}</div>`);
      const top = st.discard[st.discard.length - 1];
      if (top && topId !== top.i + ':' + st.discardN) {
        topId = top.i + ':' + st.discardN;
        disc.innerHTML = st.discard.slice(-3).map((c, k, a) => `<span class="lc-c ${cls(c)}" style="--r:${((c.i * 37) % 23) - 11}deg" ${k === a.length - 1 ? `role="img" aria-label="Top card: ${LC.name(c)}"` : 'aria-hidden="true"'}>${face(c)}</span>`).join('');
      }
    }
    function acts(done) {
      const my = mine(); if (!my || done) return put('.lc-acts', '');
      const ph = prompt && prompt.phase, b = (k, t, c = 'b-ghost', x = '') => `<button type="button" class="b ${c} small-b2" data-lc="${k}" ${x}>${t}</button>`;
      let h = '';
      const canCall = !my.called && (st.open === me || (my.hand.length === 2 && ok.size > 0));
      if (st.open >= 0 && st.open !== me) h += b('catch', `Catch ${esc(clean(st.players[st.open].name))}!`, 'b-fold lc-pulse');
      if (canCall) h += b('call', 'Last card!', `b-raise${st.open === me ? ' lc-pulse' : ''}`);
      if (pick != null) {
        const w = my.hand.find(c => c.i === pick), bluff = w && w.v === 'f' && my.hand.some(c => c.c === st.colour);
        h = `<div class="lc-pick" role="group" aria-label="Choose a colour"><p>${bluff ? `<b>Bluff!</b> You have a ${LC.COLOURS[st.colour]} card, so ${esc(clean(st.players[(me + st.dir + st.players.length) % st.players.length].name))} can challenge this. Choose a colour:` : 'Choose the colour'}</p>
          <div>${LC.COLOURS.map((n, c) => `<button type="button" class="lc-cb c${c}" data-lcc="${c}">${shape(c)}<b>${LC.cap(n)}</b></button>`).join('')}</div>${w ? b('nopick', 'Cancel') : ''}</div>`;
      } else if (ph === 'play') h += ok.size ? `<span class="lc-say">Your turn: play a card${my.hand.length > 6 ? '' : ' or draw'}</span>` + b('draw', 'Draw') : '<span class="lc-say">Nothing fits</span>' + b('draw', st.until ? 'Draw until one fits' : 'Draw a card', 'b-raise');
      else if (ph === 'drawn') h += '<span class="lc-say">You can play the card you drew</span>' + b('playdrawn', 'Play it', 'b-raise') + b('keep', 'Keep it');
      else if (ph === 'penalty') h += `<span class="lc-say">${st.pen.v === 'f' ? `Wild Draw Four from ${esc(clean(st.players[st.pen.by].name))}${ok.size ? '. Stack another, or:' : ''}` : 'Stack another Draw Two, or:'}</span>` + (st.pen.v === 'f' ? b('challenge', 'Challenge', 'b-fold', 'aria-description="If they had a card of the colour in play they draw instead. If not, you draw two extra."') : '') + b('take', `Draw ${st.pen.n}`, 'b-raise');
      else if (!h) h = `<span class="lc-say dim">${st.turn >= 0 ? `${esc(clean(st.players[st.turn].name))} is playing…` : ''}</span>`;
      put('.lc-acts', h);
    }
    function result() {
      const r = st.result; if (!r) return '';
      const rows = st.players.map((p, i) => i).sort((a, b) => (st.to ? st.players[b].score - st.players[a].score : r.left[a] - r.left[b]) || (b === r.winner) - (a === r.winner));
      return `<h3>${st.over ? (st.to ? 'Final result' : 'Result') : `Round ${st.round}`}</h3><ol>${rows.map(i => { const p = st.players[i], win = i === r.winner;
        return `<li class="${win ? 'win' : ''}"><div><b>${win ? '🏆 ' : ''}${esc(clean(p.name))}</b><span>${win ? `+${r.pts}` : `${r.left[i]} in hand`}${st.to ? ` · <b>${p.score}</b> of ${st.to}` : ''}</span></div>${p.hand.length ? `<div class="lc-left">${LC.sort(p.hand).map(small).join('')}</div>` : ''}</li>`; }).join('')}</ol>
        ${st.over || me < 0 ? '' : '<button type="button" class="b b-raise big" data-lc="next">Next round</button>'}`;
    }

    /* ---- your hand: rows of overlapping cards that always show their corner ---- */
    function cards(old) {
      const my = mine(), list = my && !st.over && st.phase !== 'roundover' ? LC.sort(my.hand) : [], ids = new Set(list.map(c => c.i));
      for (const [i, n] of els) if (!ids.has(i)) { n.remove(); els.delete(i); }
      const fresh = [];
      list.forEach((c, k) => {
        let n = els.get(c.i);
        if (!n) { n = document.createElement('button'); n.type = 'button'; n.className = `lc-c ${cls(c)}`; n.dataset.lcp = c.i; n.innerHTML = face(c); els.set(c.i, n); fresh.push(n); }
        if (hand.children[k] !== n) hand.insertBefore(n, hand.children[k] || null);
        const can = ok.has(c.i);
        n.classList.toggle('ok', can); n.classList.toggle('no', !!prompt && !can && prompt.phase !== 'colour'); n.classList.toggle('up', pick === c.i);
        n.setAttribute('aria-disabled', String(!can)); n.setAttribute('aria-label', LC.name(c) + (prompt ? can ? ', can be played' : ', can’t be played now' : ''));
      });
      hand.setAttribute('aria-label', `Your ${list.length} card${list.length === 1 ? '' : 's'}`);
      spread();
      if (old && fresh.length && !still()) {   // slide in from the draw pile
        const from = box0(pile);
        fresh.forEach((n, k) => { const to = box0(n); n.animate([{ translate: `${from.x - to.x}px ${from.y - to.y}px`, opacity: .3 }, { translate: '0 0', opacity: 1 }], { duration: 340, delay: k * 45, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }); });
      }
    }
    function spread() {
      const n = els.size, full = hand.clientWidth; if (!n || !full) { hand.style.height = ''; return; }
      const pad = 7, W = full - 2 * pad, lift = 14, pane = root.closest('#g-main, #view'), side = matchMedia('(orientation: landscape)').matches;
      const tall = Math.max(110, pane ? pane.clientHeight * (side ? 1 : .46) - 90 : 300);   // the height this hand may take
      let cw = Math.min(104, Math.max(54, W / 4.3)), ch, per, rows, drop;
      for (;; cw -= 3) { ch = cw * 1.5; per = Math.max(3, Math.floor((W - cw) / Math.max(30, cw * .42)) + 1); rows = Math.ceil(n / per); drop = ch * .54; if (cw <= 48 || lift + ch + (rows - 1) * drop <= tall) break; }
      hand.style.setProperty('--cw', cw + 'px');
      const each = Math.ceil(n / rows); let k = 0;
      for (const el of hand.children) {
        const row = Math.floor(k / each), col = k % each, inRow = Math.min(each, n - row * each), step = inRow > 1 ? Math.min(cw * .92, (W - cw) / (inRow - 1)) : 0;
        const mid = col - (inRow - 1) / 2, bend = rows === 1 ? Math.min(3, 18 / n) : 0;
        el.style.left = pad + (W - cw - step * (inRow - 1)) / 2 + step * col + 'px';
        el.style.top = lift + row * drop + (bend ? Math.abs(mid) * Math.abs(mid) * bend * .5 : 0) + 'px';
        el.style.setProperty('--r', mid * bend + 'deg'); el.style.zIndex = k + 1; k++;
      }
      const sag = rows === 1 ? ((n - 1) / 2) ** 2 * Math.min(3, 18 / n) * .5 : 0;
      hand.style.height = lift + (rows - 1) * drop + ch + sag + 6 + 'px';
    }
    // cards other people play or draw fly between their name and the table
    function fly() {
      const l = st.last, first = seen === null; if (!first && l.n === seen) return; seen = l.n;
      if (first || still() || l.pi < 0) return;
      const who = l.pi === me ? hand : root.querySelector(`.lc-op[data-pi="${l.pi}"]`); if (!who) return;
      const a = box0(who);
      if (l.t === 'play') { const n = disc.lastElementChild; if (!n) return; const b = box0(n);
        n.animate([{ translate: `${a.x + a.width / 2 - b.x - b.width / 2}px ${a.y + a.height / 2 - b.y - b.height / 2}px`, scale: l.pi === me ? 1 : .4 }, { translate: '0 0', scale: 1 }], { duration: 320, easing: 'cubic-bezier(.2,.8,.3,1)' }); }
      else if (l.pi !== me) for (let k = 0; k < Math.min(4, l.k); k++) {
        const b = box0(pile), g = document.createElement('span'); g.className = 'lc-c back lc-ghost'; g.setAttribute('aria-hidden', 'true'); root.appendChild(g); const r = box0(root);
        g.style.left = b.x - r.x + 'px'; g.style.top = b.y - r.y + 'px';
        g.animate([{ translate: '0 0', opacity: 1 }, { translate: `${a.x + a.width / 2 - b.x - 24}px ${a.y - b.y}px`, scale: .4, opacity: .5 }], { duration: 380, delay: k * 90, easing: 'ease-in', fill: 'both' }).finished.then(() => g.remove(), () => g.remove());
      }
    }

    function why(c) {
      if (!prompt) return tip(st.turn >= 0 ? `Wait for your turn: ${clean(st.players[st.turn].name)} is playing` : 'Wait for the next round');
      if (prompt.phase === 'drawn') return tip('Only the card you just drew can be played now');
      if (prompt.phase === 'penalty') return tip(st.stack ? `Only another ${LC.VNAME[st.pen.v]} can be stacked` : 'Draw the cards, or challenge');
      const t = st.discard[st.discard.length - 1];
      tip(`${LC.name(c)} doesn’t fit. Play ${LC.COLOURS[st.colour]}${LC.wild(t) ? '' : `, a ${LC.VNAME[t.v] || t.v}`} or a wild`);
    }
    function playCard(id) {
      const c = mine()?.hand.find(x => x.i === id); if (!c) return;
      if (!ok.has(id)) return why(c);
      if (LC.wild(c)) { pick = pick === id ? null : id; acts(false); cards(st); if (pick != null) $('.lc-cb')?.focus({ preventScroll: true }); return; }
      o.act({ type: 'play', card: id });
    }
    function onClick(e) {
      const b = e.target.closest('button'); if (!b || b.disabled || !st) return;
      const k = b.dataset.lc;
      if (b.dataset.lcp !== undefined) { e.stopPropagation(); return playCard(+b.dataset.lcp); }
      if (b.dataset.lcc !== undefined) { e.stopPropagation(); const w = pick; pick = null; return o.act(w === -1 ? { type: 'colour', colour: +b.dataset.lcc } : { type: 'play', card: w, colour: +b.dataset.lcc }); }
      if (!k) return;
      e.stopPropagation();
      if (k === 'nopick') { const n = els.get(pick); pick = null; acts(false); cards(st); n?.focus({ preventScroll: true }); return; }
      if (k === 'playdrawn') return playCard(st.drawn);
      o.act({ type: k });
    }
    const onKey = e => { if (e.key === 'Escape' && pick != null && pick >= 0) { e.stopPropagation(); root.querySelector('[data-lc=nopick]')?.click(); } };
    root.addEventListener('click', onClick); root.addEventListener('keydown', onKey);
    const ro = new ResizeObserver(() => { const k = hand.clientWidth + 'x' + innerHeight + (root.closest('#g-main')?.clientHeight || ''); if (k !== size) { size = k; spread(); } }); ro.observe(hand);
    return { set, destroy() { ro.disconnect(); clearTimeout(tipT); root.removeEventListener('click', onClick); root.removeEventListener('keydown', onKey); root.innerHTML = ''; } };
  }
  // sounds and pop-ups, the same on one phone and online. mine: it happened to (or was done by) this player
  function fx(name, mine) {
    if (name === 'lcdeal') Sfx.deal();
    else if (name === 'lcplay') Sfx.flip();
    else if (name === 'lcdraw') Sfx.deal();
    else if (name === 'lccall') { Sfx.chips(); if (mine) UI.burst('Last card!', 'win'); }
    else if (name === 'lccaught') { if (mine) { Sfx.lose(); navigator.vibrate?.(120); } else Sfx.capture(); }
    else if (name === 'lcround') { if (mine) UI.burst('You win the round!', 'big'); else Sfx.lose(); }
  }
  const art = `<span class="lc-art" aria-hidden="true"><span class="lc-c c0">${face({ c: 0, v: 7 })}</span><span class="lc-c cw">${face({ c: -1, v: 'w' })}</span><span class="lc-c c3">${face({ c: 3, v: 'r' })}</span></span>`;
  return { mount, fx, art, face };
})();

/* ======================================================================================= */
/*  Single-phone screen                                                                    */
/* ======================================================================================= */
const LastCard = (() => {
  const KEY = 'cardroom.lastcard', CPU = ['Meena', 'Leo', 'Kavya', 'Omar', 'Nisha', 'Arjun', 'Tara'];
  let el = null, game = null, waiter = null, view = null;
  function load(k) { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } }
  let setup = { cpus: 3, level: 1, to: 0, stack: false, until: false, ...(load('setup') || {}) };
  function save() { try { if (game) localStorage.setItem(KEY + '.game', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }
  const io = {
    update() { save(); draw(); },
    decide(pi, phase) { return new Promise(r => { waiter = { r, phase }; draw(); navigator.vibrate?.(40); if (phase !== 'drawn') Sfx.turn(); }); },
    fx(name, pi) { if (name === 'winner') { if (pi === 0) UI.burst('You win!', 'big'); else Sfx.lose(); } else LastCardView.fx(name, pi === 0); },
  };
  const act = a => {
    if (!game) return;
    if (a.type === 'call') game.call(0);
    else if (a.type === 'catch') game.grab(0);
    else if (a.type === 'next') game.nextRound();
    else if (waiter && game.valid(0, a)) { const w = waiter; waiter = null; w.r(a); }
  };
  function draw() {
    if (!el || !game) return;
    if (!view) { el.innerHTML = '<div class="lc-root"></div><div class="lc-foot"></div>'; view = LastCardView.mount(el.firstChild, { act }); }
    view.set(LastCardGame.viewFor(game.st, 0), 0, waiter && { phase: waiter.phase });
    const f = el.querySelector('.lc-foot'), h = game.st.over ? '<button class="b b-raise big" data-k="again">Play again</button><button class="b b-ghost small-b2" data-k="menu">Change setup</button>' : '';
    if (f._h !== h) { f._h = h; f.innerHTML = h; }
  }
  function renderSetup() {
    const sel = (k, vals, f) => `<select data-o="${k}">${vals.map(v => `<option value="${v}" ${setup[k] === v ? 'selected' : ''}>${f(v)}</option>`).join('')}</select>`, saved = load('game');
    const box = (k, t) => `<label class="check"><input type="checkbox" data-o="${k}" ${setup[k] ? 'checked' : ''}> ${t}</label>`;
    el.innerHTML = `<div class="ludo-setup">
      <div class="ludo-hero lc-hero">${LastCardView.art}</div>
      <h2 class="wordmark small">Last Card</h2>
      <p class="tagline">The Uno-style card game</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone: create a room and pick Last Card</small></div><span class="go">›</span></a>
      <div class="or"><span>or play against the computer</span></div>
      <div class="opts">
        <label>Computer players <span class="stepper"><button data-s="-1" aria-label="Fewer computer players" ${setup.cpus <= 1 ? 'disabled' : ''}>−</button><b>${setup.cpus}</b><button data-s="1" aria-label="More computer players" ${setup.cpus >= 7 ? 'disabled' : ''}>+</button></span></label>
        <label>Computer skill ${sel('level', [0, 1, 2], v => ['Easy', 'Medium', 'Hard'][v])}</label>
        <label>Game length ${sel('to', [0, 200, 500], v => v ? `First to ${v} points` : 'One round')}</label>
        ${box('stack', 'House rule: stack Draw cards')}
        ${box('until', 'House rule: draw until you can play')}
      </div>
      <p class="hint small">Match the top card’s <b>colour, number or symbol</b>, or play a wild. Nothing fits? Draw a card. When you are about to have one card left, tap <b>Last card!</b> If somebody catches you first, you draw two.</p>
      ${saved && saved.players && !saved.over ? '<button class="b b-ghost wide" data-k="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-k="start">Start game</button>
    </div>`;
  }
  function quit() { game?.stop(); game = null; waiter = null; view?.destroy(); view = null; }
  function start(st) {
    if (el) el.scrollTop = 0;
    quit();
    game = st ? LastCardGame.restore(st, io) : new LastCardGame({ players: [{ name: 'You', kind: 'human' }, ...CPU.slice(0, setup.cpus).map(n => ({ name: n + ' 🤖', kind: 'cpu' }))], to: setup.to, level: setup.level, stack: setup.stack, until: setup.until }, io);
    save(); draw(); el.scrollTop = 0; game.run();
  }
  function leave() { if (!game) return; game.stop(); save(); quit(); renderSetup(); }   // saved: "Resume last game" is on the setup screen
  function onClick(e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    const k = b.dataset.k;
    if (!game) {
      if (b.dataset.s) { setup.cpus = Math.min(7, Math.max(1, setup.cpus + +b.dataset.s)); save(); renderSetup(); (el.querySelector(`[data-s="${b.dataset.s}"]:enabled`) || el.querySelector('[data-s]:enabled')).focus(); }
      else if (k === 'start') start();
      else if (k === 'resume') start(load('game'));
      return;
    }
    if (k === 'again') start();
    else if (k === 'menu') return leave();
  }
  function onChange(e) { const t = e.target, k = t.dataset.o; if (k) { setup[k] = t.type === 'checkbox' ? t.checked : +t.value; save(); } }
  function mount(container) { el = container; el.onclick = onClick; el.onchange = onChange; game = null; renderSetup(); }
  function unmount() { game?.stop(); if (game && !game.st.over) save(); quit(); if (el) el.onclick = el.onchange = null; el = null; }
  return { mount, unmount, leave, get game() { return game; } };
})();
