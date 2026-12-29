// The host's pause, for games played in turns. While it is on, turn clocks stop, computer players and moves in progress wait at
// their next step, and taps do nothing (RoomHost checks `frozen`). An engine has halt() and proceed() for its own clocks.
const Pausable = Base => class extends Base {
  get paused() { return !!this._paused; }
  set paused(v) {
    v = !!v; if (v === this.paused) return;
    const st = this.game?.st; this._paused = v;
    if (v) { this.pausedAt = Date.now(); this.halt(); }
    else {
      if (st?.nextAt > this.pausedAt) st.nextAt += Date.now() - this.pausedAt;   // the wait before the next deal goes on from where it was
      this.proceed(); const w = this.waiting || []; this.waiting = []; w.forEach(f => f());
    }
    this.room.update();
  }
  get frozen() { return this.paused; }
  start() {   // every game takes its steps with sleep(): when a step ends during a pause, the next one waits for the end of it
    const g = this.game, sleep = g.sleep;
    g.sleep = async ms => { await sleep.call(g, ms); while (this.paused) await new Promise(r => (this.waiting ||= []).push(r)); };
    super.start();
  }
  stop() { this.waiting = []; super.stop(); }
};
// what is left of a turn clock when the game is paused; it counts only while the person's connection is as it was
const clockLeft = (p, until, online) => { p.kept = until ? { ms: Math.max(1000, until - Date.now()), online } : null; };
// Online Ludo and Business: the room host runs the same rules engines used for offline play, and every
// person decides on their own phone. If someone runs out of time (or their phone drops), the move is made for them.
class TurnRoomEngine {
  constructor(room, kind) {
    this.room = room; this.kind = kind;
    this.pending = null; this.turnKey = 0; this.timerSeq = 0; this.timerTotal = 0; this.until = null;
  }
  seatOf(id) { return this.game.st.players.findIndex(p => p.id === id); }
  asked(id) { return !!this.pending && this.game.st.players[this.pending.pi]?.id === id; }   // is this person being waited for? (by id: in Ludo teams one person has two seats)
  io() {
    return {
      update: () => this.room.update(),
      decide: (pi, phase, moves) => new Promise(res => {
        this.turnKey++;
        this.pending = { pi, phase, moves, res, timer: null };
        this.arm();
        this.room.update();
      }),
      fx: (name, pi, extra) => this.room.event({ t: 'fx', name, who: pi >= 0 ? this.game.st.players[pi]?.id : null, extra }),
    };
  }
  arm() {
    const p = this.pending; if (!p) return;
    clearTimeout(p.timer);
    const id = this.game.st.players[p.pi].id, online = this.room.member(id)?.online;
    const secs = this.room.settings.timer;
    let ms = !online ? this.room.awayMs(id) : secs > 0 ? Math.max(secs, 15) * 1000 : 0;
    if (!ms || this.paused) { this.until = null; return; }
    this.timerSeq++; this.timerTotal = ms;
    if (p.kept?.online === online) ms = Math.min(ms, p.kept.ms); p.kept = null;
    this.until = Date.now() + ms;
    p.timer = turnTimer(p, ms, () => this.resolve(this.auto(p)), () => { this.arm(); this.room.update(); });
  }
  resolve(v) {
    const p = this.pending; if (!p) return;
    clearTimeout(p.timer); this.pending = null; this.until = null;
    p.res(v);
  }
  halt() { const p = this.pending; if (!p) return; clockLeft(p, this.until, this.room.member(this.game.st.players[p.pi].id)?.online); this.arm(); }
  proceed() { this.arm(); }
  start() { this.game.run(); }
  // Reload recovery: the whole game state is plain data (the same data single-player saves), so it is the snapshot.
  snapshot() { return { st: this.game.st, turnKey: this.turnKey }; }
  restoreSnapshot(s) { this.game = this.game.constructor.restore(s.st, this.game.io); this.turnKey = s.turnKey || 0; }
  stop() { this.game.stop(); if (this.pending) { clearTimeout(this.pending.timer); this.pending = null; } }
  presence(id) { if (this.asked(id)) { this.arm(); this.room.update(); } }
  left(id) {
    const pi = this.seatOf(id); if (pi < 0) return;
    const p = this.pending, theirs = this.asked(id);
    this.game.forfeit(pi);
    if (theirs) this.resolve(this.auto(p));
  }
  view(id) {
    const me = this.seatOf(id), now = Date.now();
    return {
      kind: this.kind, st: this.game.st, me, paused: this.paused, held: this.frozen,
      you: this.asked(id), turnKey: this.turnKey, timerSeq: this.timerSeq, timerTotal: this.timerTotal,
      turnRemaining: this.until ? Math.max(0, this.until - now) : null,
    };
  }
}

const BoardRoomEngine = Pausable(TurnRoomEngine);
class LudoRoomEngine extends BoardRoomEngine {
  constructor(room) {
    super(room, 'ludo');
    const ms = room.members.slice(0, 4), teams = room.settings.ludoTeams === true && LUDO.canTeam(ms.length), duo = teams && ms.length === 2;   // with 3 players the setting is left alone
    const colours = LUDO.seatsFor(ms.length);   // two players sit diagonally opposite
    const seats = [0, 1, 2, 3].map(i => { const m = duo ? ms[i % 2] : ms[colours.indexOf(i)]; return m ? { id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' } : { kind: 'none', name: 'Empty' }; });
    this.game = new LudoGame({ seats, killRule: room.settings.ludoKill === true, teams, pairs: teams && !duo }, this.io());
  }
  io() {
    const base = super.io();
    return { ...base, fx: (name, pi, extra) => { const st = this.game.st;   // partners win together
      if (name === 'finish' && st.pairs) this.room.event({ t: 'fx', name, who: [st.players[pi].id, st.players[LUDO.mate(pi)].id], extra }); else base.fx(name, pi, extra); } };
  }
  auto(p) { return p.phase === 'pick' ? this.game.aiPick(LUDO.mover(this.game.st, p.pi), p.moves).ti : 'roll'; }
  // `me` is the first of a player's colours, or the one whose turn it is: a phone still on a version without teams can then play both of them
  view(id) { const v = super.view(id); return v.you ? { ...v, me: this.pending.pi } : v; }
  result() {
    const st = this.game.st; if (!st.over) return null;
    const order = st.players.filter(p => p.kind !== 'none' && !(st.teams && p.color > 1)).sort((a, b) => a.rank - b.rank), w = order[0];   // teams: each player once, not once per colour
    if (!w || w.rank !== 1) return null;
    const caps = p => { const n = LUDO.kills(st, p.color); return n ? `${n} capture${n > 1 ? 's' : ''}` : ''; };
    if (st.pairs) {
      const sides = LUDO.sides(st), c = caps(w), people = s => s.map(i => st.players[i]);
      return { winners: people(sides[0]).map(p => ({ id: p.id, name: p.name })), detail: `all 8 tokens home${c ? ` · ${c}` : ''}`,
        ranking: sides.flatMap((s, k) => people(s).map(p => ({ id: p.id, name: p.name, place: p.rank, team: s[0], detail: k ? `${LUDO.sideHome(st, s[0])} of 8 tokens home` : c }))) };
    }
    return { winners: [{ id: w.id, name: w.name }], detail: `${st.teams ? 'all 8 tokens home' : 'finished 1st'}${caps(w) ? ` · ${caps(w)}` : ''}`,
      ranking: Scoreboard.place(order, p => p.rank).map(p => ({ id: p.id, name: p.name, place: p.place, detail: caps(p) })) };
  }
  act(id, a) {
    const p = this.pending;
    if (!this.asked(id)) return;
    if (p.phase === 'roll' && a.type === 'roll') this.resolve('roll');
    else if (p.phase === 'pick' && a.type === 'pick' && (a.p === undefined || a.p === LUDO.mover(this.game.st, p.pi)) && p.moves.some(m => m.ti === +a.ti)) this.resolve(+a.ti);   // a.p: the colour that was tapped
  }
}

class MegaLudoRoomEngine extends BoardRoomEngine {
  constructor(room) {
    super(room, 'megaludo');
    const ms = room.members.slice(0, MEGA.MAX), L = MEGA.layout(ms.length), s = room.settings, teams = s.megaTeams === true && MEGA.canTeam(ms.length);   // with an odd number of players the setting is left alone
    const seats = Array.from({ length: L.arms }, (_, i) => { const m = teams && ms.length === 2 ? ms[i % 2] : ms[L.seats.indexOf(i)]; return m ? { id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' } : { kind: 'none', name: 'Empty' }; });
    this.game = new MegaLudoGame({ seats, killRule: s.megaKill === true, tokens: s.megaTokens || 4, teams }, this.io());
  }
  io() {
    const base = super.io();
    return { ...base, fx: (name, pi, extra) => { const st = this.game.st;   // a team wins together
      if (name === 'finish' && st.teams) this.room.event({ t: 'fx', name, who: [st.players[pi].id, st.players[MEGA.mate(st, pi)].id], extra }); else base.fx(name, pi, extra); } };
  }
  auto(p) { return p.phase === 'pick' ? this.game.aiPick(MEGA.mover(this.game.st, p.pi), p.moves).ti : 'roll'; }
  view(id) { const v = super.view(id); return v.you ? { ...v, me: this.pending.pi } : v; }   // with two colours: the one whose turn it is
  result() {
    const st = this.game.st; if (!st.over) return null;
    const caps = n => (n ? `${n} capture${n > 1 ? 's' : ''}` : '');
    if (st.teams) {
      const duo = MEGA.duo(st), all = 2 * st.tokens, people = s => (duo ? [st.players[s[0]]] : s.map(i => st.players[i])), sides = MEGA.sides(st);
      const c = caps(MEGA.kills(st, sides[0][0]));
      return { winners: people(sides[0]).map(p => ({ id: p.id, name: p.name })), detail: `all ${all} tokens home${c ? ` · ${c}` : ''}`,
        ranking: sides.flatMap((s, k) => people(s).map(p => ({ id: p.id, name: p.name, place: p.rank, ...(duo ? {} : { team: s[0] }), detail: k ? `${MEGA.sideHome(st, s[0])} of ${all} tokens home` : c }))) };
    }
    const order = st.players.filter(p => p.kind !== 'none').sort((a, b) => a.rank - b.rank), w = order[0];
    if (!w || w.rank !== 1) return null;
    return { winners: [{ id: w.id, name: w.name }], detail: `finished 1st${w.kills ? ` · ${caps(w.kills)}` : ''}`,
      ranking: Scoreboard.place(order, p => p.rank).map(p => ({ id: p.id, name: p.name, place: p.place, detail: caps(p.kills) })) };
  }
  act(id, a) {
    const p = this.pending;
    if (!this.asked(id)) return;
    if (p.phase === 'roll' && a.type === 'roll') this.resolve('roll');
    else if (p.phase === 'pick' && a.type === 'pick' && (a.p === undefined || a.p === MEGA.mover(this.game.st, p.pi)) && p.moves.some(m => m.ti === +a.ti)) this.resolve(+a.ti);   // a.p: the colour that was tapped
  }
}

class BusinessRoomEngine extends BoardRoomEngine {
  constructor(room) {
    super(room, 'business');
    const s = room.settings;
    this.game = new BizGame({
      players: room.members.slice(0, 6).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })),
      cash: s.bizCash || 15000, rounds: s.bizRounds || 0,
    }, this.io());
  }
  auto(p) { return p.phase === 'roll' ? 'roll' : p.phase === 'buy' ? 'skip' : 'end'; }
  result() {
    const st = this.game.st; if (!st.over) return null;
    const rs = n => '₹' + Math.round(n).toLocaleString('en-IN'), order = [...st.players].sort((a, b) => a.rank - b.rank), w = order[0];
    if (!w || w.rank !== 1) return null;
    return { winners: [{ id: w.id, name: w.name }], detail: `${st.why || 'won'}${w.finalWorth ? ' · worth ' + rs(w.finalWorth) : ''}`,
      ranking: order.map(p => ({ id: p.id, name: p.name, place: p.rank, detail: p.out ? 'bankrupt' : `worth ${rs(p.finalWorth || 0)}` })) };
  }
  stop() { clearTimeout(this.offerTimer); super.stop(); }
  armOffer() {   // an unanswered offer lapses
    clearTimeout(this.offerTimer); const o = this.game.st.offer;
    if (o && !this.paused) this.offerTimer = setTimeout(() => { if (this.game.st.offer === o) this.game.answer(o.to, false); }, 45000);
  }
  halt() { super.halt(); clearTimeout(this.offerTimer); }
  proceed() { super.proceed(); this.armOffer(); }
  act(id, a) {
    const pi = this.seatOf(id); if (pi < 0) return;
    if (a.type === 'manage') { this.game.manage(pi, String(a.action), +a.i); return; }
    if (a.type === 'trade') {
      if (this.game.propose(pi, a.to, a.give, a.want) === '' && this.game.st.offer) {
        this.armOffer();
      }
      return;
    }
    const offer = this.game.st.offer;   // only the two people in the offer can end it (anyone else tapping must not stop its 45 s expiry)
    if (a.type === 'tradeReply') { if (offer && offer.to === pi) { clearTimeout(this.offerTimer); this.game.answer(pi, !!a.accept); } return; }
    if (a.type === 'tradeCancel') { if (offer && offer.from === pi) { clearTimeout(this.offerTimer); this.game.cancelOffer(pi); } return; }
    const p = this.pending;
    if (!p || p.pi !== pi) return;
    const ok = { roll: ['roll'], buy: ['buy', 'skip'], end: ['end'], again: ['end'] }[p.phase] || [];
    if (ok.includes(a.type)) this.resolve(a.type);
  }
}

// Online Settlers: several people can be asked at once (discards on a 7, answers to a trade offer),
// and each phone only receives its own hand.
const CatanRoomEngine = Pausable(class {
  constructor(room) {
    this.room = room; this.kind = 'catan'; this.pend = {}; this.turnKey = 0; this.timerSeq = 0;
    const io = {
      update: () => this.room.update(),
      decide: (pi, phase, data) => new Promise(res => { this.turnKey++; this.pend[pi] = { phase, data, res, timer: null }; this.arm(pi); this.room.update(); }),
      fx: (name, pi) => this.room.event({ t: 'fx', name, who: pi >= 0 ? this.game.st.players[pi]?.id : null }),
    };
    this.game = new CatanGame({ players: room.members.slice(0, 6).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })) }, io);
  }
  seatOf(id) { return this.game.st.players.findIndex(p => p.id === id); }
  arm(pi) {
    const p = this.pend[pi]; if (!p) return;
    clearTimeout(p.timer);
    const id = this.game.st.players[pi].id, online = this.room.member(id)?.online, secs = this.room.settings.timer;
    let ms = !online ? this.room.awayMs(id) : secs > 0 ? Math.max(secs, 15) * 1000 : 0;
    if (p.phase === 'respond') ms = Math.min(ms || 30000, 30000);      // trade offers never hang
    if (this.paused) ms = 0;
    p.total = ms; this.timerSeq++;
    if (ms) { if (p.kept?.online === online) ms = Math.min(ms, p.kept.ms); p.kept = null; }
    p.until = ms ? Date.now() + ms : null;
    if (ms) p.timer = turnTimer(p, ms, () => this.resolve(pi, this.game.auto(pi, p.phase, p.data)), () => { this.arm(pi); this.room.update(); });
  }
  halt() { for (const pi of Object.keys(this.pend)) { const p = this.pend[pi]; clockLeft(p, p.until, this.room.member(this.game.st.players[pi].id)?.online); this.arm(+pi); } }
  proceed() { for (const pi of Object.keys(this.pend)) this.arm(+pi); }
  resolve(pi, v) { const p = this.pend[pi]; if (!p) return; clearTimeout(p.timer); delete this.pend[pi]; p.res(v); this.room.update(); }
  start() { this.game.run(); }
  snapshot() { return { st: this.game.st, turnKey: this.turnKey }; }
  restoreSnapshot(s) { this.game = CatanGame.restore(s.st, this.game.io); this.turnKey = s.turnKey || 0; }
  result() {
    const st = this.game.st; if (!st.over || st.winner < 0) return null;
    const w = st.players[st.winner];
    const order = st.players.map((p, i) => ({ p, vp: CAT.R.vp(st, i), win: i === st.winner })).sort((a, b) => b.win - a.win || b.vp - a.vp);
    return { winners: [{ id: w.id, name: w.name }], detail: `${CAT.R.vp(st, st.winner)} victory points`,
      ranking: Scoreboard.place(order, o => o.win ? 'w' : o.vp).map(o => ({ id: o.p.id, name: o.p.name, place: o.place, detail: `${o.vp} VP` })) };
  }
  stop() { this.game.stop(); Object.values(this.pend).forEach(p => clearTimeout(p.timer)); this.pend = {}; }
  act(id, a) { const pi = this.seatOf(id); if (pi >= 0 && this.pend[pi]) this.resolve(pi, a); }
  presence(id) { const pi = this.seatOf(id); if (pi >= 0 && this.pend[pi]) { this.arm(pi); this.room.update(); } }
  left(id) { const pi = this.seatOf(id); if (pi < 0) return; this.game.forfeit(pi); const p = this.pend[pi]; if (p) this.resolve(pi, this.game.auto(pi, p.phase, p.data)); }
  view(id) {
    const me = this.seatOf(id), p = this.pend[me], q = p || this.pend[this.game.st.turn];   // q: whoever's clock to show (everyone sees the current player's)
    return {
      kind: 'catan', st: CatanGame.viewFor(this.game.st, me), me, paused: this.paused, held: this.frozen,
      prompt: p ? { phase: p.phase, data: p.data } : null, you: !!p,
      turnKey: this.turnKey, timerSeq: this.timerSeq, timerTotal: q ? q.total : 0, turnRemaining: q && q.until ? Math.max(0, q.until - Date.now()) : null,
    };
  }
});

// Online Tambola: the host calls the numbers; everyone marks and claims on their own phone.
class TambolaRoomEngine {
  constructor(room) {
    this.room = room; this.kind = 'tambola'; this.turnKey = 0; this.timerSeq = 0;
    const s = room.settings;
    this.game = new TambolaGame({
      players: room.members.slice(0, 20).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })),
      tickets: s.tamTickets || 1, speed: s.tamSpeed || 5,
    }, {
      update: () => room.update(),
      fx: (name, pi) => room.event({ t: 'fx', name: name === 'number' ? 'dice' : name === 'prize' ? 'tprize' : name === 'bogus' ? 'tbogus' : 'tover', who: pi >= 0 ? this.game.st.players[pi]?.id : null }),
    });
  }
  result() {
    const st = this.game.st; if (!st.over) return null;
    const top = Math.max(...st.players.map(p => p.won.length));
    const order = [...st.players].sort((a, b) => b.won.length - a.won.length);
    const ranking = Scoreboard.place(order, p => p.won.length).map(p => ({ id: p.id, name: p.name, place: p.place, detail: p.won.length ? `${p.won.length} prize${p.won.length > 1 ? 's' : ''}` : '' }));
    if (!top) return { winners: [], draw: true, detail: 'no prizes won', ranking: ranking.map(r => ({ ...r, place: 1 })) };
    const ws = st.players.filter(p => p.won.length === top);
    return { winners: ws.map(p => ({ id: p.id, name: p.name })), detail: `${top} prize${top > 1 ? 's' : ''}`, ranking };
  }
  get paused() { return this.game.st.paused; }
  set paused(v) { this.game.st.paused = !!v; this.game.up(); }
  seatOf(id) { return this.game.st.players.findIndex(p => p.id === id); }
  start() { this.game.run(); }
  snapshot() { return { st: this.game.st }; }
  restoreSnapshot(s) { this.game = TambolaGame.restore(s.st, this.game.io); }
  stop() { this.game.stop(); }
  presence() {}
  left(id) { const pi = this.seatOf(id); if (pi >= 0) this.game.forfeit(pi); }
  act(id, a) {
    const pi = this.seatOf(id); if (pi < 0) return;
    if (a.type === 'claim') this.game.claim(pi, String(a.prize));
    else if (a.type === 'mark') this.game.mark(pi, +a.n);
    else if (a.type === 'auto') this.game.setAuto(pi, !!a.on);
  }
  view(id) {
    const me = this.seatOf(id);
    return { kind: 'tambola', st: TambolaGame.viewFor(this.game.st, me), me, paused: this.game.st.paused, you: false, turnKey: 0, timerSeq: 0, timerTotal: 0, turnRemaining: null };
  }
}

// Online Rummy: one player decides at a time; everyone's hand stays private on their own phone.
class RummyRoomEngine extends BoardRoomEngine {
  constructor(room) {
    super(room, 'rummy');
    this.game = new RummyGame({ players: room.members.slice(0, 6).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })), deals: room.settings.rumDeals || 1 }, this.io());
  }
  auto(p) { return this.game.auto(p.pi, p.phase); }
  result() {
    const st = this.game.st; if (!st.over || st.winner < 0) return null;
    const order = [...st.players].sort((a, b) => a.score - b.score);
    const ranking = Scoreboard.place(order, p => p.score).map(p => ({ id: p.id, name: p.name, place: p.place, detail: `${p.score} pts` }));
    const ws = ranking.filter(r => r.place === 1);
    return { winners: ws.map(r => ({ id: r.id, name: r.name })), detail: `lowest score · ${st.players[st.winner].score} pts`, ranking };
  }
  act(id, a) {
    const pi = this.seatOf(id); if (pi < 0) return;
    if (a.type === 'arrange') { this.game.arrange(pi, a); return; }
    if (a.type === 'next') { this.game.nextDeal(); return; }
    const p = this.pending; if (!p || p.pi !== pi) return;
    if (p.phase === 'draw' && ['stock', 'discard', 'drop'].includes(a.type)) this.resolve({ type: a.type });
    else if (p.phase === 'discard' && ['discard', 'declare'].includes(a.type) && Number.isInteger(+a.card)) this.resolve({ type: a.type, card: +a.card });
  }
  view(id) {
    const me = this.seatOf(id), now = Date.now(), p = this.pending, mine = !!(p && p.pi === me);
    return {
      kind: 'rummy', st: RummyGame.viewFor(this.game.st, me), me, paused: this.paused, held: this.frozen, prompt: mine ? { phase: p.phase, data: p.moves } : null,
      you: mine, turnKey: this.turnKey, timerSeq: this.timerSeq, timerTotal: this.timerTotal, turnRemaining: this.until ? Math.max(0, this.until - now) : null,
    };
  }
}

// Online Carrom: the host simulates every shot and sends the recorded animation to all phones.
class CarromRoomEngine extends BoardRoomEngine {
  constructor(room) {
    super(room, 'carrom');
    const ms = room.members.slice(0, 4);
    this.game = new CarromGame({ players: ms.map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })), level: room.settings.carLevel ?? 1 }, this.io());
  }
  io() {
    const base = super.io();
    return {
      ...base,
      shot: info => this.room.event({ t: 'shot', info }),
      fx: (name, pi) => {
        const st = this.game.st, who = name === 'winner' ? st.players.filter(q => q.team === st.players[pi].team).map(q => q.id) : pi >= 0 ? st.players[pi]?.id : null;
        this.room.event({ t: 'fx', name: name === 'pocket' ? 'chip' : name, who });
      },
    };
  }
  auto(p) { return this.game.auto(p.pi); }
  result() {
    const st = this.game.st; if (!st.over || st.winner < 0) return null;
    const ws = st.players.filter(q => q.team === st.winner), ls = st.players.filter(q => q.team !== st.winner);
    return { winners: ws.map(q => ({ id: q.id, name: q.name })), detail: `${st.points} point${st.points === 1 ? '' : 's'}`,
      ranking: [...ws.map(q => ({ id: q.id, name: q.name, place: 1, team: q.team, detail: `${st.points} point${st.points === 1 ? '' : 's'}` })), ...ls.map(q => ({ id: q.id, name: q.name, place: 2, team: q.team, detail: '' }))] };
  }
  act(id, a) {
    const p = this.pending, pi = this.seatOf(id);
    if (!p || p.pi !== pi || a.type !== 'shoot') return;
    if ([a.x, a.a, a.p].every(Number.isFinite)) this.resolve({ x: +a.x, a: +a.a, p: +a.p });
  }
  view(id) {
    const me = this.seatOf(id), now = Date.now();
    return {
      kind: 'carrom', st: this.game.st, me, paused: this.paused, held: this.frozen, you: !!(this.pending && this.pending.pi === me),
      turnKey: this.turnKey, timerSeq: this.timerSeq, timerTotal: this.timerTotal, turnRemaining: this.until ? Math.max(0, this.until - now) : null,
    };
  }
}

// Online Sequence: one player plays at a time; every hand stays private on its own phone.
class SequenceRoomEngine extends BoardRoomEngine {
  constructor(room) {
    super(room, 'sequence');
    this.game = new SequenceGame({ players: room.members.slice(0, 6).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })), six: room.settings.seqTeams === 3 ? 3 : 2 }, this.io());
  }
  io() {
    const base = super.io();
    return {
      ...base,
      fx: (name, pi) => {   // a sequence or a win belongs to the whole team
        const st = this.game.st, team = pi >= 0 ? st.players[pi]?.team : -1;
        const who = (name === 'winner' || name === 'sequence') && team >= 0 ? st.players.filter(q => q.team === team).map(q => q.id) : pi >= 0 ? st.players[pi]?.id : null;
        this.room.event({ t: 'fx', name: name === 'winner' ? 'seqwin' : name === 'sequence' ? 'seqmade' : name, who });
      },
    };
  }
  auto(p) { return this.game.auto(p.pi); }
  result() {
    const st = this.game.st; if (!st.over) return null;
    const n = t => st.seqs.filter(q => q.team === t).length;
    const order = [...st.players].sort((a, b) => (b.team === st.winner) - (a.team === st.winner) || n(b.team) - n(a.team) || a.team - b.team);
    const ranking = Scoreboard.place(order, p => p.team === st.winner ? 'w' : n(p.team)).map(p => ({ id: p.id, name: p.name, place: p.place, team: p.team, detail: `${n(p.team)} sequence${n(p.team) === 1 ? '' : 's'}` }));
    if (st.winner < 0) return { winners: [], draw: true, detail: 'draw', ranking: ranking.map(r => ({ ...r, place: 1 })) };
    const ws = st.players.filter(q => q.team === st.winner);
    return { winners: ws.map(q => ({ id: q.id, name: q.name })), detail: ws.length > 1 ? 'team win' : 'won', ranking };
  }
  act(id, a) {
    const p = this.pending, pi = this.seatOf(id);
    if (!p || p.pi !== pi || !a || !['play', 'dead'].includes(a.type)) return;
    const v = { type: a.type, card: +a.card, cell: +a.cell };
    if (this.game.valid(pi, v)) this.resolve(v);
  }
  view(id) {
    const me = this.seatOf(id), now = Date.now(), p = this.pending, mine = !!(p && p.pi === me);
    return {
      kind: 'sequence', st: SequenceGame.viewFor(this.game.st, me), me, paused: this.paused, held: this.frozen, prompt: mine ? { phase: p.phase, data: p.moves } : null,
      you: mine, turnKey: this.turnKey, timerSeq: this.timerSeq, timerTotal: this.timerTotal, turnRemaining: this.until ? Math.max(0, this.until - now) : null,
    };
  }
}

// Online Air Hockey: real-time. The host runs the table; 30 small snapshots a second go to every phone (type 'ah'), while the
// full room state is only sent when something changes on the scoreboard. Guests send where their finger is.
class AirHockeyRoomEngine {
  constructor(room) {
    this.room = room; this.kind = 'airhockey';
    this.game = new AirHockeyGame({ players: room.members.slice(0, 4).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })),
      level: room.settings.ahLevel ?? 1, to: room.settings.ahGoals || 7, wait: true }, {
      update: () => room.update(),
      snap: e => { for (const m of room.members) if (m.conn) m.conn.send(e); },   // the host's own screen draws the game directly
      fx: (name, pi) => { const st = this.game.st; room.event({ t: 'fx', name, who: st.players.filter(p => p.side === st.players[pi].side).map(p => p.id) }); },
    });
    this.syncAway();
  }
  syncAway() { this.game.st.players.forEach((p, i) => { const m = this.room.member(p.id); p.away = p.kind === 'human' && !!m && !m.online; }); }
  get paused() { return this.game.st.paused; }
  set paused(v) { this.game.setPaused(!!v); }
  seatOf(id) { return this.game.st.players.findIndex(p => p.id === id); }
  start() { this.syncAway(); this.game.run(); }
  snapshot() { return { st: this.game.st }; }
  restoreSnapshot(s) { this.game = AirHockeyGame.restore(s.st, this.game.io); }
  stop() { this.game.stop(); }
  presence(id) { const pi = this.seatOf(id); if (pi >= 0) this.game.setAway(pi, !this.room.member(id)?.online); }
  left(id) { const pi = this.seatOf(id); if (pi >= 0) this.game.forfeit(pi); }
  act(id, a) { const pi = this.seatOf(id); if (pi >= 0 && a.type === 'm') this.game.aim(pi, a.x, a.y, a.s); }
  result() {
    const st = this.game.st; if (!st.over) return null;
    const row = (p, place) => ({ id: p.id, name: p.name, place, team: p.team, detail: `${st.score[p.side]} goal${st.score[p.side] === 1 ? '' : 's'}` });
    const ws = st.players.filter(p => p.side === st.winner), ls = st.players.filter(p => p.side !== st.winner);
    return { winners: ws.map(p => ({ id: p.id, name: p.name })), detail: `${st.score[st.winner]}–${st.score[1 - st.winner]}`, ranking: [...ws.map(p => row(p, 1)), ...ls.map(p => row(p, 2))] };
  }
  view(id) { return { kind: 'airhockey', st: this.game.st, me: this.seatOf(id), paused: this.game.st.paused, you: false, turnKey: 0, timerSeq: 0, timerTotal: 0, turnRemaining: null }; }
}

// Online Foosball: real time. The host runs the match; about 30 small table snapshots a second go straight to the phones ('fb' events),
// and the full room update is only sent when something changes (a goal, a pause, someone leaving).
class FoosballRoomEngine {
  constructor(room) {
    this.room = room; this.kind = 'foosball'; this.turnKey = 0; this.timerSeq = 0;
    const s = room.settings;
    this.game = new FoosballGame({
      players: room.members.slice(0, 4).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })),
      to: s.fbTo || 5, level: s.fbLevel ?? 1, waitForTouch: true,
    }, {
      update: () => room.update(),
      snap: msg => { const g = this.game; (g.shown ||= []).push(...msg.e); if (g.shown.length > 12) g.shown.length = 12; room.event(msg); },
    });
    this.game.st.players.forEach(p => { p.away = p.kind === 'human' && room.member(p.id)?.online === false; });
  }
  get paused() { return this.game.st.paused; }
  set paused(v) { this.game.setPaused(v); }
  seatOf(id) { return this.game.st.players.findIndex(p => p.id === id); }
  start() { this.game.st.players.forEach(p => { p.away = p.kind === 'human' && this.room.member(p.id)?.online === false; }); this.game.run(); }
  snapshot() { return { st: this.game.st }; }
  restoreSnapshot(s) { this.game = FoosballGame.restore(s.st, this.game.io); }
  stop() { this.game.stop(); }
  presence(id) { const pi = this.seatOf(id); if (pi >= 0) this.game.setAway(pi, !this.room.member(id)?.online); }
  left(id) { const pi = this.seatOf(id); if (pi >= 0) this.game.forfeit(pi); }
  act(id, a) {
    const pi = this.seatOf(id);
    if (pi >= 0 && a.type === 'm') this.game.input(pi, { u: +a.u, k: Number.isInteger(a.k) ? a.k : -1, s: Number.isFinite(a.s) ? a.s : undefined });
  }
  result() {
    const st = this.game.st; if (!st.over || st.winner < 0) return null;
    const w = st.winner, n = st.score[w], score = `${n}–${st.score[1 - w]}`, row = (p, place) => ({ id: p.id, name: p.name, place, team: p.team, detail: `${st.score[p.team]} goal${st.score[p.team] === 1 ? '' : 's'}` });
    const ws = st.players.filter(p => p.team === w), ls = st.players.filter(p => p.team !== w);
    return { winners: ws.map(p => ({ id: p.id, name: p.name })), detail: `won ${score}`, ranking: [...ws.map(p => row(p, 1)), ...ls.map(p => row(p, 2))] };
  }
  view(id) {
    return { kind: 'foosball', st: this.game.st, me: this.seatOf(id), paused: this.game.st.paused, you: false, turnKey: 0, timerSeq: 0, timerTotal: 0, turnRemaining: null };
  }
}
