// Online Last Card: the room host runs the game; every hand stays private on its own phone (see LastCardGame.viewFor).
class LastCardRoomEngine extends BoardRoomEngine {
  constructor(room) {
    super(room, 'lastcard');
    const s = room.settings;
    this.game = new LastCardGame({ players: room.members.slice(0, 8).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })),
      to: s.lcTo || 0, level: s.lcLevel ?? 1, stack: s.lcStack === true, until: s.lcUntil === true }, this.io());
  }
  auto(p) { return this.game.auto(p.pi, p.phase); }
  result() {
    const st = this.game.st; if (!st.over || st.winner < 0) return null;
    const w = st.players[st.winner];
    return { winners: [{ id: w.id, name: w.name }], detail: st.to ? `${w.score} points` : 'first out of cards',
      ranking: Scoreboard.place(this.game.standings(), r => r.v).map(r => ({ id: r.id, name: r.name, place: r.place, detail: r.detail })) };
  }
  act(id, a) {
    const pi = this.seatOf(id); if (pi < 0 || !a) return;
    if (a.type === 'call') { this.game.call(pi); return; }
    if (a.type === 'catch') { this.game.grab(pi); return; }
    if (a.type === 'next') { this.game.nextRound(); return; }
    const p = this.pending; if (!p || p.pi !== pi) return;
    const v = { type: String(a.type), card: a.card, colour: a.colour };
    if (this.game.valid(pi, v)) this.resolve(v);
  }
  view(id) {
    const me = this.seatOf(id), now = Date.now(), p = this.pending, mine = !!(p && p.pi === me);
    return {
      kind: 'lastcard', st: LastCardGame.viewFor(this.game.st, me), me, paused: this.paused, held: this.frozen, prompt: mine ? { phase: p.phase } : null,
      you: mine, turnKey: this.turnKey, timerSeq: this.timerSeq, timerTotal: this.timerTotal, turnRemaining: this.until ? Math.max(0, this.until - now) : null,
    };
  }
}
