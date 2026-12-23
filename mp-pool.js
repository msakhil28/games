// Online 8-Ball Pool: one player shoots at a time. The host works out each shot and sends "these balls, this push" to every phone,
// which rolls it out with the same physics; the table that follows in the room state is what counts.
class PoolRoomEngine extends BoardRoomEngine {
  constructor(room) {
    super(room, 'pool');
    this.game = new PoolGame({ players: room.members.slice(0, 4).map(m => ({ id: m.id, name: m.name, kind: m.bot ? 'cpu' : 'human' })), level: room.settings.poolLevel ?? 1 }, this.io());
  }
  io() {
    return {
      ...super.io(),
      shot: info => this.room.event({ t: 'shot', info }),
      fx: (name, pi) => { const st = this.game.st; this.room.event({ t: 'fx', name, who: st.players.filter(q => q.team === st.players[pi].team).map(q => q.id) }); },
    };
  }
  auto(p) { return this.game.auto(p.pi); }
  result() {
    const st = this.game.st; if (!st.over || st.winner < 0) return null;
    const row = (q, place) => ({ id: q.id, name: q.name, place, team: q.team, detail: place === 1 ? 'won the table' : `${st.left} ball${st.left === 1 ? '' : 's'} left` });
    const ws = st.players.filter(q => q.team === st.winner), ls = st.players.filter(q => q.team !== st.winner);
    return { winners: ws.map(q => ({ id: q.id, name: q.name })), detail: `${st.left} ball${st.left === 1 ? '' : 's'} left on the table`, ranking: [...ws.map(q => row(q, 1)), ...ls.map(q => row(q, 2))] };
  }
  act(id, a) {
    const p = this.pending, pi = this.seatOf(id); if (!p || p.pi !== pi || !a) return;
    if (a.type === 'aim' && [a.a, a.p, a.x, a.y].every(Number.isFinite)) {   // the others see where this player is aiming
      const now = Date.now(); if (now - (this.aimed || 0) < 80) return; this.aimed = now;
      this.room.event({ t: 'shot', info: { who: pi, aim: { a: a.a, p: a.p, x: a.x, y: a.y } } }); return;
    }
    if (a.type === 'shoot') { const s = this.game.clean(a); if (s) this.resolve(s); }
  }
}
