// The room host: runs on the device that created the room. It is the single source of truth —
// it owns the member list, the chips, the room settings and the game engine, and it sends every
// member a personalised view (so nobody receives the other players' hidden cards).
const BOT_NAMES = ['Ace 🤖', 'Bella 🤖', 'Cruz 🤖', 'Dex 🤖', 'Echo 🤖', 'Faye 🤖', 'Gus 🤖', 'Hana 🤖', 'Ivan 🤖', 'Jade 🤖', 'Kito 🤖', 'Lena 🤖', 'Milo 🤖', 'Nora 🤖', 'Omar 🤖', 'Pia 🤖', 'Quinn 🤖', 'Ravi 🤖', 'Sana 🤖'];   // 19: enough to fill a 20-seat Tambola room with the host
const EMOTES = ['👍', '😂', '😱', '🔥', '💸', '🤔', '🙈', '🎉', '👉', '⏰', '👀', '😴'];   // 👉 poke · ⏰ hurry up · 👀 watching · 😴 waiting…
const EMOTE_LABELS = { '👍': 'Thumbs up', '😂': 'Laughing', '😱': 'Shocked', '🔥': 'On fire', '💸': 'Money', '🤔': 'Thinking', '🙈': 'Oops', '🎉': 'Celebrate', '👉': 'Poke', '⏰': 'Hurry up', '👀': 'Watching', '😴': 'Waiting' };   // accessible names for the emote buttons
const NUDGE_EMOTES = ['👉', '⏰', '👀', '😴'];   // shown with a little wobble so people notice them
const MAX_MEMBERS = 8;   // the usual room size; a game with a bigger limit in GAME_LIMITS (Tambola) lets the room grow to that — see RoomHost.capacity()
const ROOM_PROTO = 1;   // raise this when phones with an older copy of the app can no longer play together with this one
const RECOVERY_MS = 30000;   // how long a restored game waits for its players to come back

// How many players (people + computer players) each game takes. This is the one shared table: the lobby's game
// picker, the Start button and the host's start check all read it. Edit a game's limits here and nowhere else.
// `counts` lists the exact allowed totals when they are not simply min..max (Carrom, Sequence, Air Hockey).
const GAME_LIMITS = {
  poker: { name: 'Poker', min: 2, max: 8 },
  blackjack: { name: 'Blackjack', min: 1, max: 8 },
  ludo: { name: 'Ludo', min: 2, max: 4 },
  megaludo: { name: 'Mega Ludo', min: 2, max: 8 },
  business: { name: 'Business', min: 2, max: 6 },
  catan: { name: 'Settlers', min: 2, max: 6 },
  tambola: { name: 'Tambola', min: 2, max: 20 },
  rummy: { name: 'Rummy', min: 2, max: 6 },
  carrom: { name: 'Carrom', min: 2, max: 4, counts: [2, 4] },
  sequence: { name: 'Sequence', min: 2, max: 6, counts: [2, 3, 4, 6] },
  airhockey: { name: 'Air Hockey', min: 2, max: 4, counts: [2, 4] },
  foosball: { name: 'Foosball', min: 2, max: 4, counts: [2, 4] },
  lastcard: { name: 'Last Card', min: 2, max: 8 },
  pool: { name: '8-Ball Pool', min: 2, max: 4, counts: [2, 4] },
  mafia: { name: 'Mafia', min: 5, max: 12 },
};
// Does a game fit n players? -> { ok, range: '2–8', need: 'Needs 2 or 4 players', reason: 'Needs 2 or 4 players – you have 3' }
function gameFit(game, n) {
  const L = GAME_LIMITS[game];
  if (!L) return { ok: true, range: '', need: '', reason: '' };
  const list = L.counts || null;
  const ok = list ? list.includes(n) : n >= L.min && n <= L.max;
  const orList = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' or ' + a[a.length - 1] : String(a[0]);
  const contiguous = list && list.every((v, i) => i === 0 || v === list[i - 1] + 1);
  const range = list && !contiguous ? orList(list) : L.min === (list ? list[list.length - 1] : L.max) ? String(L.min) : `${L.min}–${list ? list[list.length - 1] : L.max}`;
  const you = `you have ${n}`;
  const need = list && !contiguous ? `Needs ${orList(list)} players` : n > (list ? list[list.length - 1] : L.max) ? `Takes up to ${list ? list[list.length - 1] : L.max} players` : `Needs at least ${L.min} players`;
  return { ok, range, need, reason: ok ? '' : `${need} – ${you}` };
}

class RoomHost {
  constructor(me, onLocalView, resume) {
    this.me = me;
    this.onLocalView = onLocalView;
    this.onLocalEvent = () => {};
    this.settings = { game: 'poker', startChips: 1000, bb: 20, bots: 0, timer: 0, blindsUp: false, handPause: 8, minBet: 10, bizCash: 15000, bizRounds: 0, ludoKill: false, megaKill: false, megaTokens: 4, tamTickets: 1, tamSpeed: 5, rumDeals: 1, carLevel: 1, seqTeams: 2, ahLevel: 1, ahGoals: 7, fbLevel: 1, fbTo: 5, lcLevel: 1, lcTo: 0, lcStack: false, lcUntil: false, poolLevel: 1, mfMafia: 0, mfDet: true, mfDoc: true, mfJest: false, mfReveal: true, mfTalk: 120, mfNight: 30 };
    this.members = [{ id: me.id, name: me.name, chips: 1000, buyIn: 1000, online: true, host: true, conn: null, lastSeen: Date.now() }];
    this.phase = 'lobby';
    this.engine = null;
    this.wins = { tally: {}, log: [] };   // who has won what in this room (kept until the room closes)
    this.store = typeof localStorage !== 'undefined' ? localStorage : { getItem: () => null, setItem() {} };
    this.board = Scoreboard.load(this.store);   // the family scoreboard (placement points), kept on this device between rooms
    this.result = null;                         // the finished board game currently on show (standings for the game-over sheet)
    this.resultSeq = 0;
    this.joining = [];                          // friends whose phones are still connecting, see attempt()
    this.ready = new Set();                     // guests who tapped "ready for another round"
    this.sessionHands = 0;                      // Poker / Blackjack hands finished in this session
    this.code = null;
    this.voice = new Voice.VoiceRoster();   // who is in voice chat; the host also relays their WebRTC signalling
    if (resume) this.restore(resume);
    this.syncBots();
  }

  // The host reloaded (an app update, say): bring the room back as a lobby with the same people, chips, settings and wins.
  // Everything needed to bring the room back after the host's page reloads — including the game in progress.
  // Poker / Blackjack: the hand in progress is cancelled and what was staked goes back to each stack (see their snapshot()).
  snapshot() {
    let game = null, refund = {};
    if (this.engine && this.phase !== 'lobby' && typeof this.engine.snapshot === 'function' && !this.engine.game?.st?.over && !this.result) {
      try { const data = this.engine.snapshot(); refund = data.refund || {}; game = { kind: this.phase, data }; } catch (e) { console.error(e); }
    }
    const chips = m => m.chips + (refund[m.id] || 0);
    return { v: 2, at: Date.now(), code: this.code, settings: this.settings, wins: this.wins,
      members: this.members.filter(m => !m.host).map(m => ({ id: m.id, name: m.name, secret: m.secret, chips: chips(m), buyIn: m.buyIn, bot: !!m.bot })),
      hostChips: chips(this.members[0]), hostBuyIn: this.members[0].buyIn, game,
      ledger: Object.fromEntries(Object.entries(this.ledger || {}).map(([id, m]) => [id, { chips: m.chips, buyIn: m.buyIn }])) };
  }
  restore(r) {
    if (!r || (r.v !== 1 && r.v !== 2)) return;
    Object.assign(this.settings, r.settings || {});
    this.wins = r.wins && r.wins.tally && Array.isArray(r.wins.log) ? r.wins : this.wins;
    this.members[0].chips = r.hostChips ?? this.members[0].chips;
    this.members[0].buyIn = r.hostBuyIn ?? this.members[0].chips;
    for (const m of r.members || []) this.members.push(m.bot ? { id: m.id, name: m.name, bot: true, chips: m.chips, buyIn: m.buyIn ?? m.chips, online: true }
      : { id: m.id, name: m.name, secret: m.secret || '', chips: m.chips, buyIn: m.buyIn ?? m.chips, online: false, conn: null, lastSeen: Date.now() });
    this.wantCode = r.code;
    if (r.ledger && typeof r.ledger === 'object') this.ledger = r.ledger;
    const g = r.game;   // a game that was running: rebuild its engine now, and start it once people are back (see open / finishRecovery)
    if (g && g.data && GAME_LIMITS[g.kind] && typeof g.data === 'object') {
      try {
        const engine = this.makeEngine(g.kind);
        engine.restoreSnapshot(JSON.parse(JSON.stringify(g.data)));
        this.phase = g.kind; this.engine = engine;
        this.recovering = { until: 0 };
      } catch (e) { console.error('could not restore the game', e); this.engine = null; this.phase = 'lobby'; this.recovering = null; }
    }
  }
  // After a reload the game waits (up to 30 s) for everyone to reconnect, so nobody is auto-played while they are still coming back.
  armRecovery() {
    if (!this.recovering) return;
    this.recovering.until = Date.now() + RECOVERY_MS;
    clearTimeout(this.recoverTimer);
    this.recoverTimer = setTimeout(() => this.finishRecovery(), RECOVERY_MS);
    if (this.humansBack()) this.finishRecovery();
  }
  humansBack() { return this.members.every(m => m.bot || m.online); }
  finishRecovery() {
    if (!this.recovering) return;
    clearTimeout(this.recoverTimer); this.recovering = null;
    if (!this.engine) return;
    this.engine.start();
    this.toast('Game resumed');
    this.update();
  }

  async open() {
    const r = await Net.host(conn => this.accept(conn), this.wantCode, a => this.attempt(a));
    this.code = r.code;
    this.closeTransport = r.close;
    this.pinger = setInterval(() => this.heartbeat(), 4000);
    this.armRecovery();
    this.update();
    return this.code;
  }

  // someone with the code is on the way in (or couldn't get through): shown in the host's lobby only
  attempt(a) {
    if (a.state === 'connecting') { this.joining = this.joining.filter(x => x.state !== 'failed'); this.joining.push({ id: a.id, state: a.state, detail: '' }); }
    else if (a.state === 'open') this.joining = this.joining.filter(x => x.id !== a.id);
    else {
      const x = this.joining.find(y => y.id === a.id); if (!x) return;
      x.state = 'failed'; x.detail = a.detail || '';
      setTimeout(() => { this.joining = this.joining.filter(y => y !== x); if (!this.closed) this.update(); }, 45000);
    }
    this.update();
  }

  /* ---------- connections ---------- */
  accept(conn) {
    let memberId = null;
    conn.onData(msg => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'hello') { if (!memberId) memberId = this.hello(conn, msg); }   // one identity per connection: a second hello can't switch seats
      else if (memberId) this.handle(memberId, msg);
    });
    conn.onClose(() => {
      const m = this.member(memberId);
      if (m && m.conn === conn) { m.conn = null; m.online = false; this.voice.drop(m.id); this.engine?.presence(m.id); this.update(); }
    });
  }

  hello(conn, msg) {
    const id = String(msg.id || '').slice(0, 40);
    const name = String(msg.name || 'Player').trim().slice(0, 16) || 'Player';
    const theirs = +msg.proto || 1;
    if (theirs !== ROOM_PROTO) {
      conn.send({ t: 'error', code: 'version', msg: theirs < ROOM_PROTO ? 'Your Card Room is an older version than the host’s. Open Settings, tap Update, then join again.' : 'The host’s Card Room is an older version than yours. Ask them to open Settings and tap Update, then join again.' });
      this.toast(`${name} couldn’t join: ${theirs < ROOM_PROTO ? 'their' : 'your'} app needs an update`); setTimeout(() => conn.close(), 200); return null;
    }
    if (!id || id === this.me.id) { conn.send({ t: 'error', code: 'invalid', msg: id ? 'This browser is already the host of that room. To play as someone else, use another device or a private window.' : 'We couldn’t tell who you are, so you weren’t let in. Close the app, open it again and join with the room code.' }); setTimeout(() => conn.close(), 200); return null; }
    if (this.kicked?.has(id)) { conn.send({ t: 'kicked' }); setTimeout(() => conn.close(), 200); return null; }
    let m = this.member(id);
    // Seats belong to whoever holds the secret their phone made up when it first joined: knowing a member's id (everyone is sent
    // the list) is not enough to take their seat, and computer players can't be claimed at all.
    const secret = String(msg.secret || '').slice(0, 64);
    if ((m && m.bot) || /^bot-/.test(id) || (m && m.secret && m.secret !== secret)) {
      conn.send({ t: 'error', code: 'invalid', msg: 'That seat belongs to someone else, so you weren’t let in. If it is yours, close the app and open it again.' }); setTimeout(() => conn.close(), 200); return null;
    }
    if (!m) {
      if (this.members.length >= this.capacity() && !this.removeOneBot()) {
        conn.send({ t: 'error', code: 'full', msg: `Room ${this.code} is full (${this.capacity()} players). Ask the host to remove someone, then try joining again.` }); setTimeout(() => conn.close(), 200); return null;
      }
      const old = this.ledger?.[id];   // back after leaving: same stack as when they left
      m = { id, name: this.uniqueName(name, id), secret, chips: old ? old.chips : this.settings.startChips, buyIn: old ? (old.buyIn ?? old.chips) : this.settings.startChips, online: true, conn, lastSeen: Date.now() };
      if (old) delete this.ledger[id];
      this.members.push(m);
      this.toast(`${name} joined`);
      this.chipLog(old ? `💰 ${name} is back with ${Store.fmt(m.chips)}` : `💰 ${name} bought in with ${Store.fmt(m.chips)}`);
    } else {
      if (m.conn && m.conn !== conn) m.conn.close();
      if (!m.online) this.toast(`${name} is back`);
    }
    if (!m.secret) m.secret = secret;   // a seat restored after the host reloaded (or from before secrets existed) adopts the first phone to claim it
    Object.assign(m, { name: this.uniqueName(name, id), conn, online: true, lastSeen: Date.now() });
    conn.send({ t: 'welcome', id, code: this.code, proto: ROOM_PROTO });
    this.engine?.presence(id);
    if (this.recovering && this.humansBack()) setTimeout(() => this.finishRecovery(), 600);   // a moment, so the rejoining phone gets its first view
    this.update();
    return id;
  }

  // two people can't share a name in one room (the scoreboard and the results sheet go by name): the second becomes "Sam 2"
  uniqueName(name, id) {
    const taken = n => this.members.some(m => m.id !== id && m.name.toLowerCase() === n.toLowerCase());
    let n = name, i = 2;
    while (taken(n)) n = name.slice(0, 13) + ' ' + i++;
    return n;
  }

  notifyAway() { for (const m of this.members) { try { m.conn?.send({ t: 'away' }); } catch {} } }

  heartbeat() {
    const now = Date.now();
    for (const m of this.members) {
      if (!m.conn) continue;
      if (now - m.lastSeen > 13000) { const c = m.conn; m.conn = null; m.online = false; c.close(); this.voice.drop(m.id); this.engine?.presence(m.id); this.update(); }
      else m.conn.send({ t: 'ping' });
    }
  }

  /* ---------- messages from members (also used for the host's own actions) ---------- */
  handle(id, msg) {
    const m = this.member(id);
    if (!m) return;
    m.lastSeen = Date.now();
    const isHost = id === this.me.id;
    switch (msg.t) {
      case 'pong': break;
      case 'act': if (this.engine && !this.recovering && msg.a && typeof msg.a === 'object') this.engine.act(id, msg.a); break;
      case 'ready': if (this.result && !m.bot && !isHost) { this.ready.add(id); this.update(); } break;
      case 'emote': { const now = Date.now(); if (EMOTES.includes(msg.e) && !this.engine?.hushed?.(id) && now - (m.lastEmote || 0) > 600) { m.lastEmote = now; this.event({ t: 'emote', from: id, e: msg.e }); } break; }   // at most one every 0.6 s each: no flooding
      case 'leave': this.removeMember(id, `${m.name} left`); break;
      case 'vc': {   // voice chat: roster changes and signalling relay (see voice.js)
        if (m.bot) break;
        const r = this.voice.handle(id, msg);
        r.out.forEach(([to, out]) => this.sendTo(to, out));
        if (r.changed) this.update();
        break;
      }
      default: if (isHost) this.hostCommand(msg);
    }
  }

  hostCommand(msg) {
    switch (msg.t) {
      case 'settings': {
        if (this.phase !== 'lobby') return;
        const s = this.settings, p = msg.patch || {};
        if (['poker', 'blackjack', 'ludo', 'megaludo', 'business', 'catan', 'tambola', 'rummy', 'carrom', 'sequence', 'airhockey', 'foosball', 'lastcard', 'pool', 'mafia'].includes(p.game)) s.game = p.game;
        if (s.game === 'blackjack' && this.members.some(x => x.bot)) { s.bots = 0; this.syncBots(); }   // Blackjack has no computer players
        if ([1, 2, 3].includes(p.tamTickets)) s.tamTickets = p.tamTickets;
        if (p.tamSpeed >= 2 && p.tamSpeed <= 12) s.tamSpeed = p.tamSpeed;
        if ([1, 2, 3, 5].includes(p.rumDeals)) s.rumDeals = p.rumDeals;
        if ([0, 1, 2].includes(p.carLevel)) s.carLevel = p.carLevel;
        if ([2, 3].includes(p.seqTeams)) s.seqTeams = p.seqTeams;
        if ([0, 1, 2].includes(p.ahLevel)) s.ahLevel = p.ahLevel;
        if ([3, 5, 7, 10].includes(p.ahGoals)) s.ahGoals = p.ahGoals;
        if ([0, 1, 2].includes(p.fbLevel)) s.fbLevel = p.fbLevel;
        if ([3, 5, 7, 10].includes(p.fbTo)) s.fbTo = p.fbTo;
        if ([0, 1, 2].includes(p.lcLevel)) s.lcLevel = p.lcLevel;
        if ([0, 200, 500].includes(p.lcTo)) s.lcTo = p.lcTo;
        for (const k of ['lcStack', 'lcUntil']) if (typeof p[k] === 'boolean') s[k] = p[k];
        if ([0, 1, 2].includes(p.poolLevel)) s.poolLevel = p.poolLevel;
        if ([0, 1, 2, 3, 4].includes(p.mfMafia)) s.mfMafia = p.mfMafia;
        if ([60, 120, 180, 300].includes(p.mfTalk)) s.mfTalk = p.mfTalk;
        if ([20, 30, 45, 60].includes(p.mfNight)) s.mfNight = p.mfNight;
        for (const k of ['mfDet', 'mfDoc', 'mfJest', 'mfReveal']) if (typeof p[k] === 'boolean') s[k] = p[k];
        if (p.bizCash > 0) s.bizCash = Math.min(100000, Math.round(p.bizCash));
        if (p.bizRounds >= 0) s.bizRounds = Math.min(100, Math.round(p.bizRounds));
        if (typeof p.ludoKill === 'boolean') s.ludoKill = p.ludoKill;
        if (typeof p.megaKill === 'boolean') s.megaKill = p.megaKill;
        if ([2, 3, 4].includes(p.megaTokens)) s.megaTokens = p.megaTokens;
        if (p.startChips > 0) { s.startChips = Math.min(1e6, Math.round(p.startChips)); this.members.forEach(m => { m.chips = s.startChips; m.buyIn = s.startChips; }); this.chipLog(`💰 Starting chips changed to ${Store.fmt(s.startChips)} — everyone’s stack was reset`); }
        if (p.bb > 0) s.bb = Math.round(p.bb);
        if (p.bots >= 0) { s.bots = Math.min(this.capacity() - 1, Math.round(p.bots)); this.syncBots(); }
        if ([5, 8, 12, 20].includes(p.handPause)) s.handPause = p.handPause;
        if (p.timer >= 0) s.timer = Math.round(p.timer);
        if (typeof p.blindsUp === 'boolean') s.blindsUp = p.blindsUp;
        if (p.minBet > 0) s.minBet = Math.round(p.minBet);
        break;
      }
      case 'start': this.startGame(); break;
      case 'lobby': this.stopGame(); this.toast('Back to the lobby'); break;
      case 'rematch': this.rematch(); break;
      case 'resetboard': this.board = Scoreboard.blank(); Scoreboard.save(this.board, this.store); this.toast('Scoreboard reset'); break;
      case 'pause': if (this.engine) { this.engine.paused = !!msg.on; this.toast(msg.on ? 'Host paused the game' : 'Game resumed'); } break;
      case 'chips': {
        const m = this.member(msg.id);
        const n = Math.round(+msg.amount || 0);
        if (m && n) {
          const before = m.chips; m.chips = Math.max(0, m.chips + n);
          const moved = m.chips - before; m.buyIn = (m.buyIn ?? before) + moved;
          if (moved) this.toast(`${m.name} ${moved > 0 ? 'got' : 'lost'} ${Store.fmt(Math.abs(moved))} ${moved > 0 ? 'from' : 'to'} the host`);   // the amount that really moved
          if (moved) this.chipLog(moved > 0 ? `💰 Host added ${Store.fmt(moved)} for ${m.name} (now ${Store.fmt(m.chips)})` : `💰 Host took ${Store.fmt(-moved)} from ${m.name} (now ${Store.fmt(m.chips)})`);
        }
        break;
      }
      case 'kick': {
        const m = this.member(msg.id);
        if (!m || m.host) return;
        if (!m.bot) { (this.kicked ||= new Set()).add(m.id); m.conn?.send({ t: 'kicked' }); }
        this.removeMember(m.id, `${m.name} was removed`);
        if (m.bot) this.settings.bots = this.members.filter(x => x.bot).length;
        break;
      }
    }
    this.update();
  }

  /* ---------- members ---------- */
  member(id) { return this.members.find(m => m.id === id); }
  // how many people (and computer players) the room takes right now: 8, or more if the chosen game allows it
  capacity() { return Math.max(MAX_MEMBERS, GAME_LIMITS[this.settings.game]?.max || 0); }
  syncBots() {
    if (this.phase !== 'lobby') return;
    let bots = this.members.filter(m => m.bot);
    while (bots.length > this.settings.bots) { const b = bots.pop(); this.members.splice(this.members.indexOf(b), 1); }
    for (const name of BOT_NAMES) {
      if (bots.length >= this.settings.bots || this.members.length >= this.capacity()) break;
      if (bots.some(b => b.name === name)) continue;
      const b = { id: 'bot-' + name, name, bot: true, chips: this.settings.startChips, buyIn: this.settings.startChips, online: true };
      this.members.push(b); bots.push(b);
    }
    this.settings.bots = bots.length;
  }
  removeOneBot() {
    if (this.phase !== 'lobby') return false;
    const b = [...this.members].reverse().find(m => m.bot);
    if (!b) return false;
    this.members.splice(this.members.indexOf(b), 1);
    this.settings.bots--;
    return true;
  }
  removeMember(id, note) {
    const m = this.member(id);
    if (!m || m.host) return;
    this.engine?.left(id);
    if (!m.bot) { (this.ledger ||= {})[id] = m; }   // the member object itself: chips paid out after they left still land on it
    this.members.splice(this.members.indexOf(m), 1);
    this.voice.drop(id);
    if (m.conn) { const c = m.conn; m.conn = null; setTimeout(() => c.close(), 300); }
    this.toast(note);
    this.update();
  }

  /* ---------- game ---------- */
  startGame() {
    if (this.phase !== 'lobby') return;
    const n = this.members.length, g = this.settings.game;
    const NAMES = { poker: 'Poker', blackjack: 'Blackjack', ludo: 'Ludo', megaludo: 'Mega Ludo', business: 'Business', catan: 'Settlers', tambola: 'Tambola', rummy: 'Rummy', carrom: 'Carrom', sequence: 'Sequence', airhockey: 'Air Hockey', foosball: 'Foosball', lastcard: 'Last Card', pool: '8-Ball Pool', mafia: 'Mafia' };
    const fit = gameFit(g, n);
    if (!fit.ok) {   // stays on screen a bit longer than a normal toast so it can be read
      const fix = n < GAME_LIMITS[g].min ? 'Invite a friend or add a computer player.' : 'Remove a player or a computer player.';
      return this.toast(`${NAMES[g]} can’t start yet. ${fit.reason}. ${fix}`, 6000);
    }
    this.phase = g;
    this.result = null; this.ready = new Set(); this.sessionHands = 0;
    this.engine = this.makeEngine(g);
    this.engine.start();
    this.toast(`${NAMES[g]} started — good luck!`);
  }
  makeEngine(g) {
    return g === 'poker' ? new PokerEngine(this) : g === 'blackjack' ? new BlackjackEngine(this) : g === 'ludo' ? new LudoRoomEngine(this) : g === 'megaludo' ? new MegaLudoRoomEngine(this) : g === 'catan' ? new CatanRoomEngine(this) : g === 'tambola' ? new TambolaRoomEngine(this) : g === 'rummy' ? new RummyRoomEngine(this) : g === 'carrom' ? new CarromRoomEngine(this) : g === 'sequence' ? new SequenceRoomEngine(this) : g === 'airhockey' ? new AirHockeyRoomEngine(this) : g === 'foosball' ? new FoosballRoomEngine(this) : g === 'lastcard' ? new LastCardRoomEngine(this) : g === 'pool' ? new PoolRoomEngine(this) : g === 'mafia' ? new MafiaRoomEngine(this) : new BusinessRoomEngine(this);
  }
  // "Play again": the same game, the same settings, everyone who is in the room now (watchers join in)
  rematch() {
    if (this.phase === 'lobby' || !this.engine) return;
    this.stopGame();
    this.startGame();
  }
  stopGame() {
    clearTimeout(this.recoverTimer); this.recovering = null;
    if (!this.engine) return;
    // a Poker / Blackjack session that really got going counts as one finished game: placement by chips
    if (['poker', 'blackjack'].includes(this.phase) && this.sessionHands > 0) {
      const humans = this.members.filter(m => !m.bot).sort((a, b) => b.chips - a.chips);
      const ranking = Scoreboard.place(humans, m => m.chips).map(m => ({ id: m.id, name: m.name, place: m.place, bot: !!m.bot }));
      if (ranking.filter(r => !r.bot).length >= 2) { Scoreboard.award(this.board, ranking); Scoreboard.save(this.board, this.store); }
    }
    this.result = null; this.ready = new Set(); this.sessionHands = 0;
    this.engine.stop();
    this.engine = null;
    this.phase = 'lobby';
    this.syncBots();
  }

  /* ---------- win history ---------- */
  // winners: [{ id, name }]; every winner (all members of a winning team) gets the win
  record(game, winners, detail) {
    if (!winners || !winners.length) return;
    const w = this.wins;
    if (game === 'Poker' || game === 'Blackjack') this.sessionHands++;
    for (const x of winners) { const t = w.tally[x.id] ||= { name: x.name, n: 0 }; t.name = x.name; t.n++; }
    w.log.unshift({ game, names: winners.map(x => x.name), detail: String(detail || '').slice(0, 80), at: Date.now() });
    if (w.log.length > 40) w.log.length = 40;
  }
  checkEnd() {   // board games report one result when the whole game ends
    const e = this.engine;
    if (!e || e.logged || !e.result) return;
    const r = e.result();
    if (!r) return;
    e.logged = true;
    const NAMES = { ludo: 'Ludo', megaludo: 'Mega Ludo', business: 'Business', catan: 'Settlers', tambola: 'Tambola', rummy: 'Rummy', carrom: 'Carrom', sequence: 'Sequence', airhockey: 'Air Hockey', foosball: 'Foosball', lastcard: 'Last Card', pool: '8-Ball Pool', mafia: 'Mafia' };
    const game = NAMES[e.kind] || e.kind;
    this.record(game, r.winners, r.detail);
    const ranking = (r.ranking || (r.winners || []).map(w => ({ id: w.id, name: w.name, place: 1 }))).map(x => ({ ...x, bot: !!(this.member(x.id)?.bot) || /🤖/.test(x.name) }));
    const deltas = r.draw ? {} : Scoreboard.award(this.board, ranking);
    Scoreboard.save(this.board, this.store);
    this.result = { seq: ++this.resultSeq, game, kind: e.kind, winners: r.winners || [], ranking, detail: r.detail || '', draw: !!r.draw, deltas, title: r.title || '' };
    this.ready = new Set();
  }
  winsView() {
    const board = Object.entries(this.wins.tally).map(([id, t]) => ({ id, name: t.name, n: t.n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
    return { board, log: this.wins.log.slice(0, 20), table: Scoreboard.view(this.board) };
  }

  /* ---------- outgoing ---------- */
  viewFor(id) {
    return {
      code: this.code, hostId: this.me.id, you: id, phase: this.phase, settings: this.settings,
      members: this.members.map(m => ({ id: m.id, name: m.name, chips: m.chips, buyIn: m.buyIn ?? m.chips, online: m.online, bot: !!m.bot, host: !!m.host })),
      game: this.engine ? this.engine.view(id) : null,
      recovering: this.recovering && this.recovering.until ? { until: this.recovering.until, waiting: this.members.filter(m => !m.bot && !m.online).map(m => m.name) } : null,
      over: this.result ? { ...this.result, ready: [...this.ready].filter(x => this.member(x)) } : null,
      watching: this.engine && this.engine.seatOf ? this.members.filter(m => this.engine.seatOf(m.id) < 0).map(m => m.id) : [],
      voice: this.voice.view(),
      wins: this.winsView(),
    };
  }
  update() { // coalesce many changes into one broadcast
    if (this.closed) return;
    this.checkEnd();
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      if (this.closed) return;
      for (const m of this.members) if (m.conn) m.conn.send({ t: 'state', s: this.viewFor(m.id) });
      this.onLocalView(this.viewFor(this.me.id));
    });
  }
  event(e) {
    for (const m of this.members) if (m.conn) m.conn.send(e);
    this.onLocalEvent(e);
  }
  // Money going into (or out of) a stack in Poker / Blackjack is written into that game's log too, so the table can see every buy-in.
  chipLog(text) { const e = this.engine; if (e && typeof e.note === 'function') e.note(text); }
  toast(text, ms) { this.event(ms ? { t: 'toast', text, ms } : { t: 'toast', text }); }
  sendTo(id, msg) {
    if (id === this.me.id) this.onLocalEvent(msg);
    else this.member(id)?.conn?.send(msg);
  }

  close() {
    this.closed = true;
    this.engine?.stop();
    clearInterval(this.pinger);
    for (const m of this.members) if (m.conn) m.conn.send({ t: 'closed' });
    setTimeout(() => { this.members.forEach(m => m.conn?.close()); this.closeTransport?.(); }, 300);
  }
}
