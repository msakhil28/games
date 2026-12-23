// Settlers — a Catan-style island trading game (base-game rules).
//   CAT        : board geometry + shared rule helpers
//   CatanGame  : rules engine (no DOM) — runs on this phone or on the room host
//   CatanView  : draws the island and the player's dock
//   Catan      : single-phone screen (you vs computer players)
const CAT = (() => {
  const RES = ['wood', 'brick', 'sheep', 'wheat', 'ore'];
  const ICON = { wood: '🌲', brick: '🧱', sheep: '🐑', wheat: '🌾', ore: '⛰️', desert: '🏜️' };
  const NAME = { wood: 'Lumber', brick: 'Brick', sheep: 'Wool', wheat: 'Grain', ore: 'Ore' };
  const COST = { road: { wood: 1, brick: 1 }, settlement: { wood: 1, brick: 1, sheep: 1, wheat: 1 }, city: { wheat: 2, ore: 3 }, dev: { sheep: 1, wheat: 1, ore: 1 } };
  const LIMIT = { road: 15, settlement: 5, city: 4 };
  const PIPS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
  const DEV = { knight: 'Knight', vp: 'Victory Point', roads: 'Road Building', plenty: 'Year of Plenty', mono: 'Monopoly' };
  const COLORS = ['#e53935', '#1e88e5', '#f4f4f4', '#fb8c00', '#43a047', '#8e24aa'];
  // ---- geometry: pointy-top hexes. Two islands: the classic 19-hex board (2-4 players) and the 30-hex board of the
  // 5-6 player extension (rows of 3-4-5-6-5-4-3). Each has its own corners (V) and sides (E). ----
  const S = 10, R3 = Math.sqrt(3);
  const key = (x, y) => Math.round(x * 10) + ',' + Math.round(y * 10);
  function buildGeo(cells, extra) {
    const HEX = cells.map(([q, r, x, y]) => ({ q, r, x, y }));
    const V = [], E = [], vKey = new Map(), eKey = new Map();
    HEX.forEach((h, hi) => {
      h.v = []; h.e = [];
      for (let i = 0; i < 6; i++) {
        const a = (60 * i - 30) * Math.PI / 180, x = h.x + S * Math.cos(a), y = h.y + S * Math.sin(a), k = key(x, y);
        if (!vKey.has(k)) { vKey.set(k, V.length); V.push({ x, y, hexes: [], adj: [], edges: [] }); }
        const vi = vKey.get(k); V[vi].hexes.push(hi); h.v.push(vi);
      }
      for (let i = 0; i < 6; i++) {
        const a = h.v[i], b = h.v[(i + 1) % 6], k = Math.min(a, b) + '-' + Math.max(a, b);
        if (!eKey.has(k)) { eKey.set(k, E.length); E.push({ a, b, hexes: [] }); V[a].adj.push(b); V[b].adj.push(a); V[a].edges.push(E.length - 1); V[b].edges.push(E.length - 1); }
        const ei = eKey.get(k); E[ei].hexes.push(hi); h.e.push(ei);
      }
    });
    // hexes that share a side (for keeping 6s and 8s apart)
    const NEAR = HEX.map((h, i) => HEX.map((g, j) => j).filter(j => j !== i && Math.hypot(HEX[j].x - h.x, HEX[j].y - h.y) < S * 2));
    // coast sides in order round the island, where the harbours go
    const COAST = E.map((e, i) => i).filter(i => E[i].hexes.length === 1)
      .sort((i, j) => { const a = E[i], b = E[j]; const ang = e => Math.atan2((V[e.a].y + V[e.b].y) / 2, (V[e.a].x + V[e.b].x) / 2); return ang(a) - ang(b); });
    return { HEX, V, E, NEAR, COAST, ...extra, PORT_EDGES: extra.ports(COAST) };
  }
  const SMALL = (() => {
    const cells = [];
    for (let q = -2; q <= 2; q++) for (let r = -2; r <= 2; r++) if (Math.abs(q + r) <= 2) cells.push([q, r, S * R3 * (q + r / 2), S * 1.5 * r]);
    return buildGeo(cells, {
      big: false, vb: [-56, -40.5, 112, 85], frame: [[-30, -48], [30, -48], [54, 0], [30, 48], [-30, 48], [-54, 0]], sc: 1,
      // nine harbours spread evenly around the coast
      ports: coast => [0, 3, 7, 10, 13, 17, 20, 23, 27].map(i => coast[i % coast.length]),
    });
  })();
  const BIG = (() => {
    const rows = [3, 4, 5, 6, 5, 4, 3], cells = [];
    rows.forEach((w, ri) => { for (let i = 0; i < w; i++) cells.push([i, ri - 3, S * R3 * (i - (w - 1) / 2), S * 1.5 * (ri - 3)]); });
    return buildGeo(cells, {
      big: true, vb: [-72, -52, 144, 108], frame: [[-37, -63], [37, -63], [70, 0], [37, 63], [-37, 63], [-70, 0]], sc: 1.3,
      // eleven harbours spread evenly around the longer coast
      ports: coast => Array.from({ length: 11 }, (_, i) => coast[Math.floor((i + 0.5) * coast.length / 11) % coast.length]),
    });
  })();
  const geo = st => (st && st.tiles && st.tiles.length > 19 ? BIG : SMALL);
  const { HEX, V, E } = SMALL;   // the classic board (kept for older callers)

  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const rep = (n, x) => Array(n).fill(x);
  // big = the 5-6 player board: 6 forest, 6 pasture, 6 fields, 5 hills, 5 mountains, 2 deserts, 28 number tokens, 11 harbours
  function newBoard(big) {
    const G = big ? BIG : SMALL;
    const terr = shuffle(big ? [...rep(6, 'wood'), ...rep(6, 'sheep'), ...rep(6, 'wheat'), ...rep(5, 'brick'), ...rep(5, 'ore'), 'desert', 'desert']
      : ['wood', 'wood', 'wood', 'wood', 'sheep', 'sheep', 'sheep', 'sheep', 'wheat', 'wheat', 'wheat', 'wheat', 'brick', 'brick', 'brick', 'ore', 'ore', 'ore', 'desert']);
    const bag = big ? [2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12] : [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
    let nums;
    for (let tries = 0; tries < 5000; tries++) {
      const pool = shuffle([...bag]);
      nums = terr.map(t => (t === 'desert' ? 0 : pool.pop()));
      const red = i => nums[i] === 6 || nums[i] === 8;
      if (!nums.some((n, i) => red(i) && G.NEAR[i].some(red))) break;
    }
    const portTypes = shuffle(big ? [...rep(6, 'any'), 'wood', 'brick', 'sheep', 'wheat', 'ore'] : ['any', 'any', 'any', 'any', 'wood', 'brick', 'sheep', 'wheat', 'ore']);
    return { tiles: terr.map((t, i) => ({ t, n: nums[i] })), robber: terr.indexOf('desert'), ports: G.PORT_EDGES.map((e, i) => ({ e, type: portTypes[i] })) };
  }

  // ---- rules that only need the state ----
  const R = {
    hand: p => RES.reduce((t, r) => t + (p.res[r] || 0), 0),
    canPay: (p, cost) => Object.entries(cost).every(([r, n]) => (p.res[r] || 0) >= n),
    ownerAt: (st, v) => st.vert[v] ? st.vert[v].o : -1,
    distanceOk: (st, v) => !st.vert[v] && geo(st).V[v].adj.every(a => !st.vert[a]),
    touchesOwnRoad: (st, pi, v) => geo(st).V[v].edges.some(e => st.edge[e] === pi),
    settlementSpots(st, pi, setup) {
      const out = [], V = geo(st).V;
      for (let v = 0; v < V.length; v++) if (R.distanceOk(st, v) && (setup || R.touchesOwnRoad(st, pi, v))) out.push(v);
      return out;
    },
    roadSpots(st, pi, fromV) {
      const out = [], { V, E } = geo(st);
      E.forEach((e, ei) => {
        if (st.edge[ei] !== undefined) return;
        if (fromV !== undefined) { if (e.a === fromV || e.b === fromV) out.push(ei); return; }
        const ok = [e.a, e.b].some(v => {
          const o = R.ownerAt(st, v);
          if (o === pi) return true;
          if (o !== -1) return false;                       // an opponent's building blocks the road
          return V[v].edges.some(x => x !== ei && st.edge[x] === pi);
        });
        if (ok) out.push(ei);
      });
      return out;
    },
    citySpots: (st, pi) => Object.keys(st.vert).map(Number).filter(v => st.vert[v].o === pi && !st.vert[v].city),
    count(st, pi, kind) {
      if (kind === 'road') return Object.values(st.edge).filter(o => o === pi).length;
      return Object.values(st.vert).filter(b => b.o === pi && (kind === 'city' ? b.city : !b.city)).length;
    },
    ratios(st, pi) {
      const r = { wood: 4, brick: 4, sheep: 4, wheat: 4, ore: 4 }, E = geo(st).E;
      st.ports.forEach(pt => {
        const e = E[pt.e];
        if (R.ownerAt(st, e.a) === pi || R.ownerAt(st, e.b) === pi) {
          if (pt.type === 'any') RES.forEach(x => { r[x] = Math.min(r[x], 3); }); else r[pt.type] = 2;
        }
      });
      return r;
    },
    longestRoad(st, pi) {
      const mine = Object.keys(st.edge).map(Number).filter(e => st.edge[e] === pi), { V, E } = geo(st);
      if (!mine.length) return 0;
      let best = 0;
      const used = new Set();
      const dfs = (v, len) => {
        best = Math.max(best, len);
        const o = R.ownerAt(st, v);
        if (len > 0 && o !== -1 && o !== pi) return;      // an opponent's building breaks the road
        for (const e of V[v].edges) {
          if (st.edge[e] !== pi || used.has(e)) continue;
          used.add(e); dfs(E[e].a === v ? E[e].b : E[e].a, len + 1); used.delete(e);
        }
      };
      const ends = new Set(); mine.forEach(e => { ends.add(E[e].a); ends.add(E[e].b); });
      ends.forEach(v => dfs(v, 0));
      return best;
    },
    publicVP(st, pi) {
      let vp = 0;
      Object.values(st.vert).forEach(b => { if (b.o === pi) vp += b.city ? 2 : 1; });
      if (st.army === pi) vp += 2;
      if (st.road === pi) vp += 2;
      return vp;
    },
    vp: (st, pi) => R.publicVP(st, pi) + (st.players[pi].dev || []).filter(d => d.t === 'vp').length,
    victims(st, pi, hex) {
      const out = new Set();
      geo(st).HEX[hex].v.forEach(v => { const o = R.ownerAt(st, v); if (o >= 0 && o !== pi && R.hand(st.players[o]) > 0) out.add(o); });
      return [...out];
    },
    pipsAt: (st, v) => geo(st).V[v].hexes.reduce((t, h) => t + (PIPS[st.tiles[h].n] || 0), 0),
    // anything this player could build right now (the Special Building Phase skips people who can't build)
    canBuildAny(st, pi) {
      const p = st.players[pi];
      return (R.canPay(p, COST.road) && R.count(st, pi, 'road') < LIMIT.road && R.roadSpots(st, pi).length > 0)
        || (R.canPay(p, COST.settlement) && R.count(st, pi, 'settlement') < LIMIT.settlement && R.settlementSpots(st, pi).length > 0)
        || (R.canPay(p, COST.city) && R.count(st, pi, 'city') < LIMIT.city && R.citySpots(st, pi).length > 0)
        || (R.canPay(p, COST.dev) && (typeof st.deck === 'number' ? st.deck : st.deck.length) > 0);
    },
  };
  return { RES, ICON, NAME, COST, LIMIT, PIPS, DEV, COLORS, HEX, V, E, S, R, newBoard, shuffle, geo, SMALL, BIG };
})();

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update(), decide(pi, phase, data) → Promise<action>, fx(name, pi, extra) }
class CatanGame {
  constructor({ players }, io) {
    this.io = io; this.gen = 0;
    const big = players.length > 4;   // 5-6 players: the extension board, a bigger development deck and the Special Building Phase
    const b = CAT.newBoard(big);
    const deck = CAT.shuffle(big ? [...Array(20).fill('knight'), ...Array(5).fill('vp'), ...Array(3).fill('roads'), ...Array(3).fill('plenty'), ...Array(3).fill('mono')]
      : [...Array(14).fill('knight'), ...Array(5).fill('vp'), 'roads', 'roads', 'plenty', 'plenty', 'mono', 'mono']);
    this.st = {
      tiles: b.tiles, robber: b.robber, ports: b.ports, vert: {}, edge: {}, deck,
      players: players.map((p, i) => ({ id: p.id || 'p' + i, name: p.name, kind: p.kind, color: CAT.COLORS[i], res: { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 }, dev: [], knights: 0 })),
      turn: 0, phase: 'setup', dice: [3, 4], rolling: false, rolled: false, devPlayed: false, army: -1, road: -1,
      msg: 'Place your first settlement', log: [], offer: null, sp: big, sbp: null, over: false, winner: -1, seq: 0, setupLeft: null, last: null,
    };
  }
  static restore(st, io) { const g = Object.create(CatanGame.prototype); g.io = io; g.gen = 0; g.st = st; st.rolling = false; st.offer = null; return g; }
  sleep(ms) { const g = this.gen; return new Promise((res, rej) => setTimeout(() => (g === this.gen ? res() : rej(CatanGame.ABORT)), ms)); }
  up() { this.st.seq++; this.io.update(); }
  log(t) { this.st.msg = t; GameLog.add(this.st, t); }
  stop() { this.gen++; }
  P(pi) { return this.st.players[pi]; }
  name(pi) { return this.P(pi).name; }

  async ask(pi, phase, data) {
    const p = this.P(pi);
    if (p.kind === 'cpu') { await this.sleep(phase === 'respond' ? 300 : 550); return this.auto(pi, phase, data); }
    const g = this.gen;
    const a = await this.io.decide(pi, phase, data);
    if (g !== this.gen) throw CatanGame.ABORT;
    return a || this.auto(pi, phase, data);
  }
  pay(pi, cost) { const p = this.P(pi); for (const [r, n] of Object.entries(cost)) p.res[r] -= n; }
  gain(pi, r, n = 1) { this.P(pi).res[r] += n; }

  async run() { try { await this.loop(); } catch (e) { if (e !== CatanGame.ABORT) console.error(e); } }
  async loop() {
    const st = this.st, n = st.players.length, R = CAT.R;
    // ---- setup: snake order ----
    if (!st.setupLeft) st.setupLeft = [...Array(n).keys(), ...[...Array(n).keys()].reverse()];
    if (st.setupLeft.length) st.setupDone = true;
    while (st.setupLeft.length) {
      const pi = st.setupLeft[0], second = st.setupLeft.length <= n;
      st.turn = pi; st.phase = 'setup';
      st.msg = `${this.name(pi)}: place a ${second ? 'second ' : ''}settlement`; this.up();
      let v = st.setupPending;   // a settlement placed before a reload that is still waiting for its road: don't place (or pay for) another
      if (!(v >= 0) || !st.vert[v] || st.vert[v].o !== pi) {
        for (;;) { const a = await this.ask(pi, 'setup-s', { second }); v = a && a.v; if (R.settlementSpots(st, pi, true).includes(v)) break; }
        st.vert[v] = { o: pi, city: false }; st.last = { v }; st.setupPending = v;
        if (second) CAT.geo(st).V[v].hexes.forEach(h => { const t = st.tiles[h].t; if (t !== 'desert') this.gain(pi, t); });
        this.io.fx('build', pi);
      }
      st.msg = `${this.name(pi)}: place a road`; this.up();
      let e;
      for (;;) { const a = await this.ask(pi, 'setup-r', { v }); e = a && a.e; if (R.roadSpots(st, pi, v).includes(e)) break; }
      st.edge[e] = pi; st.last = { e };
      this.log(`${this.name(pi)} placed a settlement and road`); this.io.fx('build', pi);
      delete st.setupPending; st.setupLeft.shift(); this.up(); await this.sleep(200);
    }
    // ---- main game ----
    // `stage` says where in a turn we are, so a resumed (or refreshed) game continues the SAME turn instead of restarting it:
    //   pre (before the roll) → discard → robber → steal → free-road → main (build/trade) → end of turn
    const wasSetup = !!st.setupDone;
    if (wasSetup) st.turn = 0;
    let stage = this.resumeStage(wasSetup);
    st.v = 2; delete st.setupDone;
    while (!st.over) {
      const pi = st.turn, cpu = this.P(pi).kind === 'cpu';
      if (stage !== 'special') { this.checkWin(pi); if (st.over) break; }   // points gained off-turn count as soon as it is your turn
      if (stage === 'pre') {
        // before the roll: roll, or play a knight first
        for (;;) {
          st.phase = 'pre';
          const a = await this.ask(pi, 'pre');
          if (a && a.type === 'play' && a.card === 'knight' && this.canPlay(pi, 'knight')) { await this.playDev(pi, a); if (st.over) return; continue; }
          break;
        }
        await this.roll(pi);
        if (st.over) return;
        stage = 'main';
      } else if (stage === 'discard') {
        await this.discards(); await this.moveRobber(pi); stage = st.rolled ? 'main' : 'pre';
      } else if (stage === 'robber') {
        await this.moveRobber(pi); stage = st.rolled ? 'main' : 'pre';
      } else if (stage === 'steal') {
        await this.steal(pi, CAT.R.victims(st, pi, st.robber)); st.phase = 'main'; this.up(); stage = st.rolled ? 'main' : 'pre';
      } else if (stage === 'special') {
        const sb = st.sbp;
        while (sb && sb.left.length && !st.over) { await this.specialTurn(sb.left[0]); if (st.over) return; sb.left.shift(); }
        if (st.over) return;
        const owner = sb ? sb.owner : st.turn; st.sbp = null;
        this.nextTurn(owner); stage = 'pre';
      } else if (stage === 'free-road') {
        await this.freeRoads(pi); stage = 'main';
      } else {
        // free actions until the player ends the turn
        if (cpu) await this.cpuMain(pi);
        else {
          for (let guard = 0; guard < 200 && !st.over; guard++) {
            st.phase = 'main';
            const a = await this.ask(pi, 'main');
            if (!a || a.type === 'end') break;
            await this.action(pi, a);
          }
        }
        if (st.over) return;
        // 5-6 players: every other player, in turn order, may build before the next turn (Special Building Phase)
        if (st.sp) { st.sbp = { owner: pi, left: Array.from({ length: n - 1 }, (_, k) => (pi + 1 + k) % n) }; stage = 'special'; continue; }
        this.nextTurn(pi); stage = 'pre';
      }
    }
  }
  nextTurn(pi) {
    const st = this.st, next = (pi + 1) % st.players.length;
    st.turn = next; st.phase = 'pre'; st.rolled = false; st.devPlayed = false; st.offer = null;
    this.P(next).dev.forEach(d => { d.new = false; });
    this.up();
  }
  // Special Building Phase: build (roads, settlements, cities, development cards) or skip. No trading, no playing cards.
  // Players who cannot afford anything are passed over without a prompt.
  async specialTurn(q) {
    const st = this.st;
    if (!CAT.R.canBuildAny(st, q)) return;
    st.turn = q; st.phase = 'special'; st.rolled = true;
    st.msg = `Special building: ${this.name(q)} may build`; this.up();
    if (this.P(q).kind === 'cpu') { await this.sleep(450); await this.cpuMain(q, true); }
    else {
      for (let guard = 0; guard < 40 && !st.over && CAT.R.canBuildAny(st, q); guard++) {
        st.phase = 'special'; st.msg = `Special building: ${this.name(q)} may build`;
        const a = await this.ask(q, 'special');
        if (!a || a.type === 'end') break;
        await this.action(q, a);
      }
    }
    if (!st.over) { st.phase = 'special'; this.up(); }
  }
  // Which step of the current turn a saved game was in. Saves from before turn phases were stored (no st.v) are
  // only trusted for the robber/discard/steal steps; anything else restarts the turn at the roll.
  resumeStage(freshAfterSetup) {
    const st = this.st, ph = st.phase;
    if (freshAfterSetup) return 'pre';
    if (st.sbp && st.sbp.left) return 'special';
    if (ph === 'discard' && st.rolled) return 'discard';
    if (ph === 'robber') return 'robber';
    if (ph === 'steal') return 'steal';
    if (st.v >= 2) {
      if (ph === 'rolling' && st.rolled) return st.dice[0] + st.dice[1] === 7 ? 'discard' : 'main';
      if (ph === 'free-road') return 'free-road';
      return st.rolled ? 'main' : 'pre';   // any other phase after the roll (building, trading…) is the main step
    }
    st.rolled = false; st.devPlayed = false;
    return 'pre';
  }

  async roll(pi) {
    const st = this.st;
    st.phase = 'rolling'; st.rolling = true; st.prod = null; this.io.fx('dice'); this.up();
    await this.sleep(650);
    st.dice = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
    st.rolling = false; st.rolled = true;
    const sum = st.dice[0] + st.dice[1];
    if (sum === 7) {
      this.log(`${this.name(pi)} rolled 7 — the robber strikes!`); this.up(); await this.sleep(500);
      await this.discards();
      await this.moveRobber(pi);
    } else {
      const got = st.players.map(() => ({})), G = CAT.geo(st);
      st.tiles.forEach((tile, h) => {
        if (tile.n !== sum || h === st.robber) return;
        G.HEX[h].v.forEach(v => { const b = st.vert[v]; if (b) { const k = b.city ? 2 : 1; this.gain(b.o, tile.t, k); got[b.o][tile.t] = (got[b.o][tile.t] || 0) + k; } });
      });
      const parts = got.map((g, i) => Object.keys(g).length ? `${this.name(i)} ${Object.entries(g).map(([r, k]) => k + CAT.ICON[r]).join(' ')}` : '').filter(Boolean);
      this.log(`${this.name(pi)} rolled ${sum}${parts.length ? ' — ' + parts.join(' · ') : ' — nothing produced'}`);
      st.prod = { n: sum, seq: st.seq };
      this.io.fx('produce');
    }
    st.phase = 'main'; this.up();
  }
  async discards() {
    const st = this.st;
    const still = Array.isArray(st.discarding) ? st.discarding : null;   // resumed mid-discard: players who already discarded are not asked again
    const need = st.players.map((p, i) => ({ i, n: Math.floor(CAT.R.hand(p) / 2) })).filter(x => CAT.R.hand(st.players[x.i]) > 7 && (!still || still.includes(x.i)));
    if (!need.length) { st.discarding = null; return; }
    st.phase = 'discard'; st.discarding = need.map(x => x.i); this.up();
    await Promise.all(need.map(async ({ i, n }) => {
      let a = await this.ask(i, 'discard', { n });
      const p = this.P(i);
      const ok = a && a.cards && CAT.RES.reduce((t, r) => t + (a.cards[r] || 0), 0) === n && CAT.RES.every(r => (a.cards[r] || 0) >= 0 && (a.cards[r] || 0) <= p.res[r]);
      if (!ok) a = this.auto(i, 'discard', { n });
      CAT.RES.forEach(r => { p.res[r] -= a.cards[r] || 0; });
      st.discarding = st.discarding.filter(x => x !== i);
      this.log(`${this.name(i)} discarded ${n} card${n > 1 ? 's' : ''}`); this.up();
    }));
    st.discarding = null;
  }
  async moveRobber(pi) {
    const st = this.st;
    st.phase = 'robber'; st.msg = this.name(pi) === 'You' ? 'You are moving the robber' : `${this.name(pi)} is moving the robber`; this.up();
    let h;
    for (;;) { const a = await this.ask(pi, 'robber'); h = a && a.h; if (Number.isInteger(h) && h >= 0 && h < st.tiles.length && h !== st.robber) break; }
    st.robber = h; this.io.fx('robber'); this.up();
    await this.steal(pi, CAT.R.victims(st, pi, h));
    st.phase = 'main'; this.up();
  }
  async steal(pi, vs) {
    const st = this.st;
    if (vs.length) {
      let v = vs[0];
      if (vs.length > 1) { st.phase = 'steal'; this.up(); const a = await this.ask(pi, 'steal', { victims: vs }); if (a && vs.includes(a.p)) v = a.p; }
      const pool = CAT.RES.flatMap(r => Array(this.P(v).res[r]).fill(r));
      const r = pool[Math.floor(Math.random() * pool.length)];
      this.P(v).res[r]--; this.gain(pi, r);
      this.log(`${this.name(pi)} stole a card from ${this.name(v)}`);
      this.io.fx('steal', pi);
    } else this.log(`${this.name(pi)} moved the robber`);
  }
  async freeRoads(pi) {
    const st = this.st;
    while (st.freeLeft > 0 && CAT.R.count(st, pi, 'road') < CAT.LIMIT.road) {
      const spots = CAT.R.roadSpots(st, pi); if (!spots.length) break;
      st.phase = 'free-road'; this.up();
      const r = await this.ask(pi, 'free-road'); const e = r && spots.includes(r.e) ? r.e : this.auto(pi, 'free-road').e;
      st.edge[e] = pi; st.last = { e }; this.io.fx('build', pi); this.updateRoad(); st.freeLeft--;
    }
    st.freeLeft = 0; st.phase = 'main';
  }

  canPlay(pi, card) {
    const st = this.st;
    return !st.devPlayed && this.P(pi).dev.some(d => d.t === card && !d.new) && card !== 'vp';
  }
  async playDev(pi, a) {
    const st = this.st, p = this.P(pi), idx = p.dev.findIndex(d => d.t === a.card && !d.new);
    if (idx < 0 || st.devPlayed) return;
    p.dev.splice(idx, 1); st.devPlayed = true;
    this.log(`${this.name(pi)} played ${CAT.DEV[a.card]}`); this.io.fx('card'); this.up();
    if (a.card === 'knight') { p.knights++; this.updateArmy(); await this.moveRobber(pi); }
    else if (a.card === 'roads') {
      st.freeLeft = 2; await this.freeRoads(pi);
    } else if (a.card === 'plenty') {
      const rs = (a.res || []).filter(r => CAT.RES.includes(r)).slice(0, 2);
      while (rs.length < 2) rs.push(this.neediest(pi));
      rs.forEach(r => this.gain(pi, r)); this.log(`${this.name(pi)} took ${rs.map(r => CAT.ICON[r]).join(' ')} from the bank`);
    } else if (a.card === 'mono') {
      const r = CAT.RES.includes(a.res) ? a.res : this.neediest(pi);
      let n = 0; st.players.forEach((q, qi) => { if (qi !== pi) { n += q.res[r]; q.res[r] = 0; } }); this.gain(pi, r, n);
      this.log(`${this.name(pi)} claimed every ${CAT.NAME[r]} — ${n} card${n === 1 ? '' : 's'}`);
    }
    this.checkWin(pi); this.up();
  }
  updateArmy() {
    const st = this.st, cur = st.army >= 0 ? this.P(st.army).knights : 2;
    st.players.forEach((p, i) => { if (p.knights >= 3 && p.knights > cur && i !== st.army) { st.army = i; this.log(`${p.name} takes the Largest Army ⚔️`); } });
  }
  updateRoad() {
    const st = this.st, lens = st.players.map((_, i) => CAT.R.longestRoad(st, i));
    st.players.forEach((p, i) => { p.roadLen = lens[i]; });
    const holder = st.road, hl = holder >= 0 ? lens[holder] : 4;
    let best = holder, bl = holder >= 0 && hl >= 5 ? hl : 4;
    lens.forEach((l, i) => { if (l > bl) { best = i; bl = l; } });
    if (holder >= 0 && hl < 5) { const top = Math.max(...lens); const leaders = lens.map((l, i) => l === top && top >= 5 ? i : -1).filter(i => i >= 0); best = leaders.length === 1 ? leaders[0] : -1; }
    if (best !== st.road) { st.road = best; if (best >= 0) this.log(`${this.name(best)} takes the Longest Road 🛣️`); }
  }
  checkWin(pi) {
    const st = this.st;
    if (!st.over && CAT.R.vp(st, pi) >= 10) {
      st.over = true; st.winner = pi; st.phase = 'over';
      this.log(`${this.name(pi) === 'You' ? 'You win' : this.name(pi) + ' wins'} with ${CAT.R.vp(st, pi)} points!`);
      this.io.fx('winner', pi);
    }
  }

  // one action by the current player during their turn
  async action(pi, a) {
    const st = this.st, p = this.P(pi), R = CAT.R;
    if (!a || !st.rolled) return;
    if (st.phase === 'special' && !['road', 'settlement', 'city', 'dev'].includes(a.type)) return;   // special building: build only
    if (a.type === 'road' && R.canPay(p, CAT.COST.road) && R.count(st, pi, 'road') < CAT.LIMIT.road && R.roadSpots(st, pi).includes(a.e)) {
      this.pay(pi, CAT.COST.road); st.edge[a.e] = pi; st.last = { e: a.e }; this.log(`${p.name} built a road`); this.io.fx('build', pi); this.updateRoad();
    } else if (a.type === 'settlement' && R.canPay(p, CAT.COST.settlement) && R.count(st, pi, 'settlement') < CAT.LIMIT.settlement && R.settlementSpots(st, pi).includes(a.v)) {
      this.pay(pi, CAT.COST.settlement); st.vert[a.v] = { o: pi, city: false }; st.last = { v: a.v }; this.log(`${p.name} built a settlement`); this.io.fx('build', pi); this.updateRoad();
    } else if (a.type === 'city' && R.canPay(p, CAT.COST.city) && R.count(st, pi, 'city') < CAT.LIMIT.city && R.citySpots(st, pi).includes(a.v)) {
      this.pay(pi, CAT.COST.city); st.vert[a.v].city = true; st.last = { v: a.v }; this.log(`${p.name} upgraded to a city`); this.io.fx('build', pi);
    } else if (a.type === 'dev' && R.canPay(p, CAT.COST.dev) && st.deck.length) {
      this.pay(pi, CAT.COST.dev); const t = st.deck.pop(); p.dev.push({ t, new: true }); this.log(`${p.name} bought a development card`); this.io.fx('card', pi);
    } else if (a.type === 'play' && this.canPlay(pi, a.card)) {
      await this.playDev(pi, a); return;
    } else if (a.type === 'bank' && CAT.RES.includes(a.give) && CAT.RES.includes(a.get) && a.give !== a.get) {
      const ratio = R.ratios(st, pi)[a.give];
      if (p.res[a.give] >= ratio) { p.res[a.give] -= ratio; this.gain(pi, a.get); this.log(`${p.name} traded ${ratio}${CAT.ICON[a.give]} for 1${CAT.ICON[a.get]}`); this.io.fx('trade'); }
    } else if (a.type === 'offer') {
      await this.offer(pi, a.give, a.want); return;
    } else return;
    this.checkWin(pi); this.up();
  }

  // offer cards to the other players; they answer at the same time; the offerer picks a partner
  async offer(pi, give, want) {
    const st = this.st, p = this.P(pi), clean = o => Object.fromEntries(CAT.RES.map(r => [r, Math.max(0, Math.min(19, Math.round(+((o || {})[r]) || 0)))]).filter(([, n]) => n));
    give = clean(give); want = clean(want);
    if (!Object.keys(give).length || !Object.keys(want).length || !CAT.R.canPay(p, give)) return;
    st.offer = { from: pi, give, want, answers: {} };
    this.log(`${p.name} offers ${Object.entries(give).map(([r, n]) => n + CAT.ICON[r]).join(' ')} for ${Object.entries(want).map(([r, n]) => n + CAT.ICON[r]).join(' ')}`);
    st.phase = 'offer'; this.up();
    const others = st.players.map((_, i) => i).filter(i => i !== pi);
    await Promise.all(others.map(async i => {
      const a = CAT.R.canPay(this.P(i), want) ? await this.ask(i, 'respond', { from: pi, give, want }) : { accept: false };
      st.offer.answers[i] = !!(a && a.accept && CAT.R.canPay(this.P(i), want)); this.up();
    }));
    const yes = others.filter(i => st.offer.answers[i]);
    let partner = -1;
    if (yes.length) {
      if (p.kind === 'cpu') partner = yes[0];
      else { st.phase = 'pick'; this.up(); const a = await this.ask(pi, 'pick', { yes }); if (a && yes.includes(a.p)) partner = a.p; }
    }
    if (partner >= 0 && CAT.R.canPay(p, give) && CAT.R.canPay(this.P(partner), want)) {
      this.pay(pi, give); this.pay(partner, want);
      Object.entries(want).forEach(([r, n]) => this.gain(pi, r, n)); Object.entries(give).forEach(([r, n]) => this.gain(partner, r, n));
      this.log(`${p.name} traded with ${this.name(partner)}`); this.io.fx('trade');
    } else this.log(yes.length ? `${p.name} cancelled the trade` : 'Nobody accepted the trade');
    st.offer = null; st.phase = 'main'; this.up();
  }

  /* ---------------- computer players (also used when a person's time runs out) ---------------- */
  vScore(v, pi) {
    const st = this.st, hexes = CAT.geo(st).V[v].hexes.filter(h => h !== st.robber);
    const res = new Set(hexes.map(h => st.tiles[h].t).filter(t => t !== 'desert'));
    let s = hexes.reduce((t, h) => t + (CAT.PIPS[st.tiles[h].n] || 0), 0) + res.size * 1.5;
    const mine = new Set(Object.keys(st.vert).filter(x => st.vert[x].o === pi).flatMap(x => CAT.geo(st).V[x].hexes.map(h => st.tiles[h].t)));
    res.forEach(r => { if (!mine.has(r)) s += 1.2; });
    if (res.has('brick') || res.has('wood')) s += 0.6;
    st.ports.forEach(pt => { const e = CAT.geo(st).E[pt.e]; if (e.a === v || e.b === v) s += pt.type === 'any' ? 1 : res.has(pt.type) ? 2 : 0.5; });
    return s;
  }
  bestRoad(pi, spots) {
    const st = this.st, R = CAT.R;
    let best = spots[0], bs = -1;
    for (const e of spots) {
      const far = [CAT.geo(st).E[e].a, CAT.geo(st).E[e].b].filter(v => !R.touchesOwnRoad(st, pi, v) || R.ownerAt(st, v) === -1);
      let s = 0;
      for (const v of far) {
        if (R.distanceOk(st, v)) s = Math.max(s, this.vScore(v, pi) + 3);
        CAT.geo(st).V[v].adj.forEach(w => { if (R.distanceOk(st, w)) s = Math.max(s, this.vScore(w, pi) * 0.75); });
      }
      s += Math.random();
      if (s > bs) { bs = s; best = e; }
    }
    return best;
  }
  neediest(pi) {
    const p = this.P(pi), st = this.st, R = CAT.R;
    const target = R.citySpots(st, pi).length ? CAT.COST.city : CAT.COST.settlement;
    let best = 'wheat', gap = -1;
    CAT.RES.forEach(r => { const g = (target[r] || 0) - p.res[r]; if (g > gap) { gap = g; best = r; } });
    return gap > 0 ? best : CAT.RES.reduce((a, b) => (p.res[a] <= p.res[b] ? a : b));
  }
  auto(pi, phase, data = {}) {
    const st = this.st, R = CAT.R, p = this.P(pi);
    switch (phase) {
      case 'setup-s': {
        const spots = R.settlementSpots(st, pi, true);
        return { v: spots.reduce((a, b) => (this.vScore(b, pi) + Math.random() * 0.5 > this.vScore(a, pi) ? b : a)) };
      }
      case 'setup-r': return { e: this.bestRoad(pi, R.roadSpots(st, pi, data.v)) };
      case 'free-road': { const s = R.roadSpots(st, pi); return { e: s.length ? this.bestRoad(pi, s) : -1 }; }
      case 'pre': {
        const threatened = CAT.geo(st).HEX[st.robber].v.some(v => R.ownerAt(st, v) === pi);
        if (this.canPlay(pi, 'knight') && (threatened || (p.knights >= 2 && st.army !== pi && Math.random() < 0.5))) return { type: 'play', card: 'knight' };
        return { type: 'roll' };
      }
      case 'robber': {
        let best = -1, bs = -1e9;
        st.tiles.forEach((t, h) => {
          if (h === st.robber) return;
          let s = Math.random() * 0.5;
          CAT.geo(st).HEX[h].v.forEach(v => { const b = st.vert[v]; if (!b) return; const w = (b.city ? 2 : 1) * (CAT.PIPS[t.n] || 0); s += b.o === pi ? -3 * w : w * (1 + R.publicVP(st, b.o) / 5); });
          if (s > bs) { bs = s; best = h; }
        });
        return { h: best };
      }
      case 'steal': return { p: data.victims.reduce((a, b) => (R.publicVP(st, b) * 2 + R.hand(this.P(b)) > R.publicVP(st, a) * 2 + R.hand(this.P(a)) ? b : a)) };
      case 'discard': {
        const cards = {}, h = { ...p.res };
        for (let k = 0; k < data.n; k++) { const r = CAT.RES.reduce((a, b) => (h[a] >= h[b] ? a : b)); h[r]--; cards[r] = (cards[r] || 0) + 1; }
        return { cards };
      }
      case 'respond': {
        if (R.vp(st, data.from) >= 8) return { accept: false };
        const need = this.neediest(pi), gets = Object.keys(data.give), gives = Object.entries(data.want);
        const fair = Object.values(data.give).reduce((a, b) => a + b, 0) >= Object.values(data.want).reduce((a, b) => a + b, 0);
        const spare = gives.every(([r, n]) => p.res[r] - n >= 1 && r !== need);
        return { accept: fair && spare && (gets.includes(need) || Math.random() < 0.25) };
      }
      case 'pick': return { p: data.yes[0] };
      case 'main': case 'special': return { type: 'end' };
      default: return null;
    }
  }
  async cpuMain(pi, special) {
    const st = this.st, R = CAT.R, p = this.P(pi);
    let offered = false;
    for (let guard = 0; guard < 14 && !st.over; guard++) {
      await this.sleep(420);
      // development cards
      if (special) { if (!R.canBuildAny(st, pi)) break; }
      else if (this.canPlay(pi, 'roads') && R.count(st, pi, 'road') < 14 && !R.settlementSpots(st, pi).length) { await this.playDev(pi, { card: 'roads' }); continue; }
      if (!special && this.canPlay(pi, 'plenty')) { await this.playDev(pi, { card: 'plenty', res: [this.neediest(pi), this.neediest(pi)] }); continue; }
      if (!special && this.canPlay(pi, 'mono')) {
        const r = CAT.RES.reduce((a, b) => (st.players.reduce((t, q, i) => t + (i !== pi ? q.res[b] : 0), 0) > st.players.reduce((t, q, i) => t + (i !== pi ? q.res[a] : 0), 0) ? b : a));
        if (st.players.reduce((t, q, i) => t + (i !== pi ? q.res[r] : 0), 0) >= 3) { await this.playDev(pi, { card: 'mono', res: r }); continue; }
      }
      // build, best first
      const cities = R.citySpots(st, pi), spots = R.settlementSpots(st, pi);
      if (cities.length && R.canPay(p, CAT.COST.city) && R.count(st, pi, 'city') < 4) { await this.action(pi, { type: 'city', v: cities.reduce((a, b) => (R.pipsAt(st, b) > R.pipsAt(st, a) ? b : a)) }); continue; }
      if (spots.length && R.canPay(p, CAT.COST.settlement) && R.count(st, pi, 'settlement') < 5) { await this.action(pi, { type: 'settlement', v: spots.reduce((a, b) => (this.vScore(b, pi) > this.vScore(a, pi) ? b : a)) }); continue; }
      const roads = R.roadSpots(st, pi);
      if (!spots.length && roads.length && R.canPay(p, CAT.COST.road) && R.count(st, pi, 'road') < 15) { await this.action(pi, { type: 'road', e: this.bestRoad(pi, roads) }); continue; }
      if (R.canPay(p, CAT.COST.dev) && st.deck.length && (R.hand(p) >= 5 || !cities.length)) { await this.action(pi, { type: 'dev' }); continue; }
      if (special) break;   // no trading while special building
      // trade toward the next build
      const target = cities.length ? CAT.COST.city : spots.length ? CAT.COST.settlement : CAT.COST.road;
      const missing = CAT.RES.filter(r => (target[r] || 0) > p.res[r]);
      if (missing.length === 1) {
        const ratios = R.ratios(st, pi);
        const spare = CAT.RES.find(r => !target[r] && p.res[r] >= ratios[r]) || CAT.RES.find(r => p.res[r] - (target[r] || 0) >= ratios[r]);
        if (spare) { await this.action(pi, { type: 'bank', give: spare, get: missing[0] }); continue; }
        const extra = CAT.RES.find(r => p.res[r] - (target[r] || 0) >= 1 && r !== missing[0]);
        if (extra && !offered) { offered = true; await this.offer(pi, { [extra]: 1 }, { [missing[0]]: 1 }); continue; }
      }
      if (R.hand(p) > 7) {   // avoid losing half to a 7
        const ratios = R.ratios(st, pi), spare = CAT.RES.find(r => p.res[r] >= ratios[r] + 1);
        if (spare) { await this.action(pi, { type: 'bank', give: spare, get: this.neediest(pi) }); continue; }
      }
      break;
    }
  }
  // a person left: a computer takes over
  forfeit(pi) { const p = this.P(pi); if (p && p.kind === 'human') { p.kind = 'cpu'; p.name += ' 🤖'; this.up(); } }
  // what one player is allowed to see (opponents' hands are hidden)
  static viewFor(st, me) {
    if (st.over) return { ...st, deck: st.deck.length };   // game over: reveal everything (hidden victory point cards count)
    return {
      ...st, deck: st.deck.length,
      players: st.players.map((p, i) => i === me ? p : { ...p, res: null, cards: CAT.R.hand(p), dev: null, devCount: p.dev.length }),
    };
  }
}
CatanGame.ABORT = Symbol('abort');

/* ======================================================================================= */
/*  View                                                                                   */
/* ======================================================================================= */
const CatanView = (() => {
  const { RES, ICON, NAME, COST, DEV, S, R, PIPS } = CAT;
  const geo = CAT.geo;
  const esc = s => UI.esc(s);
  // ---- drawing: a tilted "2.5D" island. Positions on the ground are squashed vertically by K (the table is seen at an
  // angle) and tiles/cliffs are extruded downwards, while trees, mountains, tokens and pieces stand upright and are
  // painted back to front. It is all one flat SVG (no CSS 3D transforms), so taps land exactly where things are drawn.
  const K = 0.8, TD = 1.1, BD = 2.4;                    // ground squash, tile thickness, island cliff height
  const f = n => +n.toFixed(2);
  // terrain colours: light top, dark top, side
  const TERRAIN = { wood: ['#5aa547', '#1f5e24', '#163d18'], brick: ['#e08548', '#9c4520', '#5a260f'], sheep: ['#bfe27a', '#6fa23a', '#41641c'],
    wheat: ['#f9dc6a', '#d29e1c', '#80600f'], ore: ['#b1bac8', '#5f6a7c', '#363d4b'], desert: ['#f4e2b2', '#cdb077', '#86703f'] };
  const RING = { wood: '#3f8f3a', brick: '#c0622d', sheep: '#8cc152', wheat: '#e2b52c', ore: '#7d8899', any: '#c9a24f' };
  const P2 = (x, y) => `${f(x)},${f(y)}`;
  const ptsStr = pts => pts.map(([x, y]) => P2(x, y)).join(' ');
  // projected corners of a hex (0 upper right, 1 lower right, 2 bottom, 3 lower left, 4 upper left, 5 top)
  const hexP = (h, k) => [0, 1, 2, 3, 4, 5].map(i => { const a = (60 * i - 30) * Math.PI / 180; return [h.x + S * k * Math.cos(a), (h.y + S * k * Math.sin(a)) * K]; });
  const down = (pts, d) => pts.map(([x, y]) => [x, y + d]);
  // the island's outline (corners that touch the sea, in order round the coast)
  const coastOf = ({ V, E }) => {
    const nb = new Map(), add = (a, b) => (nb.get(a) || nb.set(a, []).get(a)).push(b);
    E.filter(e => e.hexes.length === 1).forEach(e => { add(e.a, e.b); add(e.b, e.a); });
    const start = nb.keys().next().value, out = [start];
    for (let prev = -1, cur = start, guard = 0; guard < 100; guard++) { const nx = nb.get(cur).find(v => v !== prev); if (nx === start) break; out.push(nx); prev = cur; cur = nx; }
    return out.map(v => [V[v].x, V[v].y * K]);
  };
  const frameP = (G, k) => G.frame.map(([x, y]) => [x * k, y * k * K]);
  const pathD = pts => 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + 'Z';
  // little upright illustrations: [symbol, local x, local y, scale] — local coordinates are on the flat (unsquashed) tile
  const DECOR = {
    wood: [['tree', -4.2, -4.6, 1], ['tree', -0.8, -6.6, 0.8], ['tree', 1.6, -6.0, 0.95], ['tree', 4.8, -3.6, 1.05], ['tree', -6.3, 0.4, 0.95], ['tree', 6.1, 1.6, 0.9], ['tree', -3.6, 6.4, 0.85], ['tree', 3.6, 6.6, 0.8]],
    brick: [['hill', -3.8, -4.2, 1], ['hill', 3.8, -4.8, 0.85], ['bricks', 5.8, 1.8, 1], ['bricks', -6.0, 1.4, 0.9], ['hill', 0.6, 6.8, 0.7], ['tuft', -3.4, 6.2, 0.9]],
    sheep: [['sheep', -4.2, -4.2, 1], ['sheep', 4.4, -3.0, 0.9], ['sheep', 3.8, 5.6, 0.95], ['tuft', -6.2, 1.0, 1], ['tuft', 0.8, -6.8, 1], ['tuft', -3.0, 6.4, 1], ['tuft', 6.4, 1.2, 0.9], ['tuft', -1.6, -5.4, 0.8]],
    wheat: [['wheat', -4.4, -4.4, 1], ['wheat', 0.4, -6.6, 0.9], ['wheat', 4.8, -3.8, 1], ['wheat', -6.2, 1.2, 0.95], ['wheat', 6.1, 1.8, 0.95], ['wheat', -3.2, 6.4, 0.85], ['wheat', 3.4, 6.6, 0.85]],
    ore: [['mtn', -3.2, -3.6, 1.05], ['mtn', 3.8, -4.4, 0.85], ['mtn', 5.8, 2.4, 0.65], ['mtn', -6.0, 2.0, 0.6], ['rock', 0.4, 6.8, 1], ['rock', -3.2, 6.2, 0.8]],
    desert: [['cactus', -4.0, -4.4, 1], ['cactus', 5.2, 2.4, 0.8], ['rock', 4.4, -4.6, 1], ['rock', -5.6, 2.0, 0.8], ['cactus', -2.4, 6.6, 0.7], ['rock', 2.6, 6.4, 0.7]],
  };
  const SYM = {
    tree: '<ellipse cx=".5" cy=".05" rx="1.4" ry=".45" fill="#000" fill-opacity=".26"/><rect x="-.22" y="-1" width=".44" height="1" fill="#5b3716"/>'
      + [[-0.75, 1.35, 2.7, '#2f8a3a', '#1a5a22'], [-1.75, 1.05, 3.4, '#37993f', '#1d6526'], [-2.55, 0.75, 4.1, '#47ab4b', '#22702b']]
        .map(([y, w, t, l, d]) => `<path d="M${-w} ${y}L0 ${-t}V${y}Z" fill="${l}"/><path d="M${w} ${y}L0 ${-t}V${y}Z" fill="${d}"/>`).join(''),
    hill: '<ellipse cx=".4" cy=".1" rx="2.5" ry=".6" fill="#000" fill-opacity=".26"/><path d="M-2.3 0Q-1.4 -2.4 0 -2.3Q1.3 -2.3 2.3 0Z" fill="#cf6d34"/><path d="M0 -2.3Q1.3 -2.3 2.3 0H.4Q.7 -1.2 0 -2.3Z" fill="#8f3d17"/>'
      + '<path d="M-1.7 -.7q.8 -.35 1.7 0M-1.1 -1.5q.6 -.25 1.2 0" fill="none" stroke="#f4ab78" stroke-width=".18" opacity=".75"/>',
    bricks: '<ellipse cx=".3" cy=".1" rx="1.7" ry=".45" fill="#000" fill-opacity=".26"/>'
      + [[-1.35, -0.5], [-0.45, -0.5], [0.45, -0.5], [-0.9, -1], [0, -1], [-0.45, -1.5]].map(([x, y]) => `<rect x="${x}" y="${y}" width=".88" height=".5" rx=".06" fill="#bd4f24" stroke="#5e2410" stroke-width=".08"/><rect x="${x + 0.06}" y="${y + 0.05}" width=".76" height=".12" fill="#ec8a5a"/>`).join(''),
    sheep: '<ellipse cx=".2" cy=".08" rx="1.3" ry=".35" fill="#000" fill-opacity=".26"/><path d="M-.6 -.5V0M-.15 -.5V0M.3 -.5V0M.65 -.5V0" stroke="#2b2622" stroke-width=".18"/>'
      + '<g fill="#fbf8ee" stroke="#c9c2ad" stroke-width=".08"><circle cx="-.6" cy="-.85" r=".45"/><circle cx="-.1" cy="-1.05" r=".5"/><circle cx=".4" cy="-.9" r=".45"/><circle cx="-.2" cy="-.6" r=".45"/><circle cx=".35" cy="-.6" r=".4"/></g>'
      + '<ellipse cx=".95" cy="-1.05" rx=".32" ry=".27" fill="#2b2622"/>',
    tuft: '<path d="M-.45 0q0 -.6 -.35 -.95M0 0v-1.05M.45 0q0 -.6 .35 -.95" fill="none" stroke="#3f7a1c" stroke-width=".2" stroke-linecap="round"/>',
    wheat: '<ellipse cx=".3" cy=".08" rx="1" ry=".3" fill="#000" fill-opacity=".26"/><path d="M0 0L-.6 -2M0 0V-2.3M0 0L.6 -2" stroke="#9c7414" stroke-width=".16"/>'
      + '<g fill="#f7d14c" stroke="#a37a12" stroke-width=".07"><ellipse cx="-.65" cy="-2.3" rx=".24" ry=".55" transform="rotate(-15 -.65 -2.3)"/><ellipse cx="0" cy="-2.65" rx=".25" ry=".6"/><ellipse cx=".65" cy="-2.3" rx=".24" ry=".55" transform="rotate(15 .65 -2.3)"/></g>'
      + '<path d="M-.3 -.9h.6" stroke="#7a5a10" stroke-width=".22"/>',
    mtn: '<ellipse cx=".5" cy=".1" rx="3" ry=".7" fill="#000" fill-opacity=".26"/><path d="M-2.6 0L0 -3.8V0Z" fill="#a3adbd"/><path d="M2.6 0L0 -3.8V0Z" fill="#596374"/>'
      + '<path d="M-.8 -2.65L0 -3.8L.8 -2.65L.35 -2.85L0 -2.5L-.4 -2.85Z" fill="#f4f6fa"/><path d="M-1.4 -.6l.5-.5.3.2M.7 -1.3l.5.4" stroke="#3a4150" stroke-width=".14" fill="none"/>',
    cactus: '<ellipse cx=".3" cy=".08" rx="1" ry=".3" fill="#000" fill-opacity=".26"/><path d="M0 -.3V-2.3M0 -1.1H-.7V-1.7M0 -1.4H.65V-2" fill="none" stroke="#4c8a3a" stroke-width=".55" stroke-linecap="round" stroke-linejoin="round"/>'
      + '<path d="M-.1 -.4V-2.2" stroke="#86c766" stroke-width=".14" stroke-linecap="round"/>',
    rock: '<ellipse cx=".2" cy=".05" rx=".95" ry=".25" fill="#000" fill-opacity=".26"/><path d="M-.8 0Q-.7 -.8 0 -.9Q.8 -.8 .8 0Z" fill="#b49a6a"/><path d="M0 -.9Q.8 -.8 .8 0H.2Q.3 -.5 0 -.9Z" fill="#7d6a45"/>',
  };
  const TEX = {
    wood: '<pattern id="tx-wood" width="3" height="2.4" patternUnits="userSpaceOnUse"><circle cx=".7" cy=".6" r=".35" fill="#0c3310" opacity=".35"/><circle cx="2.2" cy="1.8" r=".25" fill="#a6e08a" opacity=".3"/></pattern>',
    brick: '<pattern id="tx-brick" width="4" height="2" patternUnits="userSpaceOnUse"><path d="M0 1.4q1 -.7 2 0t2 0" fill="none" stroke="#5e2810" stroke-width=".18" opacity=".35"/></pattern>',
    sheep: '<pattern id="tx-sheep" width="2.6" height="2.2" patternUnits="userSpaceOnUse"><path d="M.5 1.5l.2-.6M.9 1.5l-.1-.7M1.9 .6l.2-.5" stroke="#4a7a1f" stroke-width=".15" opacity=".55"/></pattern>',
    wheat: '<pattern id="tx-wheat" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(-18)"><rect width="1.6" height=".5" fill="#a87a10" opacity=".28"/></pattern>',
    ore: '<pattern id="tx-ore" width="3" height="2.6" patternUnits="userSpaceOnUse"><path d="M.4 .8l.6.3.5-.4M1.8 2l.4-.5.6.2" fill="none" stroke="#2c3240" stroke-width=".16" opacity=".45"/><circle cx="2.4" cy=".6" r=".2" fill="#e4e9f0" opacity=".55"/></pattern>',
    desert: '<pattern id="tx-desert" width="5" height="2.4" patternUnits="userSpaceOnUse"><path d="M0 1.6q1.25 -1 2.5 0t2.5 0" fill="none" stroke="#a8864c" stroke-width=".2" opacity=".5"/></pattern>',
  };
  const lin = (id, stops, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`;
  const DEFS = '<defs>'
    + Object.entries(TERRAIN).map(([k, [a, b]]) => `<radialGradient id="g-${k}" cx="38%" cy="28%" r="80%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>`).join('')
    + lin('g-bev', [[0, '#fff', 0.6], [0.4, '#fff', 0], [0.6, '#000', 0], [1, '#000', 0.45]])
    + lin('g-rim', [[0, '#f6e2a8'], [0.5, '#d8b25e'], [1, '#9a7230']])
    + lin('g-sand', [[0, '#f6e6b4'], [1, '#d7b874']])
    + lin('g-cliff', [[0, '#a7804a'], [1, '#5a3e1e']])
    + lin('g-rob', [[0, '#73737f'], [0.45, '#34343c'], [1, '#121216']], 1, 0)
    + '<radialGradient id="g-robh" cx="35%" cy="30%" r="70%"><stop offset="0" stop-color="#8a8a96"/><stop offset="1" stop-color="#18181d"/></radialGradient>'
    + '<radialGradient id="g-sea" cx="50%" cy="45%" r="62%"><stop offset="0" stop-color="#2a8fbf"/><stop offset=".6" stop-color="#14608f"/><stop offset="1" stop-color="#0a3558"/></radialGradient>'
    + '<radialGradient id="g-glint" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
    + '<radialGradient id="g-tok" cx="40%" cy="32%" r="75%"><stop offset="0" stop-color="#fffdf5"/><stop offset="1" stop-color="#e8d6aa"/></radialGradient>'
    + '<filter id="f-soft" x="-15%" y="-15%" width="130%" height="140%"><feGaussianBlur stdDeviation="1.4"/></filter>'
    + Object.values(TEX).join('')
    + Object.entries(SYM).map(([k, s]) => `<g id="d-${k}">${s}</g>`).join('')
    + '</defs>';
  // the sea, frame, waves and island base never change during a game
  const BASES = new WeakMap();
  const baseOf = G => { let b = BASES.get(G); if (!b) BASES.set(G, b = makeBase(G)); return b; };
  const makeBase = G => {
    const outer = frameP(G, 1), inner = frameP(G, 0.955), coast = pathD(coastOf(G));
    const WAVES = [[-50, -4], [-47.5, 9], [-44, -17], [-42, 21], [-38.5, -27], [48.5, -6], [46.5, 8], [43.5, -19], [41.5, 22], [37.5, 30], [-36, 32], [-22, -42.5], [16, -43], [-12, 43], [22, 43]].map(([x, y]) => [x * G.sc, y * G.sc]);
    return `<path d="${pathD(down(outer, 4).map(([x, y]) => [x + 1, y]))}" class="fr-sh" filter="url(#f-soft)"/>
      <path d="${pathD(down(outer, 2.6))}" class="fr-side"/><path d="${pathD(outer)}" class="fr-top"/>
      <path d="${pathD(inner)}" class="sea"/><path d="${pathD(inner)}" class="sea-edge"/>
      <ellipse cx="-22" cy="-20" rx="22" ry="12" fill="url(#g-glint)" class="glint"/>
      ${WAVES.map(([x, y], i) => `<path class="wave sync" style="animation-delay:-${(i * 0.83).toFixed(2)}s" d="M${f(x - 1.4)} ${f(y * K)}q.7 -.55 1.4 0t1.4 0"/>`).join('')}
      <path d="${coast}" transform="translate(.8 ${BD + 1.6})" class="isl-sh" filter="url(#f-soft)"/>
      <path d="${coast}" class="surf sync"/>
      <path d="${coast}" transform="translate(0 ${BD})" class="cliff"/><path d="${coast}" class="beach"/>`;
  };
  const tileBody = (G, h, t) => {
    const H = G.HEX[h], top = ptsStr(hexP(H, 0.94)), c = hexP(H, 0.94), side = ptsStr([c[0], c[1], c[2], c[3], ...down([c[3], c[2], c[1], c[0]], TD)]);
    const flip = h % 2 ? -1 : 1;
    const decor = DECOR[t.t].map(([s, x, y, k]) => [s, H.x + x * flip, (H.y + y) * K, k]).sort((a, b) => a[2] - b[2])
      .map(([s, x, y, k]) => `<use href="#d-${s}" transform="translate(${f(x)} ${f(y)})${k !== 1 ? ` scale(${k})` : ''}"/>`).join('');
    return `<polygon points="${side}" class="side" fill="${TERRAIN[t.t][2]}"/><polygon points="${top}" class="top" fill="url(#g-${t.t})"/>
      <polygon points="${top}" class="tx" fill="url(#tx-${t.t})"/><polygon points="${top}" class="bev"/><g class="decor">${decor}</g>`;
  };
  // number token lying flat on the tile: a thick ivory disc
  const token = (x, y, n, hot) => {
    const red = n === 6 || n === 8, k = PIPS[n], dots = Array.from({ length: k }, (_, i) => `<circle cx="${f(x + (i - (k - 1) / 2) * 0.62)}" cy="${f(y + 1.75)}" r=".26"/>`).join('');
    return `<g class="tok${hot ? ' hot' : ''}${red ? ' red' : ''}"><ellipse cx="${f(x + 0.5)}" cy="${f(y + 1.3)}" rx="3.5" ry="2.5" class="gsh"/>
      <ellipse cx="${f(x)}" cy="${f(y + 0.7)}" rx="3.3" ry="2.75" class="tok-edge"/><ellipse cx="${f(x)}" cy="${f(y)}" rx="3.3" ry="2.75" class="tok-top"/>
      <text x="${f(x)}" y="${f(y + 0.95)}" class="tnum">${n}</text><g class="tpips">${dots}</g></g>`;
  };
  // houses are drawn as small boxes with a gabled roof, seen from the front-right
  const DX = 1.1, DY = -0.55;
  const poly = (pts, cls) => `<path d="${pathD(pts)}" class="${cls}"/>`;
  const shaded = (pts, cls) => poly(pts, 'pc') + poly(pts, cls);
  function house(ox, oy, s) {
    const p = (x, y) => [ox + x * s, oy + y * s], d = ([x, y]) => [x + DX * s, y + DY * s];
    const BL = p(-1.5, 0.5), BR = p(0.4, 0.5), ER = p(0.4, -1.05), RG = p(-0.55, -2.2), EL = p(-1.5, -1.05);
    return shaded([EL, RG, d(RG), d(EL)], 'lit') + shaded([BR, d(BR), d(ER), ER], 'dk') + shaded([RG, d(RG), d(ER), ER], 'dk2')
      + shaded([BL, BR, ER, RG, EL], 'face') + `<rect x="${f(ox - 0.75 * s)}" y="${f(oy - 0.55 * s)}" width="${f(0.5 * s)}" height="${f(1.05 * s)}" class="door"/>`;
  }
  function city(s) {
    const p = (x, y) => [x * s, y * s], d = ([x, y]) => [x + DX * s, y + DY * s];
    const a = p(-2.1, 0.2), b = p(-0.3, 0.2), c = p(-0.3, -3.1), e = p(-2.1, -3.1);
    return shaded([b, d(b), d(c), c], 'dk') + shaded([e, c, d(c), d(e)], 'lit') + shaded([a, b, c, e], 'face')
      + `<rect x="${f(-1.55 * s)}" y="${f(-2.4 * s)}" width="${f(0.45 * s)}" height="${f(0.6 * s)}" class="door"/><rect x="${f(-0.9 * s)}" y="${f(-2.4 * s)}" width="${f(0.45 * s)}" height="${f(0.6 * s)}" class="door"/>`
      + house(1.05 * s, 0.55 * s, 0.85 * s);
  }
  // ---- accessibility helpers: describe board locations by neighbouring tiles + compass direction ----
  const TNAME = { wood: 'Lumber', brick: 'Brick', sheep: 'Wool', wheat: 'Grain', ore: 'Ore', desert: 'Desert' };
  const tileName = (st, h) => { const t = st.tiles[h]; return `${TNAME[t.t]}${t.n ? ' ' + t.n : ''}`; };
  const DIRS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
  const compass = (x, y) => Math.hypot(x, y) < 4 ? 'centre' : DIRS[(Math.round(Math.atan2(y, x) / (Math.PI / 4)) + 8) % 8];
  const tilesText = (st, hs) => hs.length ? hs.map(h => tileName(st, h)).join(', ') : 'sea';
  // Base descriptions can coincide (e.g. two corners touching the same tiles in the same direction), so any
  // description shared by several spots gets "option k of n", numbered top-to-bottom then left-to-right. That order
  // comes from the fixed board geometry, so a spot's name is stable for the whole game.
  const nameCache = new WeakMap();
  const baseV = (st, v) => { const V = geo(st).V; return `corner of ${tilesText(st, V[v].hexes)}, ${compass(V[v].x, V[v].y)} of the island`; };
  const baseE = (st, e) => { const { V, E } = geo(st), A = V[E[e].a], B = V[E[e].b]; return `side between ${tilesText(st, E[e].hexes)}${E[e].hexes.length === 1 ? ' and the sea' : ''}, ${compass((A.x + B.x) / 2, (A.y + B.y) / 2)} of the island`; };
  const baseH = (st, h) => `${tileName(st, h)} tile, ${compass(geo(st).HEX[h].x, geo(st).HEX[h].y)} of the island`;
  function uniq(items) {   // items: [{ key, base, x, y }] → Map key → unique name
    const groups = new Map();
    items.forEach(it => (groups.get(it.base) || groups.set(it.base, []).get(it.base)).push(it));
    const out = new Map();
    groups.forEach(list => {
      list.sort((p, q) => p.y - q.y || p.x - q.x);
      list.forEach((it, i) => out.set(it.key, list.length > 1 ? `${it.base}, option ${i + 1} of ${list.length}` : it.base));
    });
    return out;
  }
  function names(st) {
    let n = nameCache.get(st.tiles);
    if (!n) {
      const { V, E, HEX } = geo(st);
      n = {
        v: uniq(V.map((p, v) => ({ key: v, base: baseV(st, v), x: p.x, y: p.y }))),
        e: uniq(E.map((e, i) => ({ key: i, base: baseE(st, i), x: (V[e.a].x + V[e.b].x) / 2, y: (V[e.a].y + V[e.b].y) / 2 }))),
        h: uniq(HEX.map((H, h) => ({ key: h, base: baseH(st, h), x: H.x, y: H.y }))),
      };
      nameCache.set(st.tiles, n);
    }
    return n;
  }
  const vName = (st, v) => names(st).v.get(+v);
  const eName = (st, e) => names(st).e.get(+e);
  const owns = p => p.name === 'You' ? 'Your' : `${p.name}'s`;
  const hName = (st, h) => `${names(st).h.get(h)}${h === st.robber ? ', robber is here' : ''}`;

  function board(st, opts) {
    const targets = opts.targets || {};
    const phase = opts.phase;
    const G = geo(st), { V, E, HEX } = G, pv = v => [V[v].x, V[v].y * K];
    // tiles, back to front
    const order = HEX.map((_, h) => h).sort((a, b) => HEX[a].y - HEX[b].y || HEX[a].x - HEX[b].x);
    let tiles = '', toks = '';
    order.forEach(h => {
      const t = st.tiles[h], H = HEX[h], target = targets.hex && targets.hex.includes(h), hot = st.prod && st.prod.n === t.n && h !== st.robber;
      const tAttr = target ? ` role="button" tabindex="0" aria-label="${esc(`Move robber to ${hName(st, h)}`)}"` : ` role="img" aria-label="${esc(hName(st, h))}"`;
      tiles += `<g class="tile t-${t.t}${target ? ' target' : ''}${hot ? ' hot' : ''}" data-h="${h}"${tAttr}>${tileBody(G, h, t)}</g>`;
      if (t.n) toks += token(H.x, H.y * K, t.n, hot);
    });
    // harbours: wooden piers out to a token in the sea
    let ports = '';
    st.ports.forEach(pt => {
      const e = E[pt.e], [ax, ay] = pv(e.a), [bx, by] = pv(e.b), mx = (V[e.a].x + V[e.b].x) / 2, my = (V[e.a].y + V[e.b].y) / 2, d = Math.hypot(mx, my);
      const x = mx + mx / d * 6.2, y = (my + my / d * 6.2) * K, any = pt.type === 'any';
      const pier = (sx, sy) => `<line x1="${f(sx)}" y1="${f(sy)}" x2="${f(x)}" y2="${f(y)}" class="pier"/><line x1="${f(sx)}" y1="${f(sy - 0.25)}" x2="${f(x)}" y2="${f(y - 0.25)}" class="pier-top"/>`;
      ports += `<g class="port">${pier(ax, ay)}${pier(bx, by)}<ellipse cx="${f(x + 0.5)}" cy="${f(y + 1.2)}" rx="3.6" ry="2.4" class="gsh"/>
        <ellipse cx="${f(x)}" cy="${f(y + 0.6)}" rx="3.5" ry="2.9" class="tok-edge"/><ellipse cx="${f(x)}" cy="${f(y)}" rx="3.5" ry="2.9" class="tok-top" style="stroke:${RING[pt.type]}"/>
        <text x="${f(x)}" y="${f(y - 0.55)}" class="pt">${any ? '?' : ICON[pt.type]}</text><text x="${f(x)}" y="${f(y + 1.85)}" class="pr">${any ? '3:1' : '2:1'}</text></g>`;
    });
    // roads: wooden beams with a lit top and a dark side
    let roads = '';
    Object.entries(st.edge).forEach(([e, o]) => {
      const { a, b } = E[e], [x1, y1] = pv(a), [x2, y2] = pv(b), fx = (x2 - x1) * 0.17, fy = (y2 - y1) * 0.17;
      const L = (dx, dy, cls) => `<line x1="${f(x1 + fx + dx)}" y1="${f(y1 + fy + dy)}" x2="${f(x2 - fx + dx)}" y2="${f(y2 - fy + dy)}" class="${cls}"/>`;
      roads += `<g class="road${st.last && st.last.e === +e ? ' fresh' : ''}" data-at="${e}" style="--pc:${st.players[o].color}" role="img" aria-label="${esc(`${owns(st.players[o])} road, ${eName(st, +e)}`)}">`
        + L(0.3, 0.95, 'r-sh') + L(0, 0.6, 'r-side') + L(0, 0.6, 'r-side2') + L(0, 0, 'r-top') + L(0, -0.28, 'r-hi') + '</g>';
    });
    (targets.edge || []).forEach(e => {
      const [x1, y1] = pv(E[e].a), [x2, y2] = pv(E[e].b);
      roads += `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" class="etarget" data-e="${e}" role="button" tabindex="0" aria-label="${esc(`Place ${phase === 'free-road' ? 'free ' : ''}road on ${eName(st, e)}`)}"/><circle cx="${f((x1 + x2) / 2)}" cy="${f((y1 + y2) / 2)}" r="1.6" class="edot" data-e="${e}" aria-hidden="true"/>`;
    });
    // buildings and the robber, back to front
    const pieces = Object.entries(st.vert).map(([v, b]) => {
      const [x, y] = pv(v), tgt = (targets.vert || []).includes(+v);
      return { y, s: `<g class="bld" data-at="${v}" style="--pc:${st.players[b.o].color}" transform="translate(${f(x)} ${f(y)})"${tgt ? ` data-v="${v}" aria-hidden="true"` : ` role="img" aria-label="${esc(`${owns(st.players[b.o])} ${b.city ? 'city' : 'settlement'}, ${vName(st, +v)}`)}"`}>
        <g${st.last && st.last.v === +v ? ' class="fresh"' : ''}><ellipse cx="${b.city ? 0.4 : 0.3}" cy=".45" rx="${b.city ? 3.2 : 2.4}" ry=".95" class="gsh"/>${b.city ? city(1) : house(0.1, 0, 1.15)}</g></g>` };
    });
    { const H = HEX[st.robber], x = H.x - 5.2, y = (H.y + 1.2) * K;
      pieces.push({ y, s: `<g class="robber" data-at="${st.robber}" transform="translate(${f(x)} ${f(y)})" aria-hidden="true"><ellipse cx=".5" cy=".25" rx="2.1" ry=".75" class="gsh"/><ellipse rx="1.6" ry=".6" fill="#16161a"/>
        <path d="M-1.55 -.1C-1.6 -1.4 -.8 -2.3 -.62 -3.2H.62C.8 -2.3 1.6 -1.4 1.55 -.1Q0 .5 -1.55 -.1Z" fill="url(#g-rob)"/><ellipse cy="-3.25" rx=".95" ry=".35" fill="#2c2c34"/>
        <circle cy="-4.25" r="1.1" fill="url(#g-robh)"/><path d="M-1 -.6Q-1.1 -1.7 -.45 -2.8" class="rob-hi"/></g>` }); }
    pieces.sort((a, b) => a.y - b.y);
    let vt = '';
    (targets.vert || []).forEach(v => {
      const [x, y] = pv(v), upgrade = st.vert[v] && !st.vert[v].city;
      vt += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(2.3 * G.sc)}" class="vtarget" data-v="${v}" role="button" tabindex="0" aria-label="${esc(`${upgrade ? 'Upgrade your settlement to a city at' : 'Place settlement at'} ${vName(st, v)}`)}"/>`;
    });
    return `<svg class="cat-svg" viewBox="${G.vb.join(' ')}" role="group" aria-label="Island board">${DEFS}
      <g aria-hidden="true">${baseOf(G)}</g>${tiles}<g class="ports" aria-hidden="true">${ports}</g><g class="toks" aria-hidden="true">${toks}</g>${roads}${pieces.map(p => p.s).join('')}${vt}</svg>`;
  }

  const costHTML = c => `<span class="cost">${Object.entries(c).map(([r, n]) => `<i>${ICON[r].repeat(n)}</i>`).join('')}</span>`;
  function handHTML(p) {
    if (!RES.some(r => p.res[r])) return '';
    return `<div class="cat-hand">${RES.map(r => `<span class="rc r-${r}${p.res[r] ? '' : ' zero'}"><b>${ICON[r]}</b><em>${p.res[r]}</em></span>`).join('')}</div>`;
  }
  function playersHTML(st, me) {
    return st.players.map((p, i) => {
      const vp = i === me ? R.vp(st, i) : R.publicVP(st, i), cards = p.res ? R.hand(p) : p.cards, dev = p.dev ? p.dev.length : p.devCount;
      return `<div class="cp${i === st.turn && !st.over ? ' active' : ''}${i === me ? ' me' : ''}" style="--pc:${p.color}">
        <span class="cp-dot"></span><b>${esc(p.name)}</b>
        <span class="cp-vp">${vp}<small>VP</small></span>
        <span class="cp-meta"><i title="Resource cards" aria-label="${cards} resource card${cards === 1 ? '' : 's'}">🎴${cards}</i> <i title="Development cards" aria-label="${dev} development card${dev === 1 ? '' : 's'}">📜${dev}</i> <i title="Knights played" aria-label="${p.knights} knight${p.knights === 1 ? '' : 's'}">⚔️${p.knights}</i>${st.army === i ? ' <i title="Largest Army">🛡️</i>' : ''}${st.road === i ? ' <i title="Longest Road">🛣️</i>' : ''}</span></div>`;
    }).join('');
  }

  // opts: { me, prompt: {phase, data} | null, mode, trade, timer, local }
  function dock(st, opts) {
    const me = opts.me, p = st.players[me], pr = opts.prompt, cur = st.players[st.turn];
    if (st.over) {
      const order = st.players.map((q, i) => ({ q, vp: R.vp(st, i) })).sort((a, b) => b.vp - a.vp);
      return `<div class="dock cat-dock cat-over"><h3 class="cat-win">🏆 ${st.players[st.winner].name === 'You' ? 'You win' : esc(st.players[st.winner].name) + ' wins'}!</h3>
        ${order.map(o => `<div class="cp" style="--pc:${o.q.color}"><span class="cp-dot"></span><b>${esc(o.q.name)}</b><span class="cp-vp">${o.vp}<small>VP</small></span></div>`).join('')}
        ${opts.local ? '<div class="act-row"><button class="b b-ghost" data-k="menu">Setup</button><button class="b b-raise" data-k="again">Play again</button></div>' : ''}</div>`;
    }
    if (me < 0 || !p || !p.res) return `<div class="dock cat-dock"><div class="cat-msg">${esc(st.msg)}</div></div>`;
    const hand = handHTML(p);
    // one chip per kind of card; the ones that can be played right now are the buttons
    const turnPh = pr && !opts.mode && !opts.trade && !opts.pickRes && !st.devPlayed ? pr.phase : '';
    const canPlay = t => t !== 'vp' && p.dev.some(d => d.t === t && !d.new) && (turnPh === 'main' || (turnPh === 'pre' && t === 'knight'));
    const devs = p.dev.length ? `<div class="cat-devs">${[...new Set(p.dev.map(d => d.t))].map(t => {
      const n = p.dev.filter(d => d.t === t).length, ic = { knight: '⚔️', vp: '⭐', roads: '🛣️', plenty: '🎁', mono: '💰' }[t], x = n > 1 ? ` ×${n}` : '', name = `${DEV[t]}${n > 1 ? `, ${n} cards` : ''}`;
      return canPlay(t) ? `<button class="dv play" data-k="play" data-card="${t}" aria-label="Play ${name}">${ic}<span class="dv-n"> Play ${DEV[t]}</span>${x}</button>` : `<span class="dv${p.dev.some(d => d.t === t && !d.new) ? '' : ' new'}" role="img" aria-label="${name}">${ic}<span class="dv-n"> ${DEV[t]}</span>${x}</span>`;
    }).join('')}</div>` : '';
    const msg = `<div class="cat-msg">${esc(st.msg)}${opts.timer || ''}</div>`;
    if (!pr) return `<div class="dock cat-dock">${msg}${hand}${devs}<div class="cat-wait">${st.over ? '' : `${esc(cur.name)} is ${st.phase === 'special' ? 'special building' : 'playing'}…`}</div></div>`;
    const ph = pr.phase;
    let body = '';
    if (ph === 'setup-s') body = `<div class="cat-ask">Tap a glowing spot to place your ${pr.data.second ? 'second ' : ''}settlement${pr.data.second ? ' — it collects starting resources' : ''}</div>`;
    else if (ph === 'setup-r' || ph === 'free-road') body = `<div class="cat-ask">Tap a glowing side to place a ${ph === 'free-road' ? 'free ' : ''}road</div>`;
    else if (ph === 'robber') body = '<div class="cat-ask">Move the robber: tap a tile</div>';
    else if (ph === 'steal') body = `<div class="cat-ask">Steal a card from:</div><div class="act-row">${pr.data.victims.map(v => `<button class="b b-ghost" data-k="steal" data-p="${v}">${esc(st.players[v].name)}</button>`).join('')}</div>`;
    else if (ph === 'discard') {
      const sel = opts.discard || {}, n = pr.data.n, chosen = RES.reduce((t, r) => t + (sel[r] || 0), 0);
      body = `<div class="cat-ask">Robber! Discard ${n} card${n > 1 ? 's' : ''} (${chosen}/${n})</div>
        <div class="cat-pick">${RES.map(r => `<div class="pk"><button data-k="dis" data-r="${r}" data-d="-1" ${!sel[r] ? 'disabled' : ''}>−</button><span>${ICON[r]} ${sel[r] || 0}/${p.res[r]}</span><button data-k="dis" data-r="${r}" data-d="1" ${(sel[r] || 0) >= p.res[r] || chosen >= n ? 'disabled' : ''}>+</button></div>`).join('')}</div>
        <button class="b b-fold big" data-k="discard" ${chosen === n ? '' : 'disabled'}>Discard</button>`;
    } else if (ph === 'respond') {
      const d = pr.data, fmtc = o => Object.entries(o).map(([r, k]) => `${k}${ICON[r]}`).join(' ');
      body = `<div class="cat-offer"><b>${esc(st.players[d.from].name)}</b> offers <span>${fmtc(d.give)}</span> for your <span>${fmtc(d.want)}</span></div>
        <div class="act-row"><button class="b b-ghost" data-k="respond" data-a="0">Decline</button><button class="b b-call" data-k="respond" data-a="1">Accept</button></div>`;
    } else if (ph === 'pick') body = `<div class="cat-ask">Accepted by:</div><div class="act-row">${pr.data.yes.map(v => `<button class="b b-call" data-k="pick" data-p="${v}">${pr.data.yes.length > 2 ? '' : 'Trade with '}${esc(st.players[v].name)}</button>`).join('')}<button class="b b-ghost" data-k="pick" data-p="-1">Cancel</button></div>`;
    else if (ph === 'pre') body = `<div class="act-row"><button class="b b-raise pulse big" data-k="roll">🎲 Roll dice</button></div>`;
    else if (ph === 'main' || ph === 'special') {
      const sp = ph === 'special';
      if (opts.mode) body = `<div class="cat-ask">Tap a glowing ${opts.mode === 'road' ? 'side' : 'spot'} to build your ${opts.mode}</div><button class="b b-ghost" data-k="cancel">Cancel</button>`;
      else if (opts.trade) body = tradeHTML(st, me, p, opts.trade);
      else if (opts.pickRes) body = `<div class="cat-ask">${opts.pickRes.card === 'mono' ? 'Monopoly: take every card of' : `Year of Plenty: pick ${2 - opts.pickRes.res.length} more`}</div>
        <div class="cat-res">${RES.map(r => `<button data-k="pickres" data-r="${r}">${ICON[r]}<small>${NAME[r]}</small></button>`).join('')}</div><button class="b b-ghost" data-k="cancel">Cancel</button>`;
      else {
        const can = k => R.canPay(p, COST[k]);
        body = `<div class="cat-build">
          <button data-k="mode" data-m="road" ${can('road') && R.roadSpots(st, me).length ? '' : 'disabled'}><b>Road</b>${costHTML(COST.road)}</button>
          <button data-k="mode" data-m="settlement" ${can('settlement') && R.settlementSpots(st, me).length ? '' : 'disabled'}><b>Settlement</b>${costHTML(COST.settlement)}</button>
          <button data-k="mode" data-m="city" ${can('city') && R.citySpots(st, me).length ? '' : 'disabled'}><b>City</b>${costHTML(COST.city)}</button>
          <button data-k="dev" ${can('dev') && (typeof st.deck === 'number' ? st.deck : st.deck.length) > 0 ? '' : 'disabled'}><b>Dev card</b>${costHTML(COST.dev)}</button></div>
          ${sp ? '<div class="cat-ask">Special building: build something, or Skip</div><div class="act-row"><button class="b b-raise" data-k="end">Skip</button></div>'
            : '<div class="act-row"><button class="b b-ghost" data-k="trade">⇄ Trade</button><button class="b b-raise" data-k="end">End turn</button></div>'}`;
      }
    }
    // trading and discarding need all five resources in a row: that panel opens over the board, with your cards still in it
    const sheet = opts.trade && (ph === 'main' || ph === 'special') || ph === 'discard';
    return `<div class="dock cat-dock${sheet ? ' cat-sheet' : ''}${sheet && ph !== 'discard' ? ' cat-trade' : ''}">${sheet ? '' : msg}${hand}${sheet ? '' : devs}${body}</div>`;
  }
  function tradeHTML(st, me, p, t) {
    const ratios = R.ratios(st, me);
    if (t.tab === 'bank') {
      return `<div class="seg mini cat-tabs"><button class="on">Bank / harbour</button><button data-k="ttab" data-t="players">Players</button></div>
        <div class="cat-ask">Give</div><div class="cat-res">${RES.map(r => `<button data-k="tgive" data-r="${r}" class="${t.give === r ? 'on' : ''}" ${p.res[r] >= ratios[r] ? '' : 'disabled'}>${ICON[r]}<small>${ratios[r]}:1</small></button>`).join('')}</div>
        <div class="cat-ask">Get</div><div class="cat-res">${RES.map(r => `<button data-k="tget" data-r="${r}" class="${t.get === r ? 'on' : ''}" ${r === t.give ? 'disabled' : ''}>${ICON[r]}<small>${NAME[r]}</small></button>`).join('')}</div>
        <div class="act-row"><button class="b b-ghost" data-k="cancel">Close</button><button class="b b-call" data-k="dobank" ${t.give && t.get ? '' : 'disabled'}>Trade ${t.give ? ratios[t.give] + ICON[t.give] : ''} → ${t.get ? '1' + ICON[t.get] : ''}</button></div>`;
    }
    const row = (side, r) => `<div class="pk"><button data-k="tstep" data-s="${side}" data-r="${r}" data-d="-1" ${!(t[side][r]) ? 'disabled' : ''}>−</button><span>${ICON[r]} ${t[side][r] || 0}</span><button data-k="tstep" data-s="${side}" data-r="${r}" data-d="1" ${side === 'give' && (t.give[r] || 0) >= p.res[r] ? 'disabled' : ''}>+</button></div>`;
    const ok = RES.some(r => t.give[r]) && RES.some(r => t.want[r]);
    return `<div class="seg mini cat-tabs"><button data-k="ttab" data-t="bank">Bank / harbour</button><button class="on">Players</button></div>
      <div class="cat-ask">You give</div><div class="cat-pick">${RES.map(r => row('give', r)).join('')}</div>
      <div class="cat-ask">You want</div><div class="cat-pick">${RES.map(r => row('want', r)).join('')}</div>
      <div class="act-row"><button class="b b-ghost" data-k="cancel">Close</button><button class="b b-call" data-k="offer" ${ok ? '' : 'disabled'}>Offer to everyone</button></div>`;
  }
  // which board spots are tappable for this player right now
  function targets(st, opts) {
    const me = opts.me, pr = opts.prompt;
    if (!pr || me < 0) return {};
    if (pr.phase === 'setup-s') return { vert: R.settlementSpots(st, me, true) };
    if (pr.phase === 'setup-r') return { edge: R.roadSpots(st, me, pr.data.v) };
    if (pr.phase === 'free-road') return { edge: R.roadSpots(st, me) };
    if (pr.phase === 'robber') return { hex: st.tiles.map((_, h) => h).filter(h => h !== st.robber) };
    const mp = pr.phase === 'main' || pr.phase === 'special';
    if (mp && opts.mode === 'road') return { edge: R.roadSpots(st, me) };
    if (mp && opts.mode === 'settlement') return { vert: R.settlementSpots(st, me) };
    if (mp && opts.mode === 'city') return { vert: R.citySpots(st, me) };
    return {};
  }
  // One persistent polite live region (the board is re-rendered with innerHTML, which would drop a region inside it).
  let liveEl = null, lastSaid = '', liveTimer = 0;
  // Called when leaving Settlers: remove the region and cancel pending updates so the old instruction can't linger or reappear.
  function reset() {
    clearTimeout(liveTimer); liveTimer = 0; lastSaid = '';
    if (liveEl) { liveEl.remove(); liveEl = null; }
  }
  function announce(text) {
    if (!text || text === lastSaid) return;
    lastSaid = text;
    if (!liveEl || !liveEl.isConnected) {
      liveEl = document.createElement('div'); liveEl.id = 'cat-live'; liveEl.className = 'sr-only';
      liveEl.setAttribute('role', 'status'); liveEl.setAttribute('aria-live', 'polite'); liveEl.setAttribute('aria-atomic', 'true');
      document.body.appendChild(liveEl);
    }
    liveEl.textContent = '';
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { liveTimer = 0; if (liveEl && lastSaid === text) liveEl.textContent = text; }, 30);
  }
  function hint(t, pr) {
    if (!pr) return '';
    const n = (t.vert || t.edge || t.hex || []).length;
    if (!n) return '';
    const what = t.vert ? 'corner spots' : t.edge ? 'road sides' : 'tiles';
    return ` ${n} legal ${what} on the board; Tab to move between them, Enter to choose.`;
  }
  function html(st, opts) {
    const tg = targets(st, opts);
    if (!st.over && opts.me >= 0) announce(`${st.msg || ''}${st.msg && /[.!?]$/.test(st.msg) ? '' : '.'}${hint(tg, opts.prompt)}`.trim());
    else if (st.over) announce(`Game over. ${st.players[st.winner].name === 'You' ? 'You win' : st.players[st.winner].name + ' wins'}.`);
    const dice = opts.rollingFace && st.rolling ? opts.rollingFace : st.dice;
    return `<div class="cat">
      <div class="cat-players${st.players.length > 4 ? ' many' : ''}">${playersHTML(st, opts.me)}</div>
      <div class="fit"><div class="cat-board${CAT.geo(st).big ? ' big' : ''}" style="aspect-ratio:${CAT.geo(st).vb[2]} / ${CAT.geo(st).vb[3]};--ar:${(CAT.geo(st).vb[2] / CAT.geo(st).vb[3]).toFixed(4)}">${board(st, { targets: tg, mode: opts.mode, phase: opts.prompt && opts.prompt.phase })}
        <div class="cat-dice${st.rolling ? ' rolling' : ''}">${dice.map(n => `<span class="ludo-die small" data-n="${n}">${'<i></i>'.repeat(n)}</span>`).join('')}</div></div></div>
      ${dock(st, opts)}
      ${opts.footer || ''}
    </div>`;
  }
  // A finger is much bigger than a corner of the island: a tap picks the nearest glowing spot. Keyboard "clicks" have no position.
  function near(e) {
    const svg = e.target.closest && e.target.closest('.cat-svg'); if (!svg || !(e.clientX || e.clientY)) return null;
    let best = null, d = 30;
    svg.querySelectorAll('.vtarget, .edot').forEach(n => { const q = n.getBoundingClientRect(), k = Math.hypot(q.left + q.width / 2 - e.clientX, q.top + q.height / 2 - e.clientY); if (k < d) { d = k; best = n; } });
    return best;
  }
  return { html, reset, names, near };
})();

/* ======================================================================================= */
/*  Shared input handling for the dock (used by the single-phone screen and online play)   */
/* ======================================================================================= */
// ui: { mode, trade, discard, pickRes } local UI state; answer(action) sends the reply to the current prompt
function catanClick(b, st, me, prompt, ui, answer) {
  const k = b.dataset.k, ph = prompt && prompt.phase;
  if (b.dataset.v !== undefined && ph) {
    const v = +b.dataset.v;
    if (ph === 'setup-s') return answer({ v });
    if ((ph === 'main' || ph === 'special') && (ui.mode === 'settlement' || ui.mode === 'city')) { const m = ui.mode; ui.mode = null; return answer({ type: m, v }); }
  }
  if (b.dataset.e !== undefined && ph) {
    const e = +b.dataset.e;
    if (ph === 'setup-r' || ph === 'free-road') return answer({ e });
    if ((ph === 'main' || ph === 'special') && ui.mode === 'road') { ui.mode = null; return answer({ type: 'road', e }); }
  }
  if (b.dataset.h !== undefined && ph === 'robber') return answer({ h: +b.dataset.h });
  if (!k) return false;
  const p = st.players[me];
  switch (k) {
    case 'roll': return ph === 'pre' ? answer({ type: 'roll' }) : false;   // rolling is only legal before the roll
    case 'end': ui.mode = ui.trade = ui.pickRes = null; return answer({ type: 'end' });
    case 'mode': ui.mode = b.dataset.m; ui.trade = null; return true;
    case 'cancel': ui.mode = ui.trade = ui.pickRes = null; return true;
    case 'dev': return answer({ type: 'dev' });
    case 'play': {
      const c = b.dataset.card;
      if (c === 'plenty' || c === 'mono') { ui.pickRes = { card: c, res: [] }; return true; }
      return answer({ type: 'play', card: c });
    }
    case 'pickres': {
      const pr = ui.pickRes; if (!pr) return true;
      if (pr.card === 'mono') { ui.pickRes = null; return answer({ type: 'play', card: 'mono', res: b.dataset.r }); }
      pr.res.push(b.dataset.r);
      if (pr.res.length === 2) { ui.pickRes = null; return answer({ type: 'play', card: 'plenty', res: pr.res }); }
      return true;
    }
    case 'trade': ui.trade = { tab: 'bank', give: null, get: null }; ui.mode = null; return true;
    case 'ttab': ui.trade = b.dataset.t === 'bank' ? { tab: 'bank', give: null, get: null } : { tab: 'players', give: {}, want: {} }; return true;
    case 'tgive': ui.trade.give = b.dataset.r; if (ui.trade.get === b.dataset.r) ui.trade.get = null; return true;
    case 'tget': ui.trade.get = b.dataset.r; return true;
    case 'dobank': { const t = ui.trade; ui.trade = { tab: 'bank', give: null, get: null }; return answer({ type: 'bank', give: t.give, get: t.get }); }
    case 'tstep': { const s = ui.trade[b.dataset.s], r = b.dataset.r; s[r] = Math.max(0, (s[r] || 0) + +b.dataset.d); return true; }
    case 'offer': { const t = ui.trade; ui.trade = null; return answer({ type: 'offer', give: t.give, want: t.want }); }
    case 'steal': return answer({ p: +b.dataset.p });
    case 'respond': return answer({ accept: b.dataset.a === '1' });
    case 'pick': return answer({ p: +b.dataset.p });
    case 'dis': { ui.discard = ui.discard || {}; const r = b.dataset.r; ui.discard[r] = Math.max(0, Math.min(p.res[r], (ui.discard[r] || 0) + +b.dataset.d)); return true; }
    case 'discard': { const cards = ui.discard || {}; ui.discard = null; return answer({ cards }); }
  }
  return false;
}

/* ======================================================================================= */
/*  Single-phone screen                                                                    */
/* ======================================================================================= */
const Catan = (() => {
  const KEY = 'cardroom.catan';
  const CPU = ['Raju', 'Meena', 'Arjun', 'Priya', 'Kabir'];
  let el = null, game = null, waiter = null, ui = {}, rollFace = [1, 1], rollTimer = null;
  let setup = load('setup') || { cpus: 3 };
  setup.cpus = Math.max(1, Math.min(5, +setup.cpus || 3));
  function load(k) { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } }
  function save() { try { if (game) localStorage.setItem(KEY + '.game', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }
  const io = {
    update() { save(); render(); },
    decide(pi, phase, data) { return new Promise(r => { waiter = { r, phase, data }; ui.mode = null; if (phase === 'discard') ui.discard = {}; render(); if (phase === 'pre' || phase === 'setup-s') { navigator.vibrate?.(80); Sfx.turn(); } }); },
    fx(name, pi, extra) { catanFx(name, pi === 0, extra); },
  };
  function render() {
    if (!el || !game) return;
    clearInterval(rollTimer);
    if (game.st.rolling) rollTimer = setInterval(() => { rollFace = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)]; draw(); }, 80);
    draw();
  }
  function draw() {
    if (!el || !game) return;
    el.innerHTML = CatanView.html(game.st, { me: 0, prompt: waiter && { phase: waiter.phase, data: waiter.data }, ...ui, local: true, rollingFace: rollFace,
      footer: game.st.over ? '' : '' });
  }
  function renderSetup() {
    el.innerHTML = `<div class="ludo-setup">
      <div class="ludo-hero biz-hero">🏝️</div>
      <h2 class="wordmark small">Settlers</h2>
      <p class="tagline">Catan-style island trading game</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone — create a room and pick Settlers</small></div><span class="go">›</span></a>
      <div class="or"><span>or play against the computer</span></div>
      <div class="opts"><label>Computer players <span class="stepper"><button data-s="-1" ${setup.cpus <= 1 ? 'disabled' : ''}>−</button><b>${setup.cpus}</b><button data-s="1" ${setup.cpus >= 5 ? 'disabled' : ''}>+</button></span></label></div>
      <p class="hint small">${setup.cpus >= 4 ? '5-6 players: the bigger island of the 5-6 player extension, with a Special Building Phase after every turn.' : 'Classic island for 2-4 players. Add a fourth computer for the bigger 5-6 player island.'}</p>
      <p class="hint small">Build roads, settlements and cities on a random island. Roll for resources, trade with the bank, harbours and other players, buy development cards, and race to 10 victory points. Longest Road and Largest Army are worth 2 points each.</p>
      ${load('game') && !load('game').over ? '<button class="b b-ghost wide" data-k="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-k="start">Start game</button>
    </div>`;
  }
  function start(st) {
    if (el) el.scrollTop = 0;
    game?.stop(); waiter = null; ui = {};
    game = st ? CatanGame.restore(st, io) : new CatanGame({ players: [{ name: 'You', kind: 'human' }, ...CPU.slice(0, setup.cpus).map(n => ({ name: n + ' 🤖', kind: 'cpu' }))] }, io);
    save(); render(); game.run();
  }
  function leave() { if (!game) return; game.stop(); save(); game = null; waiter = null; CatanView.reset(); renderSetup(); }   // saved: "Resume last game" is on the setup screen
  function onClick(e) {
    const b = CatanView.near(e) || e.target.closest('button, [data-v], [data-e], [data-h]'); if (!b) return;
    if (!game) {
      if (b.dataset.s) { setup.cpus = Math.min(5, Math.max(1, setup.cpus + +b.dataset.s)); save(); return renderSetup(); }
      if (b.dataset.k === 'start') return start();
      if (b.dataset.k === 'resume') return start(load('game'));
      return;
    }
    if (b.dataset.k === 'menu') return leave();
    if (b.dataset.k === 'again') return start();
    const prompt = waiter && { phase: waiter.phase, data: waiter.data };
    const handled = catanClick(b, game.st, 0, prompt, ui, a => { const w = waiter; waiter = null; w && w.r(a); return true; });
    if (handled) draw();
  }
  function mount(container) { el = container; el.onclick = onClick; game = null; renderSetup(); }
  function unmount() { game?.stop(); if (game && !game.st.over) save(); game = null; CatanView.reset(); clearInterval(rollTimer); if (el) el.onclick = null; el = null; }
  return { mount, unmount, leave, get game() { return game; } };
})();

// sounds & celebrations shared by both modes
function catanFx(name, mine, extra) {
  if (name === 'dice') Sfx.dice();
  else if (name === 'build') Sfx.hop();
  else if (name === 'produce') Sfx.chips();
  else if (name === 'card') Sfx.flip();
  else if (name === 'trade') Sfx.chip();
  else if (name === 'robber' || name === 'steal') Sfx.capture();
  else if (name === 'winner') { if (mine) UI.burst('You win!', 'big'); else Sfx.lose(); }
}


/* Keyboard + focus support for the board's SVG targets (role="button" elements inside .cat-svg). */
(() => {
  const SEL = '.cat-svg [role="button"]';
  const keyOf = t => t.dataset.v !== undefined ? ['v', t.dataset.v] : t.dataset.e !== undefined ? ['e', t.dataset.e] : ['h', t.dataset.h];
  let last = null;
  document.addEventListener('keydown', e => {
    const t = e.target.closest && e.target.closest(SEL);
    if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }
  });
  document.addEventListener('focusin', e => { const t = e.target.closest && e.target.closest(SEL); last = t ? keyOf(t) : null; });
  document.addEventListener('pointerdown', () => { last = null; }, true);
  // the screen re-renders after every state change: put keyboard focus back on the same spot if it still exists
  // The board is re-rendered with innerHTML, which restarts CSS animations. Pin the endless ones (waves, surf, rolling
  // dice) to the document timeline so they carry on smoothly instead of jumping back to their first frame.
  const syncAnims = () => {
    document.querySelectorAll('.cat-svg .sync, .cat-dice.rolling .ludo-die').forEach(n => {
      if (n.getAnimations) n.getAnimations().forEach(a => { if (a.startTime !== 0) a.startTime = 0; });
    });
  };
  new MutationObserver(() => {
    syncAnims();
    if (!last || (document.activeElement && document.activeElement !== document.body)) return;
    const [k, id] = last, t = document.querySelector(`.cat-svg [role="button"][data-${k}="${id}"]`);
    // the spot is gone (e.g. settlement placed → road spots appear): move to the first spot of the next step
    const next = t || document.querySelector('.cat-svg [role="button"]');
    if (next) next.focus({ preventScroll: true });   // no spots right now: keep waiting for the next step
  }).observe(document.body, { childList: true, subtree: true });
})();
