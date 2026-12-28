// Mega Ludo — Ludo for 2 to 8 players on a many-sided board with one full Ludo arm per player.
// Same rules as the classic game (kept separate, so classic Ludo is untouched):
//  • a 6 brings a token out        • 6, a capture or reaching home earns another roll
//  • three 6s in a row lose the turn • start squares and stars are safe
//  • exact roll to reach home       • optional: capture at least once before entering the home column
//  • optional Teams for an even number of players: partners sit opposite each other; two players run two colours each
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
  // The board, in squares, centred on 0,0 with y pointing down. The middle is a polygon with one side per arm, three squares long;
  // on every side stands a classic arm, 3 wide and 6 long, and the wedge between two arms is a yard with a name band on its rim.
  // In an arm's own frame, u runs outwards from the centre and v across it (v = −1 is the counter-clockwise lane, +1 the
  // clockwise lane, 0 the home column). A colour's yard is on the clockwise side of its arm; the yard of seat `front` is at the bottom.
  //   ring, per arm:  S cells going out along v=−1 · 3 cells round the tip · S cells coming back along v=+1
  //   a colour starts on the first cell after its tip, and turns into its home column at the middle of its own tip
  const S = 5, B = 2 * S + 3, BAND = 1.15, ROUND = .3;   // ROUND: the white panels in the yards get their round corners from a stroke this far out
  // move every edge of a convex polygon (clockwise on screen) inwards by d
  function inset(poly, d) {
    const n = poly.length, edge = i => {
      const [a, b] = [poly[i % n], poly[(i + 1) % n]], l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
      return [nx, ny, nx * a[0] + ny * a[1] + d];
    };
    return poly.map((_, i) => { const [a, b, c] = edge(i + n - 1), [e, g, h] = edge(i), det = a * g - b * e; return [(c * g - b * h) / det, (a * h - c * e) / det]; });
  }
  //   `front`: the seat whose yard is at the bottom (drawing only; the loop and its numbers stay the same)
  function board(arms, front = 0) {
    const key = arms + ':' + front; if (cache[key]) return cache[key];
    const M = arms * B, phi = 2 * Math.PI / arms, square = arms === 4;
    const rc = 1.5 / Math.tan(phi / 2), u0 = rc + .5, U = rc + S + 1;   // distance from the centre to the polygon's side, the first lane square, the arm's end
    const th = k => Math.PI / 2 - (square ? 0 : phi / 2) + (k - front) * phi;      // four arms point up, down, left and right, like the classic board
    const pt = (k, u, v) => { const a = th(k), c = Math.cos(a), s = Math.sin(a); return [r3(u * c - v * s), r3(u * s + v * c)]; };
    const deg = k => r3(th(k) * 180 / Math.PI);
    const ring = [], ringArm = [], starts = [], safe = new Set(), stars = new Set(), home = [], end = [];
    const add = (k, u, v) => { ring.push(pt(k, u, v)); ringArm.push(k); };
    for (let k = 0; k < arms; k++) {
      for (let i = 0; i < S; i++) add(k, u0 + i, -1);
      for (const v of [-1, 0, 1]) add(k, u0 + S, v);
      for (let i = 0; i < S; i++) add(k, u0 + S - 1 - i, 1);
      const s = k * B + S + 3, st = k * B + 3; starts.push(s); safe.add(s); safe.add(st); stars.add(st);
      home.push([0, 1, 2, 3, 4].map(i => pt(k, u0 + S - 1 - i, 0)));
      end.push(pt(k, rc - .5, 0));
    }
    // yards: `yardPoly` the coloured wedge, `band` the name band, `homePoly` both together, `panel` the white inside, `yard` where the tokens gather
    const yard = [], yardPoly = [], band = [], homePoly = [], panel = [], label = [], yardR = [];
    for (let k = 0; k < arms; k++) {
      if (square) {
        const [x, y] = pt(k, 4.5, 4.5), dn = y > 0 ? 1 : -1, box = (cx, cy, w, h) => [[cx - w, cy - h], [cx + w, cy - h], [cx + w, cy + h], [cx - w, cy + h]];
        const bh = BAND / 2, by = y + dn * (3 - bh), py = y - dn * bh;
        homePoly.push(box(x, y, 3, 3)); yardPoly.push(box(x, py, 3, 3 - bh)); band.push(box(x, by, 3, bh));
        yard.push([r3(x), r3(py)]); yardR.push(1.95); panel.push(box(x, py, 1.95 - ROUND, 1.95 - ROUND)); label.push({ at: [x, by], rot: 0, w: 6 });
        continue;
      }
      const a = th(k) + phi / 2, c = Math.cos(a), s = Math.sin(a), at = (u, v) => [u * c - v * s, u * s + v * c];
      const apex = 1.5 / Math.sin(phi / 2), len = S + 1, h = len * Math.cos(phi / 2), w = len * Math.sin(phi / 2);   // the wedge: two arm sides and the rim
      const r = h * w / (w + len), tri = [at(apex, 0), at(apex + h, -w), at(apex + h, w)], rs = Math.min(1.12, r - .44);
      yard.push(at(apex + h - r, 0).map(r3)); yardR.push(rs); yardPoly.push(tri); panel.push(inset(tri, r - rs + ROUND));
      const o1 = at(apex + h + BAND, -w), o2 = at(apex + h + BAND, w);
      band.push([tri[1], o1, o2, tri[2]]); homePoly.push([tri[0], tri[1], o1, o2, tri[2]]);
      let rot = r3(a * 180 / Math.PI - 90); while (rot > 180) rot -= 360; while (rot < -180) rot += 360;
      if (Math.abs(rot) > 90.01) rot += rot > 0 ? -180 : 180;   // never upside down
      label.push({ at: at(apex + h + BAND / 2, 0), rot: r3(rot), w: 2 * w });
    }
    const rim = square ? [[-7.5, -7.5], [7.5, -7.5], [7.5, 7.5], [-7.5, 7.5]] : band.flatMap(b => [b[1], b[2]]);   // the outline of the whole board
    const R = r3(Math.max(...rim.flat().map(Math.abs)) + .15);
    return cache[key] = { arms, S, B, M, phi, u0, rc, R, ring, ringArm, starts, safe, stars, home, end, yard, yardR, yardPoly, band, homePoly, panel, label, rim, pt, th, deg, tk: 0.88 };
  }
  // where token ti waits in its yard: the corners and the middle of the white panel (`p` along the rim, `q` outwards)
  function spot(G, k, ti, T) {
    const y = G.yard[k], r = G.yardR[k] - .53;
    if (G.arms === 4) { const o = ({ 1: [[0, 0]], 2: [[-1, 0], [1, 0]], 3: [[-1, 1], [1, 1], [0, -1]] }[T] || [[-1, -1], [1, -1], [-1, 1], [1, 1]])[ti] || [0, 0]; return [r3(y[0] + o[0]), r3(y[1] + o[1])]; }
    const w = r / Math.tan((Math.PI - G.phi) / 4), tip = [0, -r / Math.sin(G.phi / 2)];
    const o = ({ 1: [[0, 0]], 2: [[-.62, 0], [.62, 0]], 3: [[-w, r], [w, r], tip] }[T] || [[-w, r], [w, r], tip, [0, 0]])[ti] || [0, 0];
    const a = G.th(k) + G.phi / 2, c = Math.cos(a), s = Math.sin(a);
    return [r3(y[0] + o[1] * c + o[0] * s), r3(y[1] + o[1] * s - o[0] * c)];
  }
  // finished tokens line up in their own wedge of the centre
  function endSpot(G, k, ti, T) {
    const o = ({ 1: [[.5, 0]], 2: [[.42, -.4], [.42, .4]] }[T] || [[.36, -.62], [.36, 0], [.36, .62], [.95, 0]])[ti] || [.5, 0];
    return G.pt(k, G.rc - o[0], o[1]);
  }
  // Boards with 6 to 8 arms used to have 4 + 3 + 4 squares an arm; now every arm has 5 + 3 + 5. `st.S` says which board a game's
  // positions belong to. A game from before (no `S`) moves onto the new loop: star to star, start to start, tip to tip, so nobody
  // changes places, laps are kept and the way into the home column still lies ahead of everyone it lay ahead of.
  const OLD_AT = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11];
  function upgrade(st) {
    if (st.S === S || !Array.isArray(st.players)) return st;
    if (st.arms >= 6) for (const p of st.players) for (const tk of p.tokens) if (tk.t > 0) {
      const loop = st.arms * 11, o = 7 + tk.t % loop;
      tk.t = Math.floor(tk.t / loop) * st.arms * B + Math.floor(o / 11) * B + OLD_AT[o % 11] - (S + 3);
    }
    st.S = S;
    return st;
  }
  // n players → how many arms, and which arms they sit on (two players face each other; up to four use the classic four arms)
  const layout = n => n <= 4 ? { arms: 4, seats: n === 2 ? [0, 2] : n === 3 ? [0, 1, 2] : [0, 1, 2, 3] } : { arms: n, seats: Array.from({ length: n }, (_, i) => i) };
  // Teams (st.teams): the seats facing each other are a side. With two players one person has both seats (same id, name and kind), otherwise two people do.
  const canTeam = n => n >= 2 && n <= MAX && n % 2 === 0;
  const mate = (st, pi) => (pi + st.arms / 2) % st.arms;
  const sameSide = (st, a, b) => a === b || (!!st.teams && a >= 0 && b >= 0 && mate(st, a) === b);   // -1 = nobody (someone watching)
  const duo = st => !!st.teams && st.players[0].id === st.players[st.arms / 2].id;
  const allHome = p => p.tokens.every(tk => tk.h === 5);
  const mover = (st, pi) => (st.teams && allHome(st.players[pi]) ? mate(st, pi) : pi);   // whose tokens move on this seat's turn: the partner's, once its own are all home
  const kills = (st, pi) => st.players[pi].kills + (st.teams ? st.players[mate(st, pi)].kills : 0);
  const label = (st, pi) => (duo(st) ? `${st.players[pi].name} (${COLORS[pi].name})` : st.players[pi].name);   // one player, two colours: say which one
  const sideHome = (st, pi) => [pi, ...(st.teams ? [mate(st, pi)] : [])].reduce((n, i) => n + st.players[i].tokens.filter(t => t.h === 5).length, 0);
  // the sides of a team game, best first: [[seat, partner seat], …]
  const sides = st => Array.from({ length: st.arms / 2 }, (_, i) => [i, i + st.arms / 2]).sort((a, b) => st.players[a[0]].rank - st.players[b[0]].rank);
  const cell = (G, pi, t) => (G.starts[pi] + t) % G.M;
  const ord = n => ['', '1st', '2nd', '3rd'][n] || n + 'th';
  const medal = n => ['', '🥇 1st', '🥈 2nd', '🥉 3rd'][n] || ord(n);
  return { COLORS, MAX, board, layout, spot, endSpot, inset, upgrade, cell, ord, medal, canTeam, mate, sameSide, duo, allHome, mover, kills, label, sideHome, sides };
})();

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update(), decide(pi, 'roll' | 'pick', moves) → Promise<'roll' | tokenIndex>, fx(name, pi, extra) }
class MegaLudoGame {
  // seats: one entry per arm — { kind: 'human' | 'cpu' | 'none', name, id? }
  // teams: seats facing each other play together (an even number of seats, none empty)
  constructor({ seats, killRule, tokens, teams }, io) {
    this.io = io; this.gen = 0;
    const T = [1, 2, 3, 4].includes(tokens) ? tokens : 4;
    this.st = {
      arms: seats.length, S: MEGA.board(seats.length).S, tokens: T,
      players: seats.map((s, i) => ({ id: s.id || 'p' + i, color: i, kind: s.kind, name: s.name, tokens: Array.from({ length: T }, () => ({ t: -1, h: -1 })), kills: 0, rank: 0 })),
      turn: 0, dice: 6, sixes: 0, killRule: !!killRule, ranks: 0, over: false, msg: '', log: [], phase: 'roll', movable: [], rolling: false, seq: 0,
    };
    if (teams && MEGA.canTeam(seats.length)) this.st.teams = true;
    this.G = MEGA.board(this.st.arms);
    this.st.turn = Math.max(0, this.st.players.findIndex(p => p.kind !== 'none'));
  }
  static restore(st, io) { const g = Object.create(MegaLudoGame.prototype); g.io = io; g.gen = 0; g.st = MEGA.upgrade(st); g.G = MEGA.board(st.arms); st.rolling = false; st.movable = [];
    g.resume = st.phase === 'pick' && !st.over;   // reloaded while choosing a token: keep the dice already thrown
    return g; }
  sleep(ms) { const g = this.gen; return new Promise((res, rej) => setTimeout(() => (g === this.gen ? res() : rej(MegaLudoGame.ABORT)), ms)); }
  up() { this.st.seq++; this.io.update(); }
  stop() { this.gen++; }
  log(t) { GameLog.add(this.st, t); }
  cell(pi, t) { return MEGA.cell(this.G, pi, t); }

  /* rules */
  canEnterHome(pi) { return !this.st.killRule || MEGA.kills(this.st, pi) > 0; }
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
      else if (t % M === M - 2 && this.canEnterHome(pi)) h = 0;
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
    return this.st.players.some((q, qi) => !MEGA.sameSide(this.st, qi, pi) && q.kind !== 'none' && q.tokens.some(tk => {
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
        const foes = here.filter(o => !MEGA.sameSide(st, o.pi, pi));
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
      if (this.teamWon(pi)) return;   // reloaded in the moment between the last hop and the result
      const mi = MEGA.mover(st, pi), m = st.players[mi];   // the colour that moves; always pi itself without teams
      const nm = mi !== pi && !MEGA.duo(st) ? `${p.name} (for ${m.name})` : MEGA.label(st, mi);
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
      const done = MEGA.allHome(m);
      if (this.teamWon(pi)) return;
      if (done && !st.teams && !p.rank) {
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
      if (res.captured) this.log(`${nm} captured ${res.captured}`);
      else if (res.home) this.log(`${nm} got a token home`);
      else if (mv.path[0].t === 0 && m.tokens[mv.ti].t === 0 && mv.path.length === 1) this.log(`${nm} brought a token out`);
      if (done && st.teams) { st.msg = `${MEGA.COLORS[mi].name} is all home! ${MEGA.duo(st) ? 'It now' : p.name + ' now'} plays for ${MEGA.COLORS[MEGA.mate(st, mi)].name}`; this.log(st.msg); }
      else if (res.captured) st.msg = `${nm} captured ${res.captured}! Roll again`;
      else if (res.home && !done) st.msg = `${nm} got a token home! Roll again`;
      else if (d === 6 && extra) st.msg = `${nm} rolled a six! Roll again`;
      if (!extra) this.next();
      this.up();
      if (extra) await this.sleep(500);
    }
  }
  // Teams: the first side with all its tokens home wins and the game ends there. The others are placed by how many tokens they have home.
  teamWon(pi) {
    const st = this.st;
    if (!st.teams || !MEGA.allHome(st.players[pi]) || !MEGA.allHome(st.players[MEGA.mate(st, pi)])) return false;
    const home = st.players.map((_, i) => MEGA.sideHome(st, i)), half = home.slice(0, st.arms / 2);
    st.players.forEach((q, i) => { q.rank = 1 + half.filter(h => h > home[i]).length; });
    st.ranks = half.length;
    const names = [...new Set([pi, MEGA.mate(st, pi)].map(i => st.players[i].name))].join(' & ');
    st.msg = `${names}: all ${home[pi]} tokens home — 1st!`; this.log(st.msg); this.log('Game over');
    this.io.fx('finish', pi, 1);
    st.over = true; st.phase = 'over'; st.movable = []; this.up();
    return true;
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
        st.players.forEach((q, qi) => { if (!MEGA.sameSide(st, qi, pi) && q.kind !== 'none') q.tokens.forEach(o => { if (o.t >= 0 && o.h < 0 && this.cell(qi, o.t) === cell) { o.t = -1; o.h = -1; victims.push(MEGA.label(st, qi)); } }); });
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
    const both = MEGA.duo(this.st);
    this.st.players.forEach((q, qi) => { if (qi === pi || (both && MEGA.sameSide(this.st, qi, pi))) { q.kind = 'cpu'; q.name += ' 🤖'; } });
    this.up();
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
  const pts = poly => poly.map(p => f(p[0]) + ',' + f(p[1])).join(' ');
  const STAR = Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? .15 : .36; return [r * Math.cos(a), r * Math.sin(a)]; });
  function svg(G, T) {
    const { arms, S, B, R, ring, ringArm, starts, stars, home, yardPoly, band, homePoly, panel, rim, pt, deg, rc } = G;
    const SQ = 'x="-.5" y="-.5" width="1" height="1"', c = k => 'c-' + col((k + arms) % arms).id;
    const at = (p, rot, inner) => `<g transform="translate(${f(p[0])} ${f(p[1])}) rotate(${rot})">${inner}</g>`;
    let s = `<svg class="mludo-svg" viewBox="${-R} ${-R} ${2 * R} ${2 * R}" aria-hidden="true" focusable="false"><polygon class="mp-plate" points="${pts(rim)}"/>`;
    for (let k = 0; k < arms; k++) {
      s += `<polygon class="mp-yard ${c(k)}" points="${pts(yardPoly[k])}"/><polygon class="mp-band ${c(k)}" points="${pts(band[k])}"/><polygon class="mp-yard-in" points="${pts(panel[k])}"/>`;
      for (let ti = 0; ti < T; ti++) { const p = MEGA.spot(G, k, ti, T); s += `<circle class="mp-spot ${c(k)}" cx="${f(p[0])}" cy="${f(p[1])}" r=".43"/>`; }
    }
    // the loop: start squares in their colour, a star in the colour of the yard beside it, an arrow where the home column begins
    ring.forEach((p, i) => {
      const k = ringArm[i], owner = starts.indexOf(i);
      s += at(p, deg(k), `<rect class="mp-sq${owner >= 0 ? ' col ' + c(owner) : ''}" ${SQ}/>${
        i === k * B + S + 1 ? `<path class="mp-arrow ${c(k)}" d="M-.26 0L.18-.27L.08 0L.18.27Z"/>` : stars.has(i) ? `<polygon class="mp-star ${c(k - 1)}" points="${pts(STAR)}" transform="rotate(${f(-deg(k))})"/>` : ''}`);
    });
    for (let k = 0; k < arms; k++) {
      home[k].forEach(p => { s += at(p, deg(k), `<rect class="mp-sq col ${c(k)}" ${SQ}/>`); });
      s += `<polygon class="mp-wedge ${c(k)}" points="0,0 ${pts([pt(k, rc, -1.5), pt(k, rc, 1.5)])}"/>`;
    }
    for (let k = 0; k < arms; k++) s += `<polygon class="mp-turn" data-k="${k}" points="${pts(MEGA.inset(homePoly[k], .14))}"/>`;
    return s + '</svg>';
  }
  // the names on the bands are HTML, so a long one ends in "…" whatever the font
  const names = G => G.label.map((l, k) => `<span class="mp-name" data-k="${k}" style="left:${f((l.at[0] + G.R) / (2 * G.R) * 100)}%;top:${f((l.at[1] + G.R) / (2 * G.R) * 100)}%;width:${f((l.w - .4) / (2 * G.R) * 100)}%;--rot:${l.rot}deg"></span>`).join('');
  // Everyone sees their own house at the bottom, nearest to them. With two colours it is the first of them all game long, so the board never turns between two moves.
  const frontSeat = (st, me) => (me < 0 ? 0 : MEGA.duo(st) ? me % (st.arms / 2) : me);
  function mount(container, st, footer = '', front = 0) {
    const G = MEGA.board(st.arms, front), T = st.tokens || 4;
    container.dataset.arms = st.arms; container.dataset.front = front; container.dataset.tokens = T; container._footer = footer;
    container.innerHTML = `<div class="ludo mludo">
      <div class="ludo-players" id="lp-top"></div>
      <div class="fit"><div class="ludo-board mludo-board" style="--tk:${f(G.tk / (2 * G.R) * 100)};--sq:${f(100 / (2 * G.R))}"><div class="mludo-grid">${svg(G, T)}<div aria-hidden="true">${names(G)}</div></div><div class="ludo-tokens">${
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
    MEGA.upgrade(st);   // a room whose host still runs the version with the old board
    if (container.querySelector('.mludo-board') && container.dataset.arms === String(st.arms) && container.dataset.tokens === String(st.tokens || 4)) return false;
    mount(container, st, footer); return true;
  }
  function place(G, st, pi, ti) {
    const tk = st.players[pi].tokens[ti];
    if (tk.t < 0) return MEGA.spot(G, pi, ti, st.tokens || 4);
    if (tk.h === 5) return MEGA.endSpot(G, pi, ti, st.tokens || 4);
    if (tk.h >= 0) return G.home[pi][tk.h];
    return G.ring[MEGA.cell(G, pi, tk.t)];
  }
  function setDie(node, n) { if (node.dataset.n !== String(n)) { node.dataset.n = n; node.innerHTML = '<i></i>'.repeat(n); } }
  // opts: { me: seat this phone controls (-1 = watching; the opposite seat is yours too when two play Teams), face: dice face while rolling, timer: html, results: html }
  function update(container, st, opts) {
    if (!container.querySelector('.mludo-board')) return;
    const dk = container.querySelector('.ludo-dock'), front = frontSeat(st, opts.me);
    if (container.dataset.front !== String(front) || (!st.over && dk && dk.dataset.over === '1')) mount(container, st, container._footer || '', front);   // another seat, or a new game on the same board (rematch): build it again
    const G = MEGA.board(st.arms, front), pct = v => (v + G.R) / (2 * G.R) * 100, unit = 0.22 / (2 * G.R) * 100;
    const groups = new Map();
    st.players.forEach((p, pi) => p.tokens.forEach((tk, ti) => {
      const [x, y] = place(G, st, pi, ti), k = x.toFixed(2) + ',' + y.toFixed(2);
      (groups.get(k) || groups.set(k, []).get(k)).push({ pi, ti, x, y });
    }));
    const duo = MEGA.duo(st), mine = pi => pi === opts.me || (duo && MEGA.sameSide(st, opts.me, pi)), partner = pi => !mine(pi) && MEGA.sameSide(st, opts.me, pi);
    const mv = MEGA.mover(st, st.turn), helping = mv !== st.turn;   // mv: the colour that moves this turn, the partner's when helping
    const myTurn = mine(st.turn) && !st.over;
    const movable = new Set(myTurn && st.phase === 'pick' ? st.movable : []);
    groups.forEach(list => list.forEach((o, i) => {
      const node = container.querySelector(`.token[data-p="${o.pi}"][data-t="${o.ti}"]`); if (!node) return;
      const tk = st.players[o.pi].tokens[o.ti], n = list.length, inYard = tk.t < 0;
      let off = [0, 0];
      if (n > 1 && !inYard) {   // tokens sharing a square: one in each corner of it, turned with the arm
        const [a, b] = [[-1, -1], [1, 1], [1, -1], [-1, 1]][i % 4], r = G.th(tk.h >= 0 ? o.pi : G.ringArm[MEGA.cell(G, o.pi, tk.t)]);
        off = [a * Math.cos(r) - b * Math.sin(r), a * Math.sin(r) + b * Math.cos(r)];
      }
      node.style.left = (pct(o.x) + off[0] * unit) + '%';
      node.style.top = (pct(o.y) + off[1] * unit) + '%';
      node.classList.toggle('small', n > 1 && !inYard);
      const canMove = o.pi === mv && movable.has(o.ti);
      node.classList.toggle('movable', canMove);
      node.classList.toggle('done', tk.h === 5);
      node.classList.toggle('on-safe', tk.t >= 0 && tk.h < 0 && G.safe.has(MEGA.cell(G, o.pi, tk.t)));
      node.hidden = st.players[o.pi].kind === 'none';
      node.disabled = !canMove;
      const where = tk.h === 5 ? 'finished' : tk.h >= 0 ? 'in the home column' : tk.t < 0 ? 'in the yard' : G.safe.has(MEGA.cell(G, o.pi, tk.t)) ? 'on a safe square' : 'on the track';
      node.setAttribute('aria-label', `${col(o.pi).name} token ${o.ti + 1}${!st.teams ? '' : mine(o.pi) ? ' (yours)' : partner(o.pi) ? ' (your partner’s)' : ''}, ${where}${canMove ? ', can move — press to move this token' : ', not movable now'}`);
    }));
    const T = st.tokens || 4;
    const put = (sel, html) => { const n = container.querySelector(sel); if (n._html !== html) { n.innerHTML = html; n._html = html; } };   // the dice redraws 14 times a second: leave what didn't change alone
    const badge = pi => {
      const p = st.players[pi];
      if (p.kind === 'none') return '';
      const home = p.tokens.filter(t => t.h === 5).length;
      return `<div class="lp c-${col(pi).id}${(duo ? mv : st.turn) === pi && !st.over ? ' active' : ''}${mine(pi) ? ' me' : ''}">
        <span class="sw"></span><b>${duo ? `<span class="sr-only">${col(pi).name}: </span>` : ''}${partner(pi) ? '<span aria-hidden="true">🤝 </span><span class="sr-only">Your partner: </span>' : ''}${esc(p.name)}${mine(pi) && p.name !== 'You' ? ' (you)' : ''}</b>
        <small>${p.rank ? MEGA.medal(p.rank) : `<span aria-hidden="true">${home}/${T}</span><span class="sr-only">${home} of ${T} home</span>${st.killRule && !MEGA.kills(st, pi) ? ' 🔒' : ''}`}</small></div>`;
    };
    const seats = st.players.map((_, i) => (i + front) % st.arms).filter(i => st.players[i].kind !== 'none');   // from your own seat round the table
    const half = Math.ceil(seats.length / 2);
    put('#lp-top', seats.slice(half).map(badge).join(''));
    put('#lp-bottom', seats.slice(0, half).map(badge).join(''));
    container.querySelector('.ludo').dataset.players = seats.length;
    st.players.forEach((p, k) => {
      const [, nm, bot] = /^(.*?)( 🤖)?$/su.exec(p.kind === 'none' ? '' : p.name);   // the computer mark stays when the name is cut short
      put(`.mp-name[data-k="${k}"]`, `<b>${esc(nm)}</b>${bot ? '<i>🤖</i>' : ''}`);
      container.querySelector(`.mp-turn[data-k="${k}"]`).classList.toggle('on', mv === k && !st.over);
    });
    const dock = container.querySelector('.ludo-dock');
    if (st.over) { if (dock.dataset.over !== '1') { dock.dataset.over = '1'; dock.innerHTML = opts.results || ''; } return; }
    if (dock.dataset.over === '1') return;
    const cur = st.players[st.turn];
    const colour = col(mv).name, homeFirst = helping ? `${duo ? col(st.turn).name + ' is' : 'You’re'} all home — ` : '';
    const rollMsg = helping ? `${homeFirst}roll for ${colour}` : duo ? `Your turn — roll for ${colour}` : 'Your turn — tap the dice';
    const pickMsg = helping ? `${homeFirst}tap a glowing ${colour} token` : duo ? `Tap a glowing ${colour} token to move` : 'Tap a glowing token to move';
    put('.ludo-msg', `${esc(myTurn && st.phase === 'roll' ? rollMsg : myTurn && st.phase === 'pick' ? pickMsg : st.msg)}${opts.timer || ''}`);
    put('.turn-chip', `<span class="sw c-${col(mv).id}"></span>${duo || helping ? `${colour} · ` : ''}${esc(cur.name)}`);
    const die = container.querySelector('.ludo-die');
    die.className = `ludo-die c-${col(mv).id}${st.rolling ? ' rolling' : ''}${myTurn && st.phase === 'roll' && !st.rolling ? ' ready' : ''}`;
    setDie(die, st.rolling ? (opts.face || 1) : st.dice || 6);
    const canRoll = myTurn && st.phase === 'roll' && !st.rolling;
    const lr = st.lastRoll, forCol = x => duo || (st.teams && helping) ? ` for ${col(x).name}` : '', who = x => mine(x) ? 'You' : st.players[x].name;
    die.disabled = !canRoll;
    die.setAttribute('aria-label', st.rolling ? `${who(st.turn)} ${mine(st.turn) ? 'are' : 'is'} rolling the dice${forCol(mv)}`
      : canRoll ? `Roll the dice${forCol(mv)}`
      : lr ? `Dice shows ${lr.n}, rolled by ${who(lr.pi)}${st.phase === 'roll' ? `. Waiting for ${who(st.turn)} to roll${forCol(mv)}` : ''}`
      : `Dice not available — ${who(st.turn)}${mine(st.turn) ? '' : '’s'} turn`);
    const live = container.querySelector('#ludo-live');
    if (live) {
      const seen = live._roll;
      if (seen === undefined) live._roll = lr ? lr.no : 0;
      else if (!st.rolling && lr && lr.no !== seen) {
        live._roll = lr.no;
        const six = lr.n === 6, n = lr.n + (duo || (lr.mi ?? lr.pi) !== lr.pi ? ` for ${col(lr.mi).name}` : ''), nm = who(lr.pi), me = mine(lr.pi);
        live.textContent = lr.lost ? `${nm} rolled a ${n} — three sixes in a row, ${me ? 'your' : 'their'} turn is lost.`
          : !lr.moves ? `${nm} rolled a ${n}. No legal move${six ? ', but a six rolls again' : ''}.`
          : me && lr.pick ? `You rolled a ${n}. Move required: choose a highlighted token.`
          : me ? `You rolled a ${n}. Your token moves automatically.`
          : `${nm} rolled a ${n}.`;
      } else if (canRoll && live._turn !== `${st.turn}:${lr ? lr.no : 0}`) {
        live._turn = `${st.turn}:${lr ? lr.no : 0}`;
        live.textContent = `Your turn: ${homeFirst ? homeFirst.replace(' — ', ', ') : ''}roll the dice${forCol(mv)}.`;
      }
    }
  }
  function resultsHTML(st, buttons = '') {
    if (st.teams) {   // one row per side, with both colours
      const rows = MEGA.sides(st).map(s => ({ s, p: st.players[s[0]], names: [...new Set(s.map(i => st.players[i].name))] })), w = rows[0].names;
      return `<div class="ludo-results"><h3>🏆 ${w[0] === 'You' && w.length < 2 ? 'You win!' : esc(w.join(' & ')) + (w.length > 1 ? ' win!' : ' wins!')}</h3>${rows.map(r => `<div class="lp c-${col(r.s[0]).id}"><span class="lp-sws">${r.s.map(i => `<span class="c-${col(i).id}"><span class="sw"></span></span>`).join('')}</span><span class="sr-only">${r.s.map(i => col(i).name).join(' and ')}: </span><b>${esc(r.names.join(' & '))}</b><small>${MEGA.medal(r.p.rank)}</small></div>`).join('')}${buttons}</div>`;
    }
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
  setup = { players: Math.min(MEGA.MAX, Math.max(2, +setup.players || 6)), tokens: [2, 3, 4].includes(+setup.tokens) ? +setup.tokens : 4, killRule: !!setup.killRule, teams: setup.teams === true };
  const teamsOn = () => setup.teams && MEGA.canTeam(setup.players);   // an odd number of players leaves the choice alone, for when it is even again

  function load(k) { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } }
  function save() { try { if (game) localStorage.setItem(KEY + '.game', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }

  const io = {
    update() { save(); render(); },
    decide(pi, phase) { return new Promise(r => { waiter = { r, phase }; render(); }); },
    fx(name, pi, rank) {
      const mine = game && (game.st.players[pi]?.kind === 'human' || (name === 'finish' && MEGA.sameSide(game.st, 0, pi)));
      if (name === 'dice') Sfx.dice(); else if (name === 'hop') Sfx.hop(); else if (name === 'capture') Sfx.capture(); else if (name === 'home') Sfx.win();
      else if (name === 'lose' && mine) Sfx.lose();
      else if (name === 'finish' && mine) UI.burst(rank === 1 ? (game.st.teams && !MEGA.duo(game.st) ? 'Your team wins!' : 'You win!') : ['', '', '2nd place!', '3rd place!'][rank] || 'Finished!', rank === 1 ? 'big' : 'win');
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
    const L = MEGA.layout(setup.players), even = MEGA.canTeam(setup.players), T = teamsOn(), n = setup.players;
    const teamHint = n === 2 ? 'You play Red and Yellow against one computer with Green and Blue. ' : `You and ${CPU[n / 2 - 1].replace(' 🤖', '')}, who sits opposite, are partners, in ${n / 2} teams of two. `;
    el.innerHTML = `<div class="ludo-setup mludo-setup">
      <div class="ludo-hero">${MEGA.COLORS.slice(0, L.arms).map(c => `<span class="token t-${c.id} static"></span>`).join('')}</div>
      <h2 class="wordmark small">Mega Ludo</h2>
      <p class="tagline">Ludo for up to 8 players</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone — create a room and pick Mega Ludo</small></div><span class="go">›</span></a>
      <div class="or"><span>or play against the computer</span></div>
      <div class="opts">
        <label>Players <span class="stepper"><button data-s="-1" aria-label="Fewer players" ${setup.players <= 2 ? 'disabled' : ''}>−</button><b>${setup.players}</b><button data-s="1" aria-label="More players" ${setup.players >= MEGA.MAX ? 'disabled' : ''}>+</button></span></label>
        ${even ? `<label>Format <span class="seg mini" role="group" aria-label="Format"><button type="button" data-teams="0" class="${T ? '' : 'on'}" aria-pressed="${!T}">${n === 2 ? '1 colour' : 'Solo'}</button><button type="button" data-teams="1" class="${T ? 'on' : ''}" aria-pressed="${T}">${n === 2 ? '2 colours' : 'Teams'}</button></span></label>` : ''}
        <label>Tokens each <span class="seg mini">${[2, 3, 4].map(n => `<button data-tok="${n}" class="${setup.tokens === n ? 'on' : ''}">${n}</button>`).join('')}</span></label>
        <label class="check"><input type="checkbox" id="kill-rule" ${setup.killRule ? 'checked' : ''}> Must capture a token before entering home</label>
      </div>
      <p class="hint small">${T ? `${teamHint}Partners never capture each other; the first side with all ${2 * setup.tokens} tokens home wins. ` : ''}You and ${setup.players - 1} computer player${setup.players > 2 ? 's' : ''} on ${L.arms === 8 ? 'an' : 'a'} ${L.arms}-armed board. A 6 brings a token out; 6, a capture or reaching home rolls again; three 6s lose the turn; ★ and start squares are safe.${setup.players > 4 ? ' Big tables are long — fewer tokens each makes a quicker game.' : ''}${even ? '' : ' Teams needs an even number of players.'}</p>
      ${resumable() ? '<button class="b b-ghost wide" data-l="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-l="start">Start game</button>
    </div>`;
  }
  const resumable = () => { const s = load('game'); return s && s.players && s.arms && !s.over; };
  function start(st) {
    if (el) el.scrollTop = 0;
    game?.stop(); waiter = null;
    if (st) { game = MegaLudoGame.restore(st, io); setup.teams = st.teams === true; }   // "Play again" after a resumed game is the same kind of game
    else {
      const L = MEGA.layout(setup.players), n = L.arms, teams = teamsOn();
      const seats = Array.from({ length: n }, (_, i) => {
        if (teams && setup.players === 2) return i % 2 ? { id: 'p1', kind: 'cpu', name: CPU[0] } : { id: 'p0', kind: 'human', name: 'You' };
        const at = L.seats.indexOf(i);
        return at < 0 ? { kind: 'none', name: 'Empty' } : at === 0 ? { kind: 'human', name: 'You' } : { kind: 'cpu', name: CPU[at - 1] };
      });
      game = new MegaLudoGame({ seats, killRule: setup.killRule, tokens: setup.tokens, teams }, io);
    }
    el.innerHTML = '';
    save(); render(); game.run();
  }
  function leave() { if (!game) return; game.stop(); save(); game = null; waiter = null; clearInterval(rollTimer); renderSetup(); }
  function onClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.s) { setup.players = Math.min(MEGA.MAX, Math.max(2, setup.players + +b.dataset.s)); save(); return renderSetup(); }
    if (b.dataset.tok) { setup.tokens = +b.dataset.tok; save(); return renderSetup(); }
    if (b.dataset.teams) { setup.teams = b.dataset.teams === '1'; save(); renderSetup(); el.querySelector('[data-teams].on')?.focus(); return; }
    const l = b.dataset.l;
    if (l === 'start' || l === 'again') { setup.killRule = el.querySelector('#kill-rule')?.checked ?? setup.killRule; return start(); }
    if (l === 'resume' && resumable()) return start(load('game'));
    if (l === 'menu') return leave();
    if (!game || !waiter) return;
    if (b.classList.contains('ludo-die') && waiter.phase === 'roll') { const w = waiter; waiter = null; w.r('roll'); return; }
    if (b.classList.contains('token') && waiter.phase === 'pick') {
      const pi = +b.dataset.p, ti = +b.dataset.t;
      if (pi === MEGA.mover(game.st, game.st.turn) && game.st.movable.includes(ti)) { const w = waiter; waiter = null; w.r(ti); }
    }
  }
  function onChange(e) { if (e.target.id === 'kill-rule') { setup.killRule = e.target.checked; save(); } }
  function mount(container) { el = container; el.onclick = onClick; el.onchange = onChange; game = null; renderSetup(); }
  function unmount() { game?.stop(); if (game && !game.st.over) save(); game = null; clearInterval(rollTimer); if (el) el.onclick = el.onchange = null; el = null; }
  return { mount, unmount, leave, get game() { return game; } };
})();
