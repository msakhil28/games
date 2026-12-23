// Online Mafia: the room host runs the game and sends every phone only what its player may know (MafiaGame.viewFor).
// The host's own screen gets the same filtered view as everyone else's.
class MafiaRoomEngine {
  constructor(room) {
    this.room = room; this.kind = 'mafia'; this.turnKey = 0; this.timerSeq = 0;
    const s = room.settings;
    this.game = new MafiaGame({
      players: room.members.slice(0, MAFIA.MAX).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })),
      mafia: s.mfMafia || 0, detective: s.mfDet !== false, doctor: s.mfDoc !== false, jester: s.mfJest === true, reveal: s.mfReveal !== false, talk: s.mfTalk || 120, night: s.mfNight || 30,
    }, this.io());
  }
  io() {
    return {
      update: () => this.room.update(),
      // everything sent here goes to everyone, so it may only ever carry public events; the winners are public once the game is over
      fx: name => { const g = this.game; this.room.event({ t: 'fx', name, who: name === 'winner' ? g.winners().map(i => g.st.players[i].id) : null }); },
    };
  }
  get paused() { return this.game.st.paused; }
  set paused(v) { this.game.setPaused(!!v); }
  seatOf(id) { return this.game.st.players.findIndex(p => p.id === id); }
  here() { this.game.st.players.forEach(p => { const m = this.room.member(p.id); p.away = p.kind === 'human' && (!m || !m.online); }); }
  start() { this.here(); this.game.run(); }
  snapshot() { return { st: this.game.st }; }
  restoreSnapshot(s) { this.game = MafiaGame.restore(s.st, this.game.io); }
  stop() { this.game.stop(); }
  presence(id) { const pi = this.seatOf(id), m = this.room.member(id); if (pi >= 0 && m && !m.bot) this.game.setAway(pi, !m.online); }
  left(id) { const pi = this.seatOf(id); if (pi >= 0) this.game.forfeit(pi); }
  act(id, a) {
    if (a.type === 'next' || a.type === 'more') { if (id === this.room.me.id && !this.game.st.paused) a.type === 'next' ? this.game.skip() : this.game.extend(); return; }
    const pi = this.seatOf(id); if (pi >= 0 && this.game.P(pi).kind === 'human') this.game.act(pi, a);
  }
  // nobody signals anything at night, and the dead and the watchers never do: their emotes go nowhere
  hushed(id) { const st = this.game.st, p = st.players[this.seatOf(id)]; return !st.over && (st.phase === 'night' || !p || !p.alive); }
  result() {
    const st = this.game.st; if (!st.over) return null;
    const won = this.game.winners(), row = i => { const p = st.players[i], w = won.includes(i); return { id: p.id, name: p.name, place: w ? 1 : 2, team: w ? 'w' : 'l', detail: MAFIA.ROLES[p.role].name + (p.alive ? '' : ' · out') }; };
    return { winners: won.map(i => ({ id: st.players[i].id, name: st.players[i].name })), title: MafiaGame.WON[st.winner] + '!', detail: `won as ${{ town: 'the town', mafia: 'the Mafia', jester: 'the Jester' }[st.winner]}`,
      ranking: [...won, ...st.players.map((_, i) => i).filter(i => !won.includes(i))].map(row) };
  }
  view(id) {
    const me = this.seatOf(id), st = this.game.st, v = MafiaGame.viewFor(st, me), alive = !!v.mine && v.mine.alive && !st.over && !st.paused;
    // "your turn" is the same for every living player, whatever their role
    return { kind: 'mafia', st: v, me, paused: st.paused, you: alive && ((st.phase === 'night' && !v.mine.done) || (st.phase === 'vote' && st.vote[me] === null)), turnKey: st.seq, timerSeq: st.seq, timerTotal: 0, turnRemaining: null };
  }
}
