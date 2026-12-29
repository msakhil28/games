// Ludo — 4 colours, traditional Indian rules.
//  • a 6 brings a token out        • 6, a capture or reaching home earns another roll
//  • three 6s in a row lose the turn • start squares and stars are safe
//  • exact roll to reach home       • optional: capture at least once before entering the home column
//  • Teams: red + yellow against green + blue, first to bring all 8 tokens home; for two players with two colours each, or for four, 2 vs 2
//   LudoGame : rules engine (no DOM) — runs on this phone, or on the room host for online play
//   LudoView : draws the board for any player
//   Ludo     : the single-phone screen (you against computer players, or pass and play: everyone on this one phone)
const LUDO = (() => {
  // 52-square loop, clockwise, as [row, col] on a 15×15 board. Index 0 is green's start square.
  const TRACK = [
    [6, 1], [6, 2], [6, 3], [6, 4], [6, 5], [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 7], [0, 8],
    [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14], [7, 14], [8, 14],
    [8, 13], [8, 12], [8, 11], [8, 10], [8, 9], [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], [14, 7], [14, 6],
    [13, 6], [12, 6], [11, 6], [10, 6], [9, 6], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0], [7, 0], [6, 0],
  ];
  // play order is clockwise: red (bottom-left) → green → yellow → blue
  const COLORS = [
    { id: 'red', name: 'Red', start: 39, yard: [9, 0], home: i => [13 - i, 7], end: [8.15, 7] },
    { id: 'green', name: 'Green', start: 0, yard: [0, 0], home: i => [7, 1 + i], end: [7, 5.85] },
    { id: 'yellow', name: 'Yellow', start: 13, yard: [0, 9], home: i => [1 + i, 7], end: [5.85, 7] },
    { id: 'blue', name: 'Blue', start: 26, yard: [9, 9], home: i => [7, 13 - i], end: [7, 8.15] },
  ];
  const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
  const STARS = new Set([8, 21, 34, 47]);
  const SPOTS = [[1.75, 1.75], [1.75, 4.25], [4.25, 1.75], [4.25, 4.25]];
  const trackCell = (pi, t) => (COLORS[pi].start + t) % 52;
  // Which colours to use for n players: 2 players sit diagonally opposite (red & yellow), as in Ludo King
  const seatsFor = n => (n === 2 ? [0, 2] : n === 3 ? [0, 1, 2] : [0, 1, 2, 3]);
  // Teams (st.teams): colours facing each other are a side. With two players one person has both (each colour still has its own entry in
  // st.players, with the same id, name and kind); with four (st.pairs) two people are partners.
  const canTeam = n => n === 2 || n === 4;
  const duo = st => !!st.teams && !st.pairs;
  const mate = pi => (pi + 2) % 4;
  const sameSide = (st, a, b) => a === b || (!!st.teams && a >= 0 && b >= 0 && a % 2 === b % 2);   // -1 = nobody (someone watching)
  const allHome = p => p.tokens.every(tk => tk.h === 5);
  const mover = (st, pi) => (st.teams && allHome(st.players[pi]) ? mate(pi) : pi);   // whose tokens move on this colour's turn: the partner's, once its own are all home
  const kills = (st, pi) => st.players[pi].kills + (st.teams ? st.players[mate(pi)].kills : 0);
  const label = (st, pi) => (duo(st) ? `${st.players[pi].name} (${COLORS[pi].name})` : st.players[pi].name);   // one player, two colours: say which one
  const sideHome = (st, pi) => [pi, mate(pi)].reduce((n, i) => n + st.players[i].tokens.filter(t => t.h === 5).length, 0);
  // the two sides of a team game, the winners first: [[colour, partner colour], …]
  const sides = st => [[0, 2], [1, 3]].sort((a, b) => st.players[a[0]].rank - st.players[b[0]].rank);
  return { TRACK, COLORS, SAFE, STARS, SPOTS, trackCell, seatsFor, canTeam, duo, mate, sameSide, allHome, mover, kills, label, sideHome, sides };
})();

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update(), decide(pi, 'roll' | 'pick', moves) → Promise<'roll' | tokenIndex>, fx(name, pi, extra) }
class LudoGame {
  // seats: one per colour, in play order. teams: seats 0 + 2 play against 1 + 3. Without pairs each side is one player
  // (same id, name and kind on both seats); with pairs it is two partners, and no seat is empty
  constructor({ seats, killRule, teams, pairs }, io) {
    this.io = io; this.gen = 0;
    this.st = {
      players: seats.map((s, i) => ({ id: s.id || 'p' + i, color: i, kind: s.kind, name: s.name, tokens: [0, 1, 2, 3].map(() => ({ t: -1, h: -1 })), kills: 0, rank: 0 })),
      turn: 0, dice: 6, sixes: 0, killRule, ranks: 0, over: false, msg: '', log: [], phase: 'roll', movable: [], rolling: false, seq: 0,
    };
    if (teams) this.st.teams = true;
    if (teams && pairs) this.st.pairs = true;
    this.st.turn = Math.max(0, this.st.players.findIndex(p => p.kind !== 'none'));
  }
  static restore(st, io) { const g = Object.create(LudoGame.prototype); g.io = io; g.gen = 0; g.st = st; st.rolling = false; st.movable = [];
    g.resume = st.phase === 'pick' && !st.over;   // reloaded while choosing a token: keep the dice already thrown
    return g; }
  sleep(ms) { const g = this.gen; return new Promise((res, rej) => setTimeout(() => (g === this.gen ? res() : rej(LudoGame.ABORT)), ms)); }
  up() { this.st.seq++; this.io.update(); }
  stop() { this.gen++; }
  log(t) { GameLog.add(this.st, t); }

  /* rules */
  canEnterHome(pi) { return !this.st.killRule || LUDO.kills(this.st, pi) > 0; }
  occupancy() {
    const m = new Map();
    this.st.players.forEach((p, pi) => p.kind !== 'none' && p.tokens.forEach((tk, ti) => {
      if (tk.t >= 0 && tk.h < 0) { const c = LUDO.trackCell(pi, tk.t); (m.get(c) || m.set(c, []).get(c)).push({ pi, ti }); }
    }));
    return m;
  }
  path(pi, ti, d, occ = this.occupancy()) {
    const p = this.st.players[pi], tk = p.tokens[ti];
    if (tk.h === 5) return null;
    if (tk.t < 0) return d === 6 ? [{ t: 0, h: -1 }] : null;
    const out = [];
    let t = tk.t, h = tk.h;
    for (let k = 1; k <= d; k++) {
      if (h >= 0) { h++; if (h > 5) return null; }
      else if (t % 52 === 50 && this.canEnterHome(pi)) h = 0;
      else t++;
      out.push({ t, h });
    }
    return out;
  }
  legalMoves(pi, d) {
    const occ = this.occupancy(), moves = [];
    this.st.players[pi].tokens.forEach((_, ti) => { const pth = this.path(pi, ti, d, occ); if (pth) moves.push({ ti, path: pth }); });
    return moves;
  }
  danger(pi, cell) {
    if (LUDO.SAFE.has(cell)) return false;
    return this.st.players.some((q, qi) => !LUDO.sameSide(this.st, qi, pi) && q.kind !== 'none' && q.tokens.some(tk => {
      if (tk.t < 0 || tk.h >= 0) return false;
      const back = (cell - LUDO.trackCell(qi, tk.t) + 52) % 52; return back >= 1 && back <= 6;
    }));
  }
  aiPick(pi, moves) {
    const occ = this.occupancy(), st = this.st;
    let best = moves[0], bestScore = -1e9;
    for (const m of moves) {
      const tk = st.players[pi].tokens[m.ti], end = m.path[m.path.length - 1];
      let s = Math.random() * 3;
      if (end.h === 5) s += 100; else if (end.h >= 0 && tk.h < 0) s += 35;
      if (tk.t < 0) s += 55;
      if (end.h < 0) {
        const cell = LUDO.trackCell(pi, end.t), here = occ.get(cell) || [];
        const foes = here.filter(o => !LUDO.sameSide(st, o.pi, pi));
        if (!LUDO.SAFE.has(cell) && foes.length) s += 90 + Math.max(...foes.map(o => st.players[o.pi].tokens[o.ti].t)) * 0.5;
        if (LUDO.SAFE.has(cell)) s += 18;
        if (this.danger(pi, cell)) s -= 45;
        if (here.some(o => o.pi === pi)) s += 12;
      }
      if (tk.t >= 0 && tk.h < 0 && this.danger(pi, LUDO.trackCell(pi, tk.t))) s += 28;
      s += Math.max(0, tk.t) * 0.25;
      if (s > bestScore) { bestScore = s; best = m; }
    }
    return best;
  }

  /* turn loop */
  live() { return this.st.players.filter(p => p.kind !== 'none' && !p.rank); }
  async run() { try { await this.loop(); } catch (e) { if (e !== LudoGame.ABORT) console.error(e); } }
  async loop() {
    const st = this.st;
    while (!st.over) {
      const pi = st.turn, p = st.players[pi];
      if (p.kind === 'none' || p.rank) { this.next(); continue; }
      if (this.teamWon(pi)) return;   // reloaded in the moment between the last hop and the result
      const mi = LUDO.mover(st, pi), m = st.players[mi];   // the colour that moves; always pi itself without teams
      const nm = mi !== pi && st.pairs ? `${p.name} (for ${m.name})` : LUDO.label(st, mi);
      const resume = this.resume; this.resume = null;
      let d = st.dice;
      if (!resume) {
        st.phase = 'roll'; st.movable = [];
        st.msg = p.kind === 'cpu' ? `${nm} is rolling…` : `${nm}: tap the dice`;
        if (p.kind === 'cpu') { this.up(); await this.sleep(650); } else await this.ask(pi, 'roll');
        d = await this.roll();
        if (d === 6) st.sixes++; else st.sixes = 0;
        st.rollNo = (st.rollNo || 0) + 1; st.phase = 'rolled';
        this.log(`${nm} rolled ${d}`);
        if (st.sixes === 3) { st.lastRoll = { no: st.rollNo, pi, mi, n: d, moves: 0, lost: true }; st.msg = `Three 6s in a row — ${nm} loses the turn!`; this.log(st.msg); this.io.fx('lose', pi); st.sixes = 0; this.up(); await this.sleep(1300); this.next(); continue; }
      }
      const moves = this.legalMoves(mi, d);
      const same = moves.every(o => JSON.stringify(m.tokens[o.ti]) === JSON.stringify(m.tokens[moves[0].ti]));
      st.lastRoll = { no: st.rollNo, pi, mi, n: d, moves: moves.length, pick: p.kind !== 'cpu' && moves.length > 1 && !same };
      if (!moves.length) {
        st.msg = d === 6 ? 'No move — but a 6 rolls again' : `${nm} has no move`;
        this.log(d === 6 ? `${nm} has no move — a 6 rolls again` : st.msg);
        this.up(); await this.sleep(950);
        if (d !== 6) this.next();
        continue;
      }
      let mv;
      if (p.kind === 'cpu') { await this.sleep(450); mv = this.aiPick(mi, moves); }
      else if (moves.length === 1 || same) { await this.sleep(250); mv = moves[0]; }
      else {
        st.movable = moves.map(o => o.ti); st.msg = `${nm}: tap a token to move`;
        const ti = await this.ask(pi, 'pick', moves);
        mv = moves.find(o => o.ti === ti) || this.aiPick(mi, moves);
      }
      st.movable = []; st.phase = 'move';
      const res = await this.move(mi, mv);
      const done = LUDO.allHome(m);
      if (this.teamWon(pi)) return;
      if (done && !st.teams && !p.rank) {
        p.rank = ++st.ranks;
        st.msg = `${p.name} finishes ${['', '1st', '2nd', '3rd'][p.rank]}!`; this.log(st.msg);
        this.io.fx('finish', pi, p.rank);
        if (this.live().length <= 1) {
          const last = this.live()[0]; if (last) last.rank = ++st.ranks;
          this.log('Game over');
          st.over = true; st.phase = 'over'; this.up(); return;
        }
      }
      const extra = !p.rank && (d === 6 || res.captured || res.home);
      if (res.captured) this.log(`${nm} captured ${res.captured}`);
      else if (res.home) this.log(`${nm} got a token home`);
      else if (mv.path[0].t === 0 && m.tokens[mv.ti].t === 0 && mv.path.length === 1) this.log(`${nm} brought a token out`);
      if (done && st.teams) this.log(`${nm}: all 4 tokens home`);
      if (done && st.pairs) st.msg = `${p.name} is all home and now rolls for ${st.players[LUDO.mate(mi)].name}`;
      else if (done && st.teams) st.msg = `${LUDO.COLORS[mi].name} is all home! Roll again for ${LUDO.COLORS[LUDO.mate(mi)].name}`;
      else if (res.captured) st.msg = `${nm} captured ${res.captured}! Roll again`;
      else if (res.home && !done) st.msg = `${nm} got a token home! Roll again`;
      else if (d === 6 && extra) st.msg = `${nm} rolled a six! Roll again`;
      if (!extra) this.next();
      this.up();
      if (extra) await this.sleep(500);
    }
  }
  // Teams: the first side with all 8 tokens home wins and the game ends there. Both colours of a side share its place.
  teamWon(pi) {
    const st = this.st;
    if (!st.teams || !LUDO.allHome(st.players[pi]) || !LUDO.allHome(st.players[LUDO.mate(pi)])) return false;
    st.players.forEach((q, qi) => { q.rank = LUDO.sameSide(st, qi, pi) ? 1 : 2; });
    st.ranks = 2; st.msg = `${(st.pairs ? [pi, LUDO.mate(pi)] : [pi]).map(i => st.players[i].name).join(' & ')}: all 8 tokens home — 1st!`; this.log(st.msg); this.log('Game over');
    this.io.fx('finish', pi, 1);
    st.over = true; st.phase = 'over'; st.movable = []; this.up();
    return true;
  }
  async ask(pi, phase, moves) {
    this.st.phase = phase; this.up();
    const g = this.gen; const a = await this.io.decide(pi, phase, moves);
    if (g !== this.gen) throw LudoGame.ABORT;
    return a;
  }
  next() {
    const st = this.st;
    st.sixes = 0;
    for (let k = 1; k <= 4; k++) { const n = (st.turn + k) % 4; const q = st.players[n]; if (q.kind !== 'none' && !q.rank) { st.turn = n; break; } }
  }
  async roll() {
    const st = this.st;
    st.rolling = true; st.phase = 'rolling'; this.io.fx('dice'); this.up();
    await this.sleep(550);
    st.dice = 1 + Math.floor(Math.random() * 6);
    st.rolling = false; this.up();
    await this.sleep(250);
    return st.dice;
  }
  async move(pi, mv) {
    const st = this.st, p = st.players[pi], tk = p.tokens[mv.ti];
    for (const step of mv.path) { tk.t = step.t; tk.h = step.h; this.io.fx('hop'); this.up(); await this.sleep(tk.h === 5 ? 260 : 170); }
    const res = { captured: '', home: tk.h === 5 };
    if (tk.h < 0) {
      const cell = LUDO.trackCell(pi, tk.t);
      if (!LUDO.SAFE.has(cell)) {
        const victims = [];
        st.players.forEach((q, qi) => { if (!LUDO.sameSide(st, qi, pi) && q.kind !== 'none') q.tokens.forEach(o => { if (o.t >= 0 && o.h < 0 && LUDO.trackCell(qi, o.t) === cell) { o.t = -1; o.h = -1; victims.push(LUDO.label(st, qi)); } }); });
        if (victims.length) { p.kills++; res.captured = [...new Set(victims)].join(' & '); this.io.fx('capture', pi); this.up(); await this.sleep(350); }
      }
    }
    if (res.home) this.io.fx('home', pi);
    return res;
  }
  forfeit(pi) {   // a player left the room: a computer takes over their colour (both, when they play two)
    const p = this.st.players[pi];
    if (!p || p.kind !== 'human') return;
    this.log(`${p.name} left — a computer takes over`);
    this.st.players.forEach((q, qi) => { if (qi === pi || (LUDO.duo(this.st) && LUDO.sameSide(this.st, qi, pi))) { q.kind = 'cpu'; q.name += ' 🤖'; } });
    this.up();
  }
}
LudoGame.ABORT = Symbol('abort');

/* ======================================================================================= */
/*  View — builds the board once, then moves token elements so hops animate smoothly       */
/* ======================================================================================= */
const LudoView = (() => {
  const { TRACK, COLORS, STARS, SPOTS, trackCell } = LUDO;
  const esc = s => UI.esc(s);
  // Everyone sees their own house at the bottom left, nearest to them: the board is drawn turned by `q` quarter turns, and only drawn.
  // With two colours it is the first of them all game long, so the board never turns between two moves.
  const front = (st, me) => (me < 0 ? 0 : LUDO.duo(st) ? me % 2 : me);
  const turned = ([r, c], q) => { for (; q > 0; q--) [r, c] = [14 - c, r]; return [r, c]; };
  function boardHTML(q) {
    let cells = '';
    TRACK.forEach((at, i) => {
      const [r, c] = turned(at, q), owner = COLORS.findIndex(col => col.start === i);
      cells += `<div class="lc${owner >= 0 ? ' c-' + COLORS[owner].id : ''}${STARS.has(i) ? ' star' : ''}" style="grid-area:${r + 1}/${c + 1}">${owner >= 0 ? `<i class="arrow" style="rotate:${[-90, 0, 90, 180][(owner + 4 - q) % 4]}deg">➜</i>` : STARS.has(i) ? '<i>★</i>' : ''}</div>`;
    });
    COLORS.forEach((col, k) => {
      for (let i = 0; i < 5; i++) { const [r, c] = turned(col.home(i), q); cells += `<div class="lc c-${col.id}" style="grid-area:${r + 1}/${c + 1}"></div>`; }
      const [yr, yc] = COLORS[(k + 4 - q) % 4].yard;
      cells += `<div class="yard c-${col.id}" style="grid-area:${yr + 1}/${yc + 1}/span 6/span 6"><div class="yard-in">${SPOTS.map(() => '<span></span>').join('')}</div></div>`;
    });
    cells += `<div class="ludo-center" style="grid-area:7/7/span 3/span 3;rotate:${-90 * q}deg"></div>`;
    return `<div class="ludo-grid">${cells}</div>`;
  }
  function mount(container, footer = '', q = 0) {
    container._footer = footer; container.dataset.front = q;
    container.innerHTML = `<div class="ludo">
      <div class="ludo-players" id="lp-top"></div>
      <div class="fit"><div class="ludo-board">${boardHTML(q)}<div class="ludo-tokens">${
        COLORS.map((c, pi) => [0, 1, 2, 3].map(ti => `<button class="token t-${c.id}" data-p="${pi}" data-t="${ti}" aria-label="${c.name} token ${ti + 1}" disabled></button>`).join('')).join('')
      }</div></div></div>
      <div class="ludo-players" id="lp-bottom"></div>
      <div class="sr-only" id="ludo-live" role="status" aria-live="polite" aria-atomic="true"></div>
      <div class="dock ludo-dock">
        <div class="ludo-msg"></div>
        <div class="ludo-row"><div class="turn-chip"></div><button class="ludo-die dice-btn" aria-label="Roll the dice" disabled></button><div class="ludo-side">${footer}</div></div>
      </div>
    </div>`;
  }
  function place(st, pi, ti, q) {
    const c = COLORS[pi], tk = st.players[pi].tokens[ti];
    if (tk.t < 0) { const y = COLORS[(pi + 4 - q) % 4].yard; return [y[0] + SPOTS[ti][0] - 0.5, y[1] + SPOTS[ti][1] - 0.5]; }
    return turned(tk.h === 5 ? c.end : tk.h >= 0 ? c.home(tk.h) : TRACK[trackCell(pi, tk.t)], q);
  }
  function setDie(node, n) { if (node.dataset.n !== String(n)) { node.dataset.n = n; node.innerHTML = '<i></i>'.repeat(n); } }
  // opts: { me: colour this phone controls (-1 = watching; the partner colour is yours too when two play Teams), face: dice face while rolling, timer: html, results: html,
  //   shared: pass and play. Everyone uses this phone, so whoever's turn it is may tap, players are called by name instead of "you", and the board stays put }
  function update(container, st, opts) {
    if (!container.querySelector('.ludo-board')) return;
    const shared = !!opts.shared; if (shared) opts = { ...opts, me: -1 };
    const dk = container.querySelector('.ludo-dock'), q = front(st, opts.me);
    if (container.dataset.front !== String(q) || (!st.over && dk && dk.dataset.over === '1')) mount(container, container._footer || '', q);   // another seat, or a new game on the same board (rematch): build it again
    const groups = new Map();
    st.players.forEach((p, pi) => p.tokens.forEach((tk, ti) => {
      const [r, c] = place(st, pi, ti, q), k = r + ',' + c;
      (groups.get(k) || groups.set(k, []).get(k)).push({ pi, ti, r, c });
    }));
    const duo = LUDO.duo(st), mine = pi => pi === opts.me || (duo && LUDO.sameSide(st, opts.me, pi)), partner = pi => !mine(pi) && LUDO.sameSide(st, opts.me, pi);
    const mv = LUDO.mover(st, st.turn), helping = mv !== st.turn;   // mv: the colour that moves this turn, the partner's when helping
    const myTurn = (shared ? st.players[st.turn].kind === 'human' : mine(st.turn)) && !st.over;
    const movable = new Set(myTurn && st.phase === 'pick' ? st.movable : []);
    groups.forEach(list => list.forEach((o, i) => {
      const node = container.querySelector(`.token[data-p="${o.pi}"][data-t="${o.ti}"]`);
      const n = list.length, inYard = st.players[o.pi].tokens[o.ti].t < 0;
      const off = n > 1 && !inYard ? [[-.22, -.22], [.22, .22], [.22, -.22], [-.22, .22]][i % 4] : [0, 0];
      node.style.left = ((o.c + 0.5 + off[1]) / 15 * 100) + '%';
      node.style.top = ((o.r + 0.5 + off[0]) / 15 * 100) + '%';
      node.classList.toggle('small', n > 1 && !inYard);
      node.classList.toggle('movable', o.pi === mv && movable.has(o.ti));
      node.classList.toggle('done', st.players[o.pi].tokens[o.ti].h === 5);
      // A token hides the ★ / start square it stands on, so mark safe-square tokens with a star of their own.
      const tkp = st.players[o.pi].tokens[o.ti];
      node.classList.toggle('on-safe', tkp.t >= 0 && tkp.h < 0 && LUDO.SAFE.has(trackCell(o.pi, tkp.t)));
      node.hidden = st.players[o.pi].kind === 'none';
      const canMove = o.pi === mv && movable.has(o.ti);
      node.disabled = !canMove;
      const tk = st.players[o.pi].tokens[o.ti];
      const where = tk.h === 5 ? 'finished' : tk.h >= 0 ? 'in the home column' : tk.t < 0 ? 'in the yard' : LUDO.SAFE.has(trackCell(o.pi, tk.t)) ? 'on a safe square' : 'on the track';
      node.setAttribute('aria-label', `${COLORS[o.pi].name} token ${o.ti + 1}${!st.teams ? '' : mine(o.pi) ? ' (yours)' : partner(o.pi) ? ' (your partner’s)' : ''}, ${where}${canMove ? ', can move — press to move this token' : ', not movable now'}`);
    }));
    const put = (sel, html) => { const n = container.querySelector(sel); if (n._html !== html) { n.innerHTML = html; n._html = html; } };   // the dice redraws 14 times a second: leave what didn't change alone
    const badge = pi => {
      const p = st.players[pi];
      if (p.kind === 'none') return `<div class="lp c-${COLORS[pi].id} empty"><span class="sw"></span><b>Empty</b></div>`;
      const home = p.tokens.filter(t => t.h === 5).length;
      return `<div class="lp c-${COLORS[pi].id}${(duo ? mv : st.turn) === pi && !st.over ? ' active' : ''}${mine(pi) ? ' me' : ''}">
        <span class="sw"></span><b>${duo ? `<span class="sr-only">${COLORS[pi].name}: </span>` : ''}${partner(pi) ? '<span aria-hidden="true">🤝 </span><span class="sr-only">Your partner: </span>' : ''}${esc(p.name)}${mine(pi) && p.name !== 'You' ? ' (you)' : ''}</b>
        <small>${p.rank ? ['', '🥇 1st', '🥈 2nd', '🥉 3rd', '4th'][p.rank] : `<span aria-hidden="true">${home}/4</span><span class="sr-only">${home} of 4 home</span>${st.killRule && !LUDO.kills(st, pi) ? ' 🔒' : ''}`}</small></div>`;
    };
    const seat = i => badge((i + q) % 4);   // each name on the side of the board where that house is
    put('#lp-top', seat(1) + seat(2));
    put('#lp-bottom', seat(0) + seat(3));
    const dock = container.querySelector('.ludo-dock');
    if (st.over) { if (dock.dataset.over !== '1') { dock.dataset.over = '1'; dock.innerHTML = opts.results || ''; } return; }
    if (dock.dataset.over === '1') return;
    const cur = st.players[st.turn];
    const col = COLORS[mv].name, homeFirst = helping ? `${duo ? COLORS[st.turn].name + ' is' : 'You’re'} all home — ` : '';
    const rollMsg = helping ? `${homeFirst}roll for ${col}` : duo ? `Your turn — roll for ${col}` : 'Your turn — tap the dice';
    const pickMsg = helping ? `${homeFirst}tap a glowing ${col} token` : duo ? `Tap a glowing ${col} token to move` : 'Tap a glowing token to move';
    put('.ludo-msg', `${esc(shared ? st.msg : myTurn && st.phase === 'roll' ? rollMsg : myTurn && st.phase === 'pick' ? pickMsg : st.msg)}${opts.timer || ''}`);
    put('.turn-chip', `<span class="sw c-${COLORS[mv].id}"></span>${duo || helping ? `${col} · ` : ''}${esc(cur.name)}`);
    const die = container.querySelector('.ludo-die');
    die.className = `ludo-die c-${COLORS[mv].id}${st.rolling ? ' rolling' : ''}${myTurn && st.phase === 'roll' && !st.rolling ? ' ready' : ''}`;
    setDie(die, st.rolling ? (opts.face || 1) : st.dice || 6);
    // Accessible dice state: enabled only when this player may roll; label carries the final result (never the animation frames).
    const canRoll = myTurn && st.phase === 'roll' && !st.rolling;
    const lr = st.lastRoll, who = x => mine(x) ? 'You' : st.players[x].name;
    const forCol = (x, by = st.turn) => duo || (st.teams && x !== by) ? ` for ${COLORS[x].name}` : '';   // by: the colour whose turn it is
    die.disabled = !canRoll;
    die.setAttribute('aria-label', st.rolling ? `${who(st.turn)} ${mine(st.turn) ? 'are' : 'is'} rolling the dice${forCol(mv)}`
      : canRoll ? `${shared ? `${cur.name}: roll` : 'Roll'} the dice${forCol(mv)}`
      : lr ? `Dice shows ${lr.n}, rolled by ${who(lr.pi)}${forCol(lr.mi, lr.pi)}${st.phase === 'roll' ? `. Waiting for ${who(st.turn)} to roll${forCol(mv)}` : ''}`
      : `Dice not available — ${who(st.turn)}${mine(st.turn) ? '' : '’s'} turn`);
    // Live announcements: exactly once per roll (keyed on the roll number), plus once when it becomes your turn to roll.
    const live = container.querySelector('#ludo-live');
    if (live) {
      const seen = live._roll;
      if (seen === undefined) live._roll = lr ? lr.no : 0;   // first render / resumed game: stay silent
      else if (!st.rolling && lr && lr.no !== seen) {
        live._roll = lr.no;
        const n = lr.n + forCol(lr.mi, lr.pi), six = lr.n === 6, nm = who(lr.pi), me = mine(lr.pi);
        live.textContent = lr.lost ? `${nm} rolled a ${n} — three sixes in a row, ${me ? 'your' : 'their'} turn is lost.`
          : !lr.moves ? `${nm} rolled a ${n}. No legal move${six ? ', but a six rolls again' : ''}.`
          : me && lr.pick ? `You rolled a ${n}. Move required: choose a highlighted token.`
          : me ? `You rolled a ${n}. Your token moves automatically.`
          : `${nm} rolled a ${n}.${shared && lr.pick ? ' Choose a highlighted token.' : ''}`;
      } else if (canRoll && live._turn !== `${st.turn}:${lr ? lr.no : 0}`) {
        live._turn = `${st.turn}:${lr ? lr.no : 0}`;
        live.textContent = shared ? `${cur.name}: roll the dice${forCol(mv)}.` : `Your turn: ${homeFirst.replace(' — ', ', ')}roll the dice${forCol(mv)}.`;
      }
    }
  }
  function resultsHTML(st, buttons = '') {
    const names = p => (st.pairs ? [p.color, LUDO.mate(p.color)].map(i => st.players[i].name) : [p.name]).join(' & ');
    const order = st.players.filter(p => p.kind !== 'none' && !(st.teams && p.color > 1)).sort((a, b) => a.rank - b.rank);   // teams: one row per side, with both colours
    const sw = p => st.teams ? `<span class="lp-sws">${[p.color, LUDO.mate(p.color)].map(c => `<span class="c-${COLORS[c].id}"><span class="sw"></span></span>`).join('')}</span><span class="sr-only">${COLORS[p.color].name} and ${COLORS[LUDO.mate(p.color)].name}: </span>` : '<span class="sw"></span>';
    return `<div class="ludo-results"><h3>🏆 ${st.pairs ? esc(names(order[0])) + ' win!' : order[0].name === 'You' ? 'You win!' : esc(order[0].name) + ' wins!'}</h3>${order.map(p => `<div class="lp c-${COLORS[p.color].id}">${sw(p)}<b>${esc(names(p))}</b><small>${['', '🥇 1st', '🥈 2nd', '🥉 3rd', '4th'][p.rank]}</small></div>`).join('')}${buttons}</div>`;
  }
  return { mount, update, resultsHTML };
})();

/* ======================================================================================= */
/*  Single-phone screen                                                                    */
/* ======================================================================================= */
const Ludo = (() => {
  const KEY = 'cardroom.ludo';
  const CPU = ['Raju', 'Meena', 'Arjun', 'Priya'];
  let el = null, game = null, waiter = null, last = '', face = 1, rollTimer = null;
  let setup = load('setup') || {};
  if (!Array.isArray(setup.seats)) setup = { seats: ['human', 'cpu', 'cpu', 'cpu'], killRule: setup.killRule ?? false };
  // Pass and play (setup.pass): who has each colour, and the names typed in. In "2 colours each" the first two names are used.
  if (!Array.isArray(setup.pSeats) || setup.pSeats.length !== 4) setup.pSeats = ['human', 'human', 'human', 'human'];
  if (!Array.isArray(setup.names)) setup.names = [];
  setup.names = [0, 1, 2, 3].map(i => (typeof setup.names[i] === 'string' ? setup.names[i].slice(0, 12) : ''));
  const numOf = i => (setup.teams === true ? i + 1 : [0, 1, 2, 3].filter(k => k <= i && (!k || setup.pSeats[k] !== 'none')).length);   // empty seats are not counted
  const nameOf = i => setup.names[i].trim() || `Player ${numOf(i)}`;

  function load(k) { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } }
  function save() { try { if (game) localStorage.setItem(KEY + '.game2', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }

  const io = {
    update() { save(); render(); },
    decide(pi, phase) { return new Promise(r => { waiter = { r, phase, at: Date.now(), next: !!last && last !== game.st.players[pi].id }; last = game.st.players[pi].id; render(); }); },
    fx(name, pi, rank) {
      const mine = game && (game.st.players[pi]?.kind === 'human' || (name === 'finish' && LUDO.sameSide(game.st, 0, pi)));   // a partner's last token wins for you too
      if (name === 'dice') Sfx.dice(); else if (name === 'hop') Sfx.hop(); else if (name === 'capture') Sfx.capture(); else if (name === 'home') Sfx.win();
      else if (name === 'lose' && mine) Sfx.lose();
      else if (name === 'finish' && game?.st.shared) {   // several people on this phone: say who it was
        const P = game.st.players, side = game.st.pairs ? [pi, LUDO.mate(pi)].sort() : [pi];
        if (side.some(i => P[i].kind === 'human')) UI.burst(`${side.map(i => P[i].name).join(' & ')} ${rank === 1 ? (side.length > 1 ? 'win!' : 'wins!') : `finishes ${['', '', '2nd', '3rd'][rank]}!`}`, rank === 1 ? 'big' : 'win');
      } else if (name === 'finish' && mine) UI.burst(rank === 1 ? (game.st.pairs ? 'Your team wins!' : 'You win!') : ['', '', '2nd place!', '3rd place!'][rank] || 'Finished!', rank === 1 ? 'big' : 'win');
    },
  };
  function render() {
    if (!el || !game) return;
    clearInterval(rollTimer);
    if (game.st.rolling) rollTimer = setInterval(() => { face = 1 + Math.floor(Math.random() * 6); draw(); }, 70);
    draw();
  }
  function draw() {
    if (!el || !game) return;
    if (!el.querySelector('.ludo-board')) LudoView.mount(el);
    LudoView.update(el, game.st, { me: 0, shared: game.st.shared, face, results: LudoView.resultsHTML(game.st, '<div class="act-row"><button class="b b-ghost" data-l="menu">Setup</button><button class="b b-raise" data-l="again">Play again</button></div>') });
  }
  // setup.teams: you have two colours; with setup.pairs too: 2 vs 2, with a computer as your partner. The seats chosen for the other game stay as they are.
  const pair = (a, b) => `<span class="lp-name">${[a, b].map(i => `<span class="lp-name c-${LUDO.COLORS[i].id}"><span class="sw"></span>${LUDO.COLORS[i].name}</span>`).join(' + ')}</span>`;
  function renderSetup() {
    const pass = setup.pass === true, nameBox = (i, what) => `<input type="text" data-name="${i}" maxlength="12" autocomplete="off" autocapitalize="words" enterkeyhint="done" value="${UI.esc(setup.names[i])}" placeholder="Player ${numOf(i)}" aria-label="Name for ${what}">`;
    const passRow = i => {   // one colour: a name, and who plays it. Red is always a person
      const k = i ? setup.pSeats[i] : 'human', c = LUDO.COLORS[i], kinds = setup.teams === true ? ['human', 'cpu'] : ['human', 'cpu', 'none'];
      return `<div class="pp-row"><span class="c-${c.id}"><span class="sw"></span></span>${k === 'human' ? nameBox(i, c.name) : `<b>${c.name}</b>`}${i ? `<select data-who="${i}" aria-label="${c.name} is played by">${kinds.map(v => `<option value="${v}" ${v === k || (k === 'none' && v === 'cpu' && kinds.length < 3) ? 'selected' : ''}>${{ human: 'Person', cpu: 'Computer', none: 'Empty' }[v]}</option>`).join('')}</select>` : ''}</div>`;
    };
    const teams = setup.teams === true, pairs = teams && setup.pairs === true, seatOpts = i => i === 0 ? '<span class="seg mini"><button class="on" disabled>You</button></span>'
      : `<span class="seg mini">${['cpu', 'none'].map(k => `<button data-seat="${i}:${k}" class="${setup.seats[i] === k ? 'on' : ''}">${k === 'cpu' ? 'Computer' : 'Empty'}</button>`).join('')}</span>`;
    el.innerHTML = `<div class="ludo-setup">
      <div class="ludo-hero">${['red', 'green', 'yellow', 'blue'].map(c => `<span class="token t-${c} static"></span>`).join('')}</div>
      <h2 class="wordmark small">Ludo</h2>
      <p class="tagline">Ludo King-style rules</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone — create a room and pick Ludo</small></div><span class="go">›</span></a>
      <div class="or"><span>or play on this phone</span></div>
      <div class="seg" role="group" aria-label="Who plays"><button type="button" data-pass="0" class="${pass ? '' : 'on'}" aria-pressed="${!pass}">Against computers</button><button type="button" data-pass="1" class="${pass ? 'on' : ''}" aria-pressed="${pass}">Pass &amp; play</button></div>
      <div class="seg" role="group" aria-label="How to play"><button type="button" data-teams="0" class="${teams ? '' : 'on'}" aria-pressed="${!teams}">1 colour each</button><button type="button" data-teams="1" class="${teams && !pairs ? 'on' : ''}" aria-pressed="${teams && !pairs}">2 colours each</button><button type="button" data-teams="2" class="${pairs ? 'on' : ''}" aria-pressed="${pairs}">2 vs 2</button></div>
      <div class="opts">${pass ? (pairs ? [[0, 2], [1, 3]].map(([a, b], k) => `<p class="pp-team">Team ${k + 1}</p>${passRow(a)}${passRow(b)}`).join('')
        : teams ? [0, 1].map(i => `<div class="pp-row">${pair(i, i + 2)}${nameBox(i, `${LUDO.COLORS[i].name} and ${LUDO.COLORS[i + 2].name}`)}</div>`).join('') : [0, 1, 2, 3].map(passRow).join(''))
        : teams ? `<label>${pair(0, 2)}<b>${pairs ? 'You + computer' : 'You'}</b></label><label>${pair(1, 3)}<b>${pairs ? '2 computers' : 'Computer'}</b></label>` : LUDO.COLORS.map((c, i) => `<label><span class="lp-name"><span class="sw c-${c.id}"></span>${c.name}</span>${seatOpts(i)}</label>`).join('')}
        <label class="check"><input type="checkbox" id="kill-rule" ${setup.killRule ? 'checked' : ''}> Must capture a token before entering home</label>
      </div>
      <p class="hint small">A 6 brings a token out; 6, a capture or reaching home rolls again; three 6s lose the turn; ★ and start squares are safe.${pass ? ` <b>Pass &amp; play:</b> everyone uses this phone. The game says whose turn it is, so hand it over or leave it in the middle.${pairs ? ' Partners sit opposite each other and never capture each other. Whoever is all home rolls for their partner, and the first team to bring all 8 tokens home wins.' : teams ? ' Your two colours never capture each other, and the first to bring all 8 tokens home wins.' : ''}` : pairs ? ' <b>2 vs 2:</b> you play red and your partner, a computer, plays yellow. Partners never capture each other, whoever is all home rolls for their partner, and the first team to bring all 8 tokens home wins.' : teams ? ' <b>2 colours each:</b> you against one computer. Your two colours never capture each other, and the first to bring all 8 tokens home wins.' : ''}</p>
      ${resumable() ? '<button class="b b-ghost wide" data-l="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-l="start">Start game</button>
    </div>`;
  }
  // exactly two players → the opponent sits diagonally across from you (yellow), like Ludo King
  function fixDiagonal() {
    const on = setup.seats.map((s, i) => s !== 'none' ? i : -1).filter(i => i >= 0);
    if (on.length === 2) setup.seats = ['human', 'none', 'cpu', 'none'];
  }
  // the same for pass and play, where the names move along with the players
  function fixPass() {
    const on = [0, 1, 2, 3].filter(i => !i || setup.pSeats[i] !== 'none');
    if (on.length !== 2 || on[1] === 2) return;
    [setup.names[2], setup.names[on[1]]] = [setup.names[on[1]], setup.names[2]];
    setup.pSeats = ['human', 'none', setup.pSeats[on[1]], 'none'];
  }
  // who sits where in a pass and play game
  function passSeats(teams, pairs) {
    if (teams && !pairs) return [0, 1, 0, 1].map(i => ({ id: 'n' + i, kind: 'human', name: nameOf(i) }));
    return [0, 1, 2, 3].map(i => { const k = !i ? 'human' : pairs && setup.pSeats[i] === 'none' ? 'cpu' : setup.pSeats[i];
      return { kind: k, name: k === 'human' ? nameOf(i) : k === 'cpu' ? CPU[i] + ' 🤖' : 'Empty' }; });
  }
  const resumable = () => { const s = load('game2'); return s && s.players && !s.over; };
  function start(st) {
    if (el) el.scrollTop = 0;
    game?.stop(); waiter = null; last = '';
    setup.seats[0] = 'human'; fixDiagonal();
    if (st) { setup.teams = st.teams === true; setup.pairs = st.pairs === true; setup.pass = st.shared === true; }   // "Play again" after a resumed game is the same kind of game
    const teams = setup.teams === true, pairs = teams && setup.pairs === true, seats = pairs ? ['human', 'cpu', 'cpu', 'cpu'] : teams ? ['human', 'cpu', 'human', 'cpu'] : setup.seats;
    game = st ? LudoGame.restore(st, io) : new LudoGame({
      seats: setup.pass === true ? passSeats(teams, pairs) : seats.map((k, i) => ({ kind: k, name: k === 'human' ? 'You' : CPU[teams && !pairs ? 1 : i] + ' 🤖' })), killRule: setup.killRule, teams, pairs,
    }, io);
    if (setup.pass === true) game.st.shared = true;
    el.innerHTML = '';
    save(); render(); game.run();
  }
  function leave() { if (!game) return; game.stop(); save(); game = null; waiter = null; clearInterval(rollTimer); renderSetup(); }
  function onClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.seat) {
      const [i, k] = b.dataset.seat.split(':'); setup.seats[+i] = k;
      if (setup.seats.filter(s => s !== 'none').length < 2) setup.seats[+i] = 'cpu';
      fixDiagonal(); save(); return renderSetup();
    }
    if (b.dataset.pass) { setup.pass = b.dataset.pass === '1'; save(); renderSetup(); el.querySelector('[data-pass].on').focus(); return; }
    if (b.dataset.teams) { setup.teams = b.dataset.teams !== '0'; setup.pairs = b.dataset.teams === '2'; save(); renderSetup(); el.querySelector('[data-teams].on').focus(); return; }
    const l = b.dataset.l;
    if (l === 'start' || l === 'again') { setup.killRule = el.querySelector('#kill-rule')?.checked ?? setup.killRule; return start(); }
    if (l === 'resume' && resumable()) return start(load('game2'));
    if (l === 'menu') return leave();
    if (!game || !waiter) return;
    if (game.st.shared && waiter.next && Date.now() - waiter.at < 400) return;   // a second tap from the player before must not roll for the next one
    if (b.classList.contains('ludo-die') && waiter.phase === 'roll') { const w = waiter; waiter = null; w.r('roll'); return; }
    if (b.classList.contains('token') && waiter.phase === 'pick') {
      const pi = +b.dataset.p, ti = +b.dataset.t;
      if (pi === LUDO.mover(game.st, game.st.turn) && game.st.movable.includes(ti)) { const w = waiter; waiter = null; w.r(ti); }
    }
  }
  function onChange(e) {
    if (e.target.id === 'kill-rule') { setup.killRule = e.target.checked; save(); }
    if (e.target.dataset.who) {
      const i = +e.target.dataset.who; setup.pSeats[i] = e.target.value;
      if (setup.pSeats.slice(1).every(k => k === 'none')) setup.pSeats[i] = 'human';
      if (setup.teams !== true) fixPass();
      save(); renderSetup(); el.querySelector(`[data-who="${i}"]`)?.focus();
    }
  }
  function onInput(e) { if (e.target.dataset.name) { setup.names[+e.target.dataset.name] = e.target.value.slice(0, 12); save(); } }
  function mount(container) { el = container; el.onclick = onClick; el.onchange = onChange; el.oninput = onInput; game = null; renderSetup(); }
  function unmount() { game?.stop(); if (game && !game.st.over) save(); game = null; clearInterval(rollTimer); if (el) el.onclick = el.onchange = el.oninput = null; el = null; }
  return { mount, unmount, leave, get game() { return game; } };
})();
