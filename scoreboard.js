// The family scoreboard: placement points for every finished board game, kept on the host's device.
//
// Points per finished game (see pointsFor): 1st = 3, 2nd = 2, 3rd = 1, anything lower = 0.
// A two-sided game (2 players, or 2 teams) is simply 1st = 3 and 2nd = 1 — the loser still gets a point for playing.
// Tied places share the same points. In a team game every teammate gets the team's placement.
// Besides points we keep a win count (1st place) and the number of games played.
// Entries are keyed by the player's NAME (client ids change from visit to visit), computer players are never kept,
// and the list is capped so storage can't grow without bound.
const Scoreboard = (() => {
  const KEY = 'cardroom.scoreboard.v1';
  const CAP = 40;
  const norm = n => String(n || '').replace(/🤖/g, '').trim().toLowerCase();

  // competitors = number of players (or teams, for team games) in the game
  function pointsFor(place, competitors) {
    if (place === 1) return 3;
    if (place === 2) return competitors <= 2 ? 1 : 2;
    if (place === 3 && competitors >= 3) return 1;
    return 0;
  }

  // Give places to items already listed best-first; items that compare equal (same sortKey) share a place.
  // Returns new objects { ...item, place }.
  function place(items, sortKey) {
    let last, p = 0;
    return items.map((it, i) => {
      const k = sortKey(it);
      if (i === 0 || k !== last) p = i + 1;
      last = k;
      return { ...it, place: p };
    });
  }

  const blank = () => ({ v: 1, players: {} });

  function load(storage) {
    try {
      const raw = JSON.parse(storage.getItem(KEY) || 'null');
      if (raw && raw.v === 1 && raw.players && typeof raw.players === 'object') {
        const players = {};
        for (const [k, e] of Object.entries(raw.players).slice(0, CAP)) {
          if (!e || typeof e.name !== 'string') continue;
          players[k] = { name: e.name.slice(0, 16), pts: Math.max(0, +e.pts || 0) | 0, wins: Math.max(0, +e.wins || 0) | 0, games: Math.max(0, +e.games || 0) | 0, at: +e.at || 0 };
        }
        return { v: 1, players };
      }
    } catch { /* corrupt or unavailable storage: start fresh */ }
    return blank();
  }
  function save(board, storage) {
    try { storage.setItem(KEY, JSON.stringify(board)); } catch { /* private mode / full: keep playing in memory */ }
  }

  // ranking: [{ id, name, place, team?, bot? }]; returns { [name]: pointsGained } for the people who were scored
  function award(board, ranking, now = Date.now()) {
    const comps = new Set(ranking.map(r => r.team ?? r.id)).size;
    const gained = {};
    for (const r of ranking) {
      if (r.bot || /🤖/.test(r.name)) continue;
      const key = norm(r.name); if (!key) continue;
      const e = board.players[key] ||= { name: r.name, pts: 0, wins: 0, games: 0, at: now };
      const pts = pointsFor(r.place, comps);
      e.name = r.name; e.pts += pts; e.games++; e.at = now;
      if (r.place === 1) e.wins++;
      gained[r.name] = pts;
    }
    const keys = Object.keys(board.players);
    if (keys.length > CAP) keys.sort((a, b) => board.players[a].at - board.players[b].at).slice(0, keys.length - CAP).forEach(k => delete board.players[k]);
    return gained;
  }

  function view(board, limit = 8) {
    return Object.values(board.players)
      .sort((a, b) => b.pts - a.pts || b.wins - a.wins || a.games - b.games || a.name.localeCompare(b.name))
      .slice(0, limit).map(e => ({ name: e.name, pts: e.pts, wins: e.wins, games: e.games }));
  }

  return { KEY, CAP, pointsFor, place, load, save, award, view, blank, norm };
})();
