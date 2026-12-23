// Mega Ludo — Ludo for 2 to 8 players on a star-shaped board with one arm per player.
// Same rules as the classic game (kept separate, so classic Ludo is untouched):
//  • a 6 brings a token out        • 6, a capture or reaching home earns another roll
//  • three 6s in a row lose the turn • start squares and stars are safe
//  • exact roll to reach home       • optional: capture at least once before entering the home column
//   MEGA         : board geometry for any number of arms (4 to 8) — pure maths, no DOM
//   MegaLudoGame : rules engine (no DOM) — runs on this phone, or on the room host for online play
//   MegaView     : draws the board for any player
//   MegaLudo     : the single-phone screen (you against computer players)
const MEGA = (() => {
  const COLORS = [
    { id: 'red', name: 'Red' }, { id: 'green', name: 'Green' }, { id: 'yellow', name: 'Yellow' }, { id: 'blue', name: 'Blue' },
    { id: 'orange', name: 'Orange' }, { id: 'purple', name: 'Purple' }, { id: 'teal', name: 'Teal' }, { id: 'pink', name: 'Pink' },
  ];
  const MAX = 8;
  const r3 = x => Math.round(x * 1000) / 1000;
  const cache = {};
  // One arm per colour, arm 0 at the bottom, going clockwise. In an arm's own frame, u runs outwards from the centre and v
  // across it (v = −1 is the counter-clockwise lane, +1 the clockwise lane, 0 the home column).
  //   ring, per arm:  S cells going out along v=−1 · 3 cells round the tip · S cells coming back along v=+1
  //   a colour starts on the first cell after its tip, and turns into its home column at the middle of its own tip
  function board(arms) {
    if (cache[arms]) return cache[arms];
    const S = arms <= 5 ? 5 : 4, B = 2 * S + 3, M = arms * B, phi = 2 * Math.PI / arms;
    // where the first lane cell sits: neighbouring arms must be one diagonal step apart (the classic board has √2)
    const gap = u => 2 * Math.hypot(u, 1) * Math.sin(phi / 2 - Math.atan(1 / u));
    let lo = 1 / Math.tan(phi / 2) + 1e-6, hi = 40;
    for (let i = 0; i < 70; i++) { const mid = (lo + hi) / 2; if (gap(mid) < Math.SQRT2) lo = mid; else hi = mid; }
    const u0 = r3((lo + hi) / 2);
    const th = k => Math.PI / 2 + k * phi;
    const pt = (k, u, v) => { const a = th(k), c = Math.cos(a), s = Math.sin(a); return [r3(u * c - v * s), r3(u * s + v * c)]; };
    const ring = [], ringArm = [];
    const add = (k, u, v) => { ring.push(pt(k, u, v)); ringArm.push(k); };
    for (let k = 0; k < arms; k++) {
      for (let i = 0; i < S; i++) add(k, u0 + i, -1);
      for (const v of [-1, 0, 1]) add(k, u0 + S, v);
      for (let i = 0; i < S; i++) add(k, u0 + S - 1 - i, 1);
    }
    const starts = [], safe = new Set(), stars = new Set();
    for (let k = 0; k < arms; k++) { const s = k * B + S + 3, st = k * B + 3; starts.push(s); safe.add(s); safe.add(st); stars.add(st); }
    const homeU = i => u0 + S - 1 - i, endU = homeU(4) - 1;
    const home = [], end = [], yard = [];
    const rho = Math.max((1.5 + 1.75) / Math.sin(phi / 2), 0.72 * (u0 + S + 1));
    const D = Math.min(4.4, 2 * (rho * Math.sin(phi / 2) - 1.75));
    for (let k = 0; k < arms; k++) {
      home.push([0, 1, 2, 3, 4].map(i => pt(k, homeU(i), 0)));
      end.push(pt(k, endU, 0));
      const a = th(k) + phi / 2;
      yard.push([r3(rho * Math.cos(a)), r3(rho * Math.sin(a))]);
    }
    const R = r3(Math.max(Math.hypot(u0 + S + 0.5, 1.5), rho + D / 2) + 0.7);
    const deg = k => r3(th(k) * 180 / Math.PI);
    return cache[arms] = { arms, S, B, M, phi, u0, R, D, rho, ring, ringArm, starts, safe, stars, home, end, yard, endU, homeU, pt, th, deg, tk: 0.82,
      rc: r3(homeU(4) - 0.5) };
  }
  const SPOT = { 1: [[0, 0]], 2: [[-1, 0], [1, 0]], 3: [[-1, -.8], [1, -.8], [0, .9]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]] };
  const spot = (G, k, ti, T) => { const o = (SPOT[T] || SPOT[4])[ti] || [0, 0]; return [G.yard[k][0] + o[0] * G.D / 4, G.yard[k][1] + o[1] * G.D / 4]; };
  // n players → how many arms, and which arms they sit on (two players face each other; up to four use the classic four arms)
  const layout = n => n <= 4 ? { arms: 4, seats: n === 2 ? [0, 2] : n === 3 ? [0, 1, 2] : [0, 1, 2, 3] } : { arms: n, seats: Array.from({ length: n }, (_, i) => i) };
  const cell = (G, pi, t) => (G.starts[pi] + t) % G.M;
  const ord = n => ['', '1st', '2nd', '3rd'][n] || n + 'th';
  const medal = n => ['', '🥇 1st', '🥈 2nd', '🥉 3rd'][n] || ord(n);
  return { COLORS, MAX, board, layout, spot, cell, ord, medal };
})();

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update(), decide(pi, 'roll' | 'pick', moves) → Promise<'roll' | tokenIndex>, fx(name, pi, extra) }
class MegaLudoGame {
  // seats: one entry per arm — { kind: 'human' | 'cpu' | 'none', name, id? }
  constructor({ seats, killRule, tokens }, io) {
    this.io = io; this.gen = 0;
    const T = [1, 2, 3, 4].includes(tokens) ? tokens : 4;
    this.st = {
      arms: seats.length, tokens: T,
      players: seats.map((s, i) => ({ id: s.id || 'p' + i, color: i, kind: s.kind, name: s.name, tokens: Array.from({ length: T }, () => ({ t: -1, h: -1 })), kills: 0, rank: 0 })),
      turn: 0, dice: 6, sixes: 0, killRule: !!killRule, ranks: 0, over: false, msg: '', log: [], phase: 'roll', movable: [], rolling: false, seq: 0,
    };
    this.G = MEGA.board(this.st.arms);
    this.st.turn = Math.max(0, this.st.players.findIndex(p => p.kind !== 'none'));
  }
  static restore(st, io) { const g = Object.create(MegaLudoGame.prototype); g.io = io; g.gen = 0; g.st = st; g.G = MEGA.board(st.arms); st.rolling = false; st.movable = [];
    g.resume = st.phase === 'pick' && !st.over;   // reloaded while choosing a token: keep the dice already thrown
    return g; }
  sleep(ms) { const g = this.gen; return new Promise((res, rej) => setTimeout(() => (g === this.gen ? res() : rej(MegaLudoGame.ABORT)), ms)); }
  up() { this.st.seq++; this.io.update(); }
  stop() { this.gen++; }
  log(t) { GameLog.add(this.st, t); }
  cell(pi, t) { return MEGA.cell(this.G, pi, t); }

  /* rules */
  canEnterHome(p) { return !this.st.killRule || p.kills > 0; }
  occupancy() {
    const m = new Map();
    this.st.players.forEach((p, pi) => p.kind !== 'none' && p.tokens.forEach((tk, ti) => {
      if (tk.t >= 0 && tk.h < 0) { const c = this.cell(pi, tk.t); (m.get(c) || m.set(c, []).get(c)).push({ pi, ti }); }
    }));
    return m;
  }
  path(pi, ti, d) {
    const p = this.st.players[pi], tk = p.tokens[ti], M = this.G.M;
    if (tk.h === 5) return null;
    if (tk.t < 0) return d === 6 ? [{ t: 0, h: -1 }] : null;
    const out = [];
    let t = tk.t, h = tk.h;
    for (let k = 1; k <= d; k++) {
      if (h >= 0) { h++; if (h > 5) return null; }
      else if (t % M === M - 2 && this.canEnterHome(p)) h = 0;
      else t++;
      out.push({ t, h });
    }
    return out;
  }
  legalMoves(pi, d) {
    const moves = [];
    this.st.players[pi].tokens.forEach((_, ti) => { const pth = this.path(pi, ti, d); if (pth) moves.push({ ti, path: pth }); });
    return moves;
  }
  danger(pi, cell) {
    if (this.G.safe.has(cell)) return false;
    const M = this.G.M;
    return this.st.players.some((q, qi) => qi !== pi && q.kind !== 'none' && q.tokens.some(tk => {
      if (tk.t < 0 || tk.h >= 0) return false;
      const back = (cell - this.cell(qi, tk.t) + M) % M; return back >= 1 && back <= 6;
    }));
  }
  aiPick(pi, moves) {
    const occ = this.occupancy(), st = this.st, safe = this.G.safe;
    let best = moves[0], bestScore = -1e9;
    for (const m of moves) {
      const tk = st.players[pi].tokens[m.ti], end = m.path[m.path.length - 1];
      let s = Math.random() * 3;
      if (end.h === 5) s += 100; else if (end.h >= 0 && tk.h < 0) s += 35;
      if (tk.t < 0) s += 55;
      if (end.h < 0) {
        const cell = this.cell(pi, end.t), here = occ.get(cell) || [];
        const foes = here.filter(o => o.pi !== pi);
        if (!safe.has(cell) && foes.length) s += 90 + Math.max(...foes.map(o => st.players[o.pi].tokens[o.ti].t)) * 0.5;
        if (safe.has(cell)) s += 18;
        if (this.danger(pi, cell)) s -= 45;
        if (here.some(o => o.pi === pi)) s += 12;
      }
      if (tk.t >= 0 && tk.h < 0 && this.danger(pi, this.cell(pi, tk.t))) s += 28;
      s += Math.max(0, tk.t) * 0.25;
      if (s > bestScore) { bestScore = s; best = m; }
    }
    return best;
  }

  /* turn loop */
  live() { return this.st.players.filter(p => p.kind !== 'none' && !p.rank); }
  async run() { try { await this.loop(); } catch (e) { if (e !== MegaLudoGame.ABORT) console.error(e); } }
  async loop() {
    const st = this.st;
    while (!st.over) {
      const pi = st.turn, p = st.players[pi];
      if (p.kind === 'none' || p.rank) { this.next(); continue; }
      const resume = this.resume; this.resume = null;
      let d = st.dice;
      if (!resume) {
        st.phase = 'roll'; st.movable = [];
        st.msg = p.kind === 'cpu' ? `${p.name} is rolling…` : `${p.name}: tap the dice`;
        if (p.kind === 'cpu') { this.up(); await this.sleep(650); } else await this.ask(pi, 'roll');
        d = await this.roll();
        if (d === 6) st.sixes++; else st.sixes = 0;
        st.rollNo = (st.rollNo || 0) + 1; st.phase = 'rolled';
        this.log(`${p.name} rolled ${d}`);
        if (st.sixes === 3) { st.lastRoll = { no: st.rollNo, pi, n: d, moves: 0, lost: true }; st.msg = `Three 6s in a row — ${p.name} loses the turn!`; this.log(st.msg); this.io.fx('lose', pi); st.sixes = 0; this.up(); await this.sleep(1300); this.next(); continue; }
      }
      const moves = this.legalMoves(pi, d);
      const same = moves.every(m => JSON.stringify(p.tokens[m.ti]) === JSON.stringify(p.tokens[moves[0].ti]));
      st.lastRoll = { no: st.rollNo, pi, n: d, moves: moves.length, pick: p.kind !== 'cpu' && moves.length > 1 && !same };
      if (!moves.length) {
        st.msg = d === 6 ? 'No move — but a 6 rolls again' : `${p.name} has no move`;
        this.log(d === 6 ? `${p.name} has no move — a 6 rolls again` : st.msg);
        this.up(); await this.sleep(950);
        if (d !== 6) this.next();
        continue;
      }
      let mv;
      if (p.kind === 'cpu') { await this.sleep(450); mv = this.aiPick(pi, moves); }
      else if (moves.length === 1 || same) { await this.sleep(250); mv = moves[0]; }
      else {
        st.movable = moves.map(m => m.ti); st.msg = `${p.name}: tap a token to move`;
        const ti = await this.ask(pi, 'pick', moves);
        mv = moves.find(m => m.ti === ti) || this.aiPick(pi, moves);
      }
      st.movable = []; st.phase = 'move';
      const res = await this.move(pi, mv);
      const done = p.tokens.every(tk => tk.h === 5);
      if (done && !p.rank) {
        p.rank = ++st.ranks;
        st.msg = `${p.name} finishes ${MEGA.ord(p.rank)}!`; this.log(st.msg);
        this.io.fx('finish', pi, p.rank);
        if (this.live().length <= 1) {
          const last = this.live()[0]; if (last) last.rank = ++st.ranks;
          this.log('Game over');
          st.over = true; st.phase = 'over'; this.up(); return;
        }
      }
      const extra = !p.rank && (d === 6 || res.captured || res.home);
      if (res.captured) this.log(`${p.name} captured ${res.captured}`);
      else if (res.home) this.log(`${p.name} got a token home`);
      else if (mv.path[0].t === 0 && p.tokens[mv.ti].t === 0 && mv.path.length === 1) this.log(`${p.name} brought a token out`);
      if (res.captured) st.msg = `${p.name} captured ${res.captured}! Roll again`;
      else if (res.home && !done) st.msg = `${p.name} got a token home! Roll again`;
      else if (d === 6 && extra) st.msg = `${p.name} rolled a six! Roll again`;
      if (!extra) this.next();
      this.up();
      if (extra) await this.sleep(500);
    }
  }
  async ask(pi, phase, moves) {
    this.st.phase = phase; this.up();
    const g = this.gen; const a = await this.io.decide(pi, phase, moves);
    if (g !== this.gen) throw MegaLudoGame.ABORT;
    return a;
  }
  next() {
    const st = this.st, n = st.players.length;
    st.sixes = 0;
    for (let k = 1; k <= n; k++) { const i = (st.turn + k) % n; const q = st.players[i]; if (q.kind !== 'none' && !q.rank) { st.turn = i; break; } }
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
      const cell = this.cell(pi, tk.t);
      if (!this.G.safe.has(cell)) {
        const victims = [];
        st.players.forEach((q, qi) => { if (qi !== pi && q.kind !== 'none') q.tokens.forEach(o => { if (o.t >= 0 && o.h < 0 && this.cell(qi, o.t) === cell) { o.t = -1; o.h = -1; victims.push(q.name); } }); });
        if (victims.length) { p.kills++; res.captured = [...new Set(victims)].join(' & '); this.io.fx('capture', pi); this.up(); await this.sleep(350); }
      }
    }
    if (res.home) this.io.fx('home', pi);
    return res;
  }
  forfeit(pi) {   // a player left the room: a computer takes over their colour
    const p = this.st.players[pi];
    if (p && p.kind === 'human') { this.log(`${p.name} left — a computer takes over`); p.kind = 'cpu'; p.name = p.name + ' 🤖'; this.up(); }
  }
}
MegaLudoGame.ABORT = Symbol('abort');

/* ======================================================================================= */
/*  View — builds the board once, then moves token elements so hops animate smoothly       */
/* ======================================================================================= */
const MegaView = (() => {
  const esc = s => UI.esc(s);
  const f = x => +x.toFixed(2);
  const col = k => MEGA.COLORS[k];
  function svg(G, T) {
    const { arms, S, u0, R, D, ring, ringArm, starts, stars, home, end, yard, pt, deg, th, phi, rc } = G;
    const at = (p, rot, inner) => `<g transform="translate(${f(p[0])} ${f(p[1])}) rotate(${rot})">${inner}</g>`;
    let s = `<svg class="mludo-svg" viewBox="${-R} ${-R} ${2 * R} ${2 * R}" aria-hidden="true" focusable="false">`;
    // the cream plate: the centre polygon plus one corridor per arm
    const poly = [];
    for (let k = 0; k < arms; k++) { poly.push(pt(k, u0 - 0.6, -1.55), pt(k, u0 - 0.6, 1.55)); }
    s += `<polygon class="mp-plate" points="${poly.map(p => f(p[0]) + ',' + f(p[1])).join(' ')}"/>`;
    for (let k = 0; k < arms; k++) s += `<rect class="mp-plate" x="${f(u0 - 0.6)}" y="-1.55" width="${f(S + 1.2)}" height="3.1" rx=".32" transform="rotate(${deg(k)})"/>`;
    // the home triangles in the middle
    for (let k = 0; k < arms; k++) {
      const a = th(k) - phi / 2, b = th(k) + phi / 2;
      s += `<path class="mp-wedge c-${col(k).id}" d="M0 0L${f(rc * Math.cos(a))} ${f(rc * Math.sin(a))}A${f(rc)} ${f(rc)} 0 0 1 ${f(rc * Math.cos(b))} ${f(rc * Math.sin(b))}Z"/>`;
    }
    // yards
    for (let k = 0; k < arms; k++) {
      s += `<circle class="mp-yard c-${col(k).id}" cx="${f(yard[k][0])}" cy="${f(yard[k][1])}" r="${f(D / 2)}"/><circle class="mp-yard-in" cx="${f(yard[k][0])}" cy="${f(yard[k][1])}" r="${f(D / 2 - 0.38)}"/>`;
      for (let ti = 0; ti < T; ti++) { const p = MEGA.spot(G, k, ti, T); s += `<circle class="mp-spot c-${col(k).id}" cx="${f(p[0])}" cy="${f(p[1])}" r=".4"/>`; }
    }
    // the loop
    const sq = '<rect x="-.46" y="-.46" width=".92" height=".92" rx=".12"/>';
    ring.forEach((p, i) => {
      const owner = starts.indexOf(i), rot = deg(ringArm[i]);
      s += `<g class="mp-cell${owner >= 0 ? ' c-' + col(owner).id + ' col' : ''}" transform="translate(${f(p[0])} ${f(p[1])}) rotate(${rot})">${sq.replace('<rect', '<rect class="mp-sq"')}`;
      if (owner >= 0) s += `<path class="mp-arrow" transform="rotate(180)" d="M-.28-.17H.1V-.3L.34 0L.1.3V.17H-.28Z"/>`;
      else if (stars.has(i)) s += `<text class="mp-star" y=".04" text-anchor="middle" dominant-baseline="central">★</text>`;
      s += '</g>';
    });
    for (let k = 0; k < arms; k++) home[k].forEach(p => { s += at(p, deg(k), `<rect class="mp-sq col c-${col(k).id}" x="-.46" y="-.46" width=".92" height=".92" rx=".12"/>`); });
    return s + '</svg>';
  }
  function mount(container, st, footer = '') {
    const G = MEGA.board(st.arms), T = st.tokens || 4;
    container.dataset.arms = st.arms; container.dataset.tokens = T; container._footer = footer;
    container.innerHTML = `<div class="ludo mludo">
      <div class="ludo-players" id="lp-top"></div>
      <div class="fit"><div class="ludo-board mludo-board" style="--tk:${f(G.tk / (2 * G.R) * 100)}"><div class="mludo-grid">${svg(G, T)}</div><div class="ludo-tokens">${
        st.players.map((p, pi) => Array.from({ length: T }, (_, ti) => `<button class="token t-${col(pi).id}" data-p="${pi}" data-t="${ti}" aria-label="${col(pi).name} token ${ti + 1}" disabled></button>`).join('')).join('')
      }</div></div></div>
      <div class="ludo-players" id="lp-bottom"></div>
      <div class="sr-only" id="ludo-live" role="status" aria-live="polite" aria-atomic="true"></div>
      <div class="dock ludo-dock">
        <div class="ludo-msg"></div>
        <div class="ludo-row"><div class="turn-chip"></div><button class="ludo-die dice-btn" aria-label="Roll the dice" disabled></button><div class="ludo-side">${footer}</div></div>
      </div>
    </div>`;
  }
  // (re)build when the board is missing or is a different shape — returns true when it had to
  function ensure(container, st, footer) {
    if (container.querySelector('.mludo-board') && container.dataset.arms === String(st.arms) && container.dataset.tokens === String(st.tokens || 4)) return false;
    mount(container, st, footer); return true;
  }
  function place(G, st, pi, ti) {
    const tk = st.players[pi].tokens[ti];
    if (tk.t < 0) return MEGA.spot(G, pi, ti, st.tokens || 4);
    if (tk.h === 5) return G.end[pi];
    if (tk.h >= 0) return G.home[pi][tk.h];
    return G.ring[MEGA.cell(G, pi, tk.t)];
  }
  function setDie(node, n) { if (node.dataset.n !== String(n)) { node.dataset.n = n; node.innerHTML = '<i></i>'.repeat(n); } }
  // opts: { me: seat this phone controls (-1 = watching), face: dice face while rolling, timer: html, results: html }
  function update(container, st, opts) {
    if (!container.querySelector('.mludo-board')) return;
    const dk = container.querySelector('.ludo-dock');
    if (!st.over && dk && dk.dataset.over === '1') mount(container, st, container._footer || '');   // a new game on the same board (rematch): rebuild the dock
    const G = MEGA.board(st.arms), pct = v => (v + G.R) / (2 * G.R) * 100, unit = 0.22 / (2 * G.R) * 100;
    const groups = new Map();
    st.players.forEach((p, pi) => p.tokens.forEach((tk, ti) => {
      const [x, y] = place(G, st, pi, ti), k = x.toFixed(2) + ',' + y.toFixed(2);
      (groups.get(k) || groups.set(k, []).get(k)).push({ pi, ti, x, y });
    }));
    const myTurn = opts.me === st.turn && !st.over;
    const movable = new Set(myTurn && st.phase === 'pick' ? st.movable : []);
    groups.forEach(list => list.forEach((o, i) => {
      const node = container.querySelector(`.token[data-p="${o.pi}"][data-t="${o.ti}"]`); if (!node) return;
      const tk = st.players[o.pi].tokens[o.ti], n = list.length, inYard = tk.t < 0;
      const off = n > 1 && !inYard ? [[-1, -1], [1, 1], [1, -1], [-1, 1]][i % 4] : [0, 0];
      node.style.left = (pct(o.x) + off[0] * unit) + '%';
      node.style.top = (pct(o.y) + off[1] * unit) + '%';
      node.classList.toggle('small', n > 1 && !inYard);
      const canMove = o.pi === st.turn && movable.has(o.ti);
      node.classList.toggle('movable', canMove);
      node.classList.toggle('done', tk.h === 5);
      node.classList.toggle('on-safe', tk.t >= 0 && tk.h < 0 && G.safe.has(MEGA.cell(G, o.pi, tk.t)));
      node.hidden = st.players[o.pi].kind === 'none';
      node.disabled = !canMove;
      const where = tk.h === 5 ? 'finished' : tk.h >= 0 ? 'in the home column' : tk.t < 0 ? 'in the yard' : G.safe.has(MEGA.cell(G, o.pi, tk.t)) ? 'on a safe square' : 'on the track';
      node.setAttribute('aria-label', `${col(o.pi).name} token ${o.ti + 1}, ${where}${canMove ? ', can move — press to move this token' : ', not movable now'}`);
    }));
    const T = st.tokens || 4;
    const put = (sel, html) => { const n = container.querySelector(sel); if (n._html !== html) { n.innerHTML = html; n._html = html; } };   // the dice redraws 14 times a second: leave what didn't change alone
    const badge = pi => {
      const p = st.players[pi];
      if (p.kind === 'none') return '';
      const home = p.tokens.filter(t => t.h === 5).length;
      return `<div class="lp c-${col(pi).id}${st.turn === pi && !st.over ? ' active' : ''}${pi === opts.me ? ' me' : ''}">
        <span class="sw"></span><b>${esc(p.name)}${pi === opts.me && p.name !== 'You' ? ' (you)' : ''}</b>
        <small>${p.rank ? MEGA.medal(p.rank) : `<span aria-hidden="true">${home}/${T}</span><span class="sr-only">${home} of ${T} home</span>${st.killRule && !p.kills ? ' 🔒' : ''}`}</small></div>`;
    };
    const seats = st.players.map((_, i) => i).filter(i => st.players[i].kind !== 'none');
    const half = Math.ceil(seats.length / 2);
    put('#lp-top', seats.slice(half).map(badge).join(''));
    put('#lp-bottom', seats.slice(0, half).map(badge).join(''));
    container.querySelector('.ludo').dataset.players = seats.length;
    const dock = container.querySelector('.ludo-dock');
    if (st.over) { if (dock.dataset.over !== '1') { dock.dataset.over = '1'; dock.innerHTML = opts.results || ''; } return; }
    if (dock.dataset.over === '1') return;
    const cur = st.players[st.turn];
    put('.ludo-msg', `${esc(myTurn && st.phase === 'roll' ? 'Your turn — tap the dice' : myTurn && st.phase === 'pick' ? 'Tap a glowing token to move' : st.msg)}${opts.timer || ''}`);
    put('.turn-chip', `<span class="sw c-${col(st.turn).id}"></span>${esc(cur.name)}`);
    const die = container.querySelector('.ludo-die');
    die.className = `ludo-die c-${col(st.turn).id}${st.rolling ? ' rolling' : ''}${myTurn && st.phase === 'roll' && !st.rolling ? ' ready' : ''}`;
    setDie(die, st.rolling ? (opts.face || 1) : st.dice || 6);
    const canRoll = myTurn && st.phase === 'roll' && !st.rolling;
    const lr = st.lastRoll, who = x => x === opts.me ? 'You' : st.players[x].name;
    die.disabled = !canRoll;
    die.setAttribute('aria-label', st.rolling ? `${who(st.turn)} ${st.turn === opts.me ? 'are' : 'is'} rolling the dice`
      : canRoll ? 'Roll the dice'
      : lr ? `Dice shows ${lr.n}, rolled by ${who(lr.pi)}${st.phase === 'roll' ? `. Waiting for ${who(st.turn)} to roll` : ''}`
      : `Dice not available — ${who(st.turn)}${st.turn === opts.me ? '' : '’s'} turn`);
    const live = container.querySelector('#ludo-live');
    if (live) {
      const seen = live._roll;
      if (seen === undefined) live._roll = lr ? lr.no : 0;
      else if (!st.rolling && lr && lr.no !== seen) {
        live._roll = lr.no;
        const n = lr.n, nm = who(lr.pi), me = lr.pi === opts.me;
        live.textContent = lr.lost ? `${nm} rolled a ${n} — three sixes in a row, ${me ? 'your' : 'their'} turn is lost.`
          : !lr.moves ? `${nm} rolled a ${n}. No legal move${n === 6 ? ', but a six rolls again' : ''}.`
          : me && lr.pick ? `You rolled a ${n}. Move required: choose a highlighted token.`
          : me ? `You rolled a ${n}. Your token moves automatically.`
          : `${nm} rolled a ${n}.`;
      } else if (canRoll && live._turn !== `${st.turn}:${lr ? lr.no : 0}`) {
        live._turn = `${st.turn}:${lr ? lr.no : 0}`;
        live.textContent = 'Your turn: roll the dice.';
      }
    }
  }
  function resultsHTML(st, buttons = '') {
    const order = st.players.filter(p => p.kind !== 'none').sort((a, b) => a.rank - b.rank);
    return `<div class="ludo-results"><h3>🏆 ${order[0].name === 'You' ? 'You win!' : esc(order[0].name) + ' wins!'}</h3>${order.map(p => `<div class="lp c-${col(p.color).id}"><span class="sw"></span><b>${esc(p.name)}</b><small>${MEGA.medal(p.rank)}</small></div>`).join('')}${buttons}</div>`;
  }
  return { mount, ensure, update, resultsHTML };
})();

/* ======================================================================================= */
/*  Single-phone screen                                                                    */
/* ======================================================================================= */
const MegaLudo = (() => {
  const KEY = 'cardroom.megaludo';
  const CPU = ['Raju 🤖', 'Meena 🤖', 'Arjun 🤖', 'Priya 🤖', 'Kabir 🤖', 'Nisha 🤖', 'Vikram 🤖'];
  let el = null, game = null, waiter = null, face = 1, rollTimer = null;
  let setup = load('setup') || {};
  setup = { players: Math.min(MEGA.MAX, Math.max(2, +setup.players || 6)), tokens: [2, 3, 4].includes(+setup.tokens) ? +setup.tokens : 4, killRule: !!setup.killRule };

  function load(k) { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } }
  function save() { try { if (game) localStorage.setItem(KEY + '.game', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }

  const io = {
    update() { save(); render(); },
    decide(pi, phase) { return new Promise(r => { waiter = { r, phase }; render(); }); },
    fx(name, pi, rank) {
      const mine = game && game.st.players[pi]?.kind === 'human';
      if (name === 'dice') Sfx.dice(); else if (name === 'hop') Sfx.hop(); else if (name === 'capture') Sfx.capture(); else if (name === 'home') Sfx.win();
      else if (name === 'lose' && mine) Sfx.lose();
      else if (name === 'finish' && mine) UI.burst(rank === 1 ? 'You win!' : ['', '', '2nd place!', '3rd place!'][rank] || 'Finished!', rank === 1 ? 'big' : 'win');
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
    MegaView.ensure(el, game.st);
    MegaView.update(el, game.st, { me: 0, face, results: MegaView.resultsHTML(game.st, '<div class="act-row"><button class="b b-ghost" data-l="menu">Setup</button><button class="b b-raise" data-l="again">Play again</button></div>') });
  }
  function renderSetup() {
    const L = MEGA.layout(setup.players);
    el.innerHTML = `<div class="ludo-setup mludo-setup">
      <div class="ludo-hero">${MEGA.COLORS.slice(0, L.arms).map(c => `<span class="token t-${c.id} static"></span>`).join('')}</div>
      <h2 class="wordmark small">Mega Ludo</h2>
      <p class="tagline">Ludo for up to 8 players</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone — create a room and pick Mega Ludo</small></div><span class="go">›</span></a>
      <div class="or"><span>or play against the computer</span></div>
      <div class="opts">
        <label>Players <span class="stepper"><button data-s="-1" aria-label="Fewer players" ${setup.players <= 2 ? 'disabled' : ''}>−</button><b>${setup.players}</b><button data-s="1" aria-label="More players" ${setup.players >= MEGA.MAX ? 'disabled' : ''}>+</button></span></label>
        <label>Tokens each <span class="seg mini">${[2, 3, 4].map(n => `<button data-tok="${n}" class="${setup.tokens === n ? 'on' : ''}">${n}</button>`).join('')}</span></label>
        <label class="check"><input type="checkbox" id="kill-rule" ${setup.killRule ? 'checked' : ''}> Must capture a token before entering home</label>
      </div>
      <p class="hint small">You and ${setup.players - 1} computer player${setup.players > 2 ? 's' : ''} on ${L.arms === 8 ? 'an' : 'a'} ${L.arms}-armed board. A 6 brings a token out; 6, a capture or reaching home rolls again; three 6s lose the turn; ★ and start squares are safe.${setup.players > 4 ? ' Big tables are long — fewer tokens each makes a quicker game.' : ''}</p>
      ${resumable() ? '<button class="b b-ghost wide" data-l="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-l="start">Start game</button>
    </div>`;
  }
  const resumable = () => { const s = load('game'); return s && s.players && s.arms && !s.over; };
  function start(st) {
    if (el) el.scrollTop = 0;
    game?.stop(); waiter = null;
    if (st) game = MegaLudoGame.restore(st, io);
    else {
      const L = MEGA.layout(setup.players), n = L.arms;
      const seats = Array.from({ length: n }, (_, i) => {
        const at = L.seats.indexOf(i);
        return at < 0 ? { kind: 'none', name: 'Empty' } : at === 0 ? { kind: 'human', name: 'You' } : { kind: 'cpu', name: CPU[at - 1] };
      });
      game = new MegaLudoGame({ seats, killRule: setup.killRule, tokens: setup.tokens }, io);
    }
    el.innerHTML = '';
    save(); render(); game.run();
  }
  function leave() { if (!game) return; game.stop(); save(); game = null; waiter = null; clearInterval(rollTimer); renderSetup(); }
  function onClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.s) { setup.players = Math.min(MEGA.MAX, Math.max(2, setup.players + +b.dataset.s)); save(); return renderSetup(); }
    if (b.dataset.tok) { setup.tokens = +b.dataset.tok; save(); return renderSetup(); }
    const l = b.dataset.l;
    if (l === 'start' || l === 'again') { setup.killRule = el.querySelector('#kill-rule')?.checked ?? setup.killRule; return start(); }
    if (l === 'resume' && resumable()) return start(load('game'));
    if (l === 'menu') return leave();
    if (!game || !waiter) return;
    if (b.classList.contains('ludo-die') && waiter.phase === 'roll') { const w = waiter; waiter = null; w.r('roll'); return; }
    if (b.classList.contains('token') && waiter.phase === 'pick') {
      const pi = +b.dataset.p, ti = +b.dataset.t;
      if (pi === game.st.turn && game.st.movable.includes(ti)) { const w = waiter; waiter = null; w.r(ti); }
    }
  }
  function onChange(e) { if (e.target.id === 'kill-rule') { setup.killRule = e.target.checked; save(); } }
  function mount(container) { el = container; el.onclick = onClick; el.onchange = onChange; game = null; renderSetup(); }
  function unmount() { game?.stop(); if (game && !game.st.over) save(); game = null; clearInterval(rollTimer); if (el) el.onclick = el.onchange = null; el = null; }
  return { mount, unmount, leave, get game() { return game; } };
})();
