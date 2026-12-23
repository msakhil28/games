// Mafia — a social deduction game where the phones are the narrator. 5–12 players.
//   MafiaGame   : the rules engine. Runs on this phone, or on the room host for online play. Its state holds EVERY secret.
//   MafiaBrain  : computer players. They are only ever given viewFor(their seat), so they can't know more than a person would.
//   MafiaView   : draws one player's view. It is only ever given a view, never the engine's state.
//   Mafia       : the single-phone screen — alone against computers, or pass-the-phone for people in the same room
//
// PRIVACY: MafiaGame.viewFor(st, me) is the one place that decides what a player may know. Nothing else may leave the engine:
// st.msg, st.log and the sound events are public, and must never mention a living player's role or a night choice.
// The dead see exactly what the living town sees (not the roles), so they have nothing to give away.
const MAFIA = {
  MIN: 5, MAX: 12, SKIP: -1,
  ROLES: {
    mafia: { name: 'Mafia', icon: '🔪', side: 'mafia', what: 'At night, choose with your partners who to remove. By day, blend in.' },
    detective: { name: 'Detective', icon: '🔍', side: 'town', what: 'Each night, check one player. In the morning you learn if they are Mafia.' },
    doctor: { name: 'Doctor', icon: '💊', side: 'town', what: 'Each night, protect one player. You may choose yourself, but nobody twice in a row.' },
    villager: { name: 'Villager', icon: '🧑‍🌾', side: 'town', what: 'You have no night power. Watch, talk and vote the Mafia out.' },
    jester: { name: 'Jester', icon: '🃏', side: 'jester', what: 'You win alone if the others vote you out by day, even on day 1. Being removed at night does not count. Look guilty, but not too guilty.' },
  },
  // seconds
  ROLE_TIME: 40, DAWN: 9, VERDICT: 8, VOTE: 60, GRACE: 4, QUIET: 6,
  maxMafia: n => Math.max(1, Math.min(4, Math.floor(n / 3))),
  autoMafia: (n, jester) => (n < 8 ? 1 : n < (jester ? 11 : 10) ? 2 : 3),
  setup(n, o = {}) {   // the roles in play for n players: public knowledge
    const mafia = o.mafia > 0 ? Math.min(o.mafia, MAFIA.maxMafia(n)) : MAFIA.autoMafia(n, o.jester), roles = Array(mafia).fill('mafia');
    if (o.detective !== false) roles.push('detective');
    if (o.doctor !== false) roles.push('doctor');
    if (o.jester) roles.push('jester');
    while (roles.length < n) roles.push('villager');
    return roles;
  },
};

/* ======================================================================================= */
/*  Engine                                                                                 */
/* ======================================================================================= */
// io: { update(), fx(name) }   phases: roles → night → dawn → talk → vote → verdict → night … → over
// pass: true = one shared phone. No clocks except the discussion's, everyone takes their private turn, and the vote is a show of hands.
class MafiaGame {
  constructor({ players, mafia = 0, detective = true, doctor = true, jester = false, reveal = true, talk = 120, night = 30, pass = false }, io, rnd = Math.random) {
    const n = players.length, roles = MAFIA.setup(n, { mafia, detective, doctor, jester });
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [roles[i], roles[j]] = [roles[j], roles[i]]; }
    this.st = {
      v: 1, players: players.map((p, i) => ({ id: p.id || 'p' + i, name: p.name, kind: p.kind, role: roles[i], alive: true, away: false })),
      opts: { mafia: roles.filter(r => r === 'mafia').length, detective: roles.includes('detective'), doctor: roles.includes('doctor'), jester: roles.includes('jester'), reveal: reveal !== false, talk, night, pass: !!pass },
      phase: 'roles', day: 0, seq: 0, left: 0, spent: 0, paused: false, over: false, winner: '',
      pick: [], done: [], passed: [], vote: [], says: [], checks: [], saved: -1, hist: [], story: [], died: null, out: null, msg: '', log: [],
    };
    this.setup(io, rnd);
    this.go('roles', MAFIA.ROLE_TIME);
    this.say(`${n} players: ${MafiaGame.mix(this.st.opts, n)}`);
  }
  static mix(o, n) {
    const plain = n - o.mafia - !!o.detective - !!o.doctor - !!o.jester;
    return [`${o.mafia} Mafia`, o.detective && '1 Detective', o.doctor && '1 Doctor', o.jester && '1 Jester', plain && `${plain} Villager${plain > 1 ? 's' : ''}`].filter(Boolean).join(', ');
  }
  static restore(st, io, rnd = Math.random) { const g = Object.create(MafiaGame.prototype); g.st = st; g.setup(io, rnd); st.paused = false; g.plan(); return g; }
  setup(io, rnd) { this.io = io; this.rnd = rnd; this.timer = null; this.at = 0; this.brains = {}; this.due = []; }
  get n() { return this.st.players.length; }
  P(i) { return this.st.players[i]; }
  living(f) { const o = []; this.st.players.forEach((p, i) => { if (p.alive && (!f || f(p, i))) o.push(i); }); return o; }
  // people we wait for: alive, and here. Someone whose phone dropped never holds the others up.
  waiting(list) { const st = this.st; return this.living((p, i) => !list[i] && !(p.kind === 'human' && p.away)); }
  say(text) { this.st.msg = text; GameLog.add(this.st, text); }

  /* ---------- the clock ---------- */
  run() { clearInterval(this.timer); this.at = Date.now(); this.timer = setInterval(() => { const t = Date.now(), d = t - this.at; this.at = t; this.tick(Math.max(0, Math.min(1500, d))); }, 200); this.io.update(); }
  stop() { clearInterval(this.timer); this.timer = null; }
  setPaused(on) { if (this.st.over || this.st.paused === on) return; this.st.paused = on; this.st.seq++; this.io.update(); }
  timed() { const st = this.st; return !st.opts.pass || st.phase === 'talk'; }
  tick(ms) {
    const st = this.st; if (st.over || st.paused || this.io.hold?.()) return;
    st.spent += ms;
    const seq = st.seq;
    for (const d of [...this.due]) if (d.at <= st.spent && this.due.includes(d)) { this.due.splice(this.due.indexOf(d), 1); this.bot(d.pi, d.what); if (st.seq !== seq || st.over) return; }
    if (this.timed()) { st.left = Math.max(0, st.left - ms); if (st.left <= 0) return this.timeUp(); }
    this.settle();
  }
  go(phase, secs) {
    const st = this.st; st.phase = phase; st.left = Math.round(secs * 1000); st.spent = 0; st.seq++;
    st.pick = this.blank(null); st.done = this.blank(false); st.passed = this.blank(false); st.vote = this.blank(null);
    this.plan();
  }
  blank(v) { return this.st ? this.st.players.map(() => v) : []; }
  // when each computer player will act. The delays don't depend on the role, so timing gives nothing away.
  plan() {
    const st = this.st, soon = (a, b) => st.spent + (a + this.rnd() * (b - a)) * 1000; this.due = [];
    this.living(p => p.kind === 'cpu').forEach(pi => {
      if (st.phase === 'talk') { this.due.push({ pi, at: soon(1.5, 11), what: 'say' }); }
      else if (st.phase === 'vote') this.due.push({ pi, at: soon(2, 12), what: 'vote' });
      else if (st.phase === 'night' || st.phase === 'roles') this.due.push({ pi, at: soon(1.5, 7), what: st.phase });
    });
  }

  /* ---------- moving on ---------- */
  // Everyone is done: the night still lasts a few seconds, so a quick last tap says nothing about who made it.
  settle() {
    const st = this.st;
    if (st.phase === 'roles' && !this.waiting(st.done).length) return this.startNight();
    if (st.phase === 'night') {
      if (st.opts.pass ? !this.waiting(st.passed).length : st.spent >= MAFIA.QUIET * 1000 && !this.waiting(st.done).length) return this.endNight();
    }
    if (st.phase === 'talk' && !st.opts.pass && !this.living((p, i) => p.kind === 'human' && !p.away && !st.done[i]).length && (st.spent > 12000 || this.living(p => p.kind === 'human' && !p.away).length)) return this.startVote();
    if (st.phase === 'vote' && !st.opts.pass && st.left > MAFIA.GRACE * 1000 && !this.waiting(st.vote.map(v => v !== null)).length) { st.left = MAFIA.GRACE * 1000; st.seq++; this.io.update(); }   // all in: a last moment to change your mind
  }
  timeUp() {
    const st = this.st;
    if (st.phase === 'roles') this.startNight();
    else if (st.phase === 'night') this.endNight();
    else if (st.phase === 'dawn') this.after(() => { this.go('talk', st.opts.talk); this.say(`Day ${st.day}. Talk it over`); this.io.update(); });
    else if (st.phase === 'talk') this.startVote();
    else if (st.phase === 'vote') this.endVote();
    else if (st.phase === 'verdict') this.after(() => this.startNight());
  }
  after(next) { const w = this.verdict(); if (w) this.finish(w); else next(); }
  // the host's "Continue": close a public phase early. Never the night, and never while people are still reading their role.
  skip() { const st = this.st; if (st.over || !['dawn', 'talk', 'vote', 'verdict'].includes(st.phase) || (st.opts.pass && st.phase === 'vote')) return false; this.timeUp(); return true; }
  extend(s = 60) { const st = this.st; if (st.over || st.phase !== 'talk') return false; st.left = Math.min(900000, st.left + s * 1000); st.seq++; this.say(`Discussion extended by ${s} seconds`); this.io.update(); return true; }

  startNight() { const st = this.st; st.day++; st.died = st.out = null; this.go('night', st.opts.night); this.say(`Night ${st.day}. The town goes to sleep`); this.io.fx('mfnight'); this.io.update(); }
  mostPicked(list, picks) {   // the most chosen; a tie is settled by chance
    const c = {}; list.forEach(i => { if (picks[i] >= 0 && picks[i] !== null) c[picks[i]] = (c[picks[i]] || 0) + 1; });
    const top = Math.max(0, ...Object.values(c)), best = Object.keys(c).filter(k => c[k] === top).map(Number);
    return best.length ? best[Math.floor(this.rnd() * best.length)] : -1;
  }
  endNight() {
    const st = this.st, by = r => this.living(p => p.role === r), night = { night: st.day, picks: {}, victim: -1, save: null, check: null, died: -1 };
    const gang = by('mafia'), [doc] = by('doctor'), [det] = by('detective');
    gang.forEach(i => { if (st.pick[i] !== null) night.picks[i] = st.pick[i]; });
    let v = this.mostPicked(gang, st.pick);
    if (v < 0 && gang.length) { const t = this.living(p => p.role !== 'mafia'); v = t[Math.floor(this.rnd() * t.length)]; night.asleep = true; }   // nobody in the Mafia chose in time: chance chooses
    night.victim = v;
    st.saved = -1;
    if (doc !== undefined && st.pick[doc] !== null) { st.saved = st.pick[doc]; night.save = { by: doc, t: st.saved }; }
    if (det !== undefined && st.pick[det] !== null) { const t = st.pick[det], c = { night: st.day, t, mafia: this.P(t).role === 'mafia' }; if (!st.checks.some(x => x.night === st.day)) st.checks.push(c); night.check = { by: det, ...c }; }
    if (v >= 0 && v !== st.saved) { night.died = v; this.P(v).alive = false; }
    st.story.push(night); st.died = night.died;
    st.hist.push({ d: st.day, died: night.died });
    this.go('dawn', MAFIA.DAWN);
    this.say(night.died >= 0 ? `Morning ${st.day}. ${this.P(v).name} did not survive the night${this.was(v)}` : `Morning ${st.day}. Everyone survived the night`);
    this.io.fx(night.died >= 0 ? 'mfdeath' : 'mfdawn'); this.io.update();
  }
  was(i) { return this.st.opts.reveal ? `. ${this.P(i).name === 'You' ? 'You' : 'They'} were ${MafiaGame.aRole(this.P(i).role)}` : ''; }
  static aRole(r) { return r === 'mafia' ? 'Mafia' : `the ${MAFIA.ROLES[r].name}`.replace('the Villager', 'a Villager'); }
  startVote() {
    const st = this.st;
    for (const d of this.due.filter(d => d.what === 'say')) this.bot(d.pi, 'say');   // anyone who still had something to say
    this.go('vote', MAFIA.VOTE); this.say('Time to vote'); this.io.fx('mfvote'); this.io.update();
  }
  endVote(shown) {   // shown: pass-the-phone, where the table counted a show of hands
    const st = this.st, votes = [...st.vote]; let out = -1, tie = false;
    if (shown !== undefined) out = shown;
    else {
      const c = this.living().map(i => votes.filter(v => v === i).length), top = Math.max(0, ...c), lead = this.living().filter((_, k) => c[k] === top), skip = votes.filter(v => v === MAFIA.SKIP).length;
      if (top > 0 && lead.length === 1 && top > skip) out = lead[0]; else tie = top > 0 && lead.length > 1 && top >= skip;
    }
    st.hist.push({ d: st.day, votes: st.opts.pass ? [] : votes, out }); st.story.push({ day: st.day, votes: st.opts.pass ? [] : votes, out, tie });
    if (out >= 0) this.P(out).alive = false;
    st.out = out;
    this.go('verdict', MAFIA.VERDICT);
    this.say(out >= 0 ? `${this.P(out).name} ${this.P(out).name === 'You' ? 'were' : 'was'} voted out${this.was(out)}` : tie ? 'The vote was tied. Nobody goes' : 'The town chose nobody');
    this.io.fx(out >= 0 ? 'mfout' : 'mfdawn'); this.io.update();
  }
  verdict() {   // has anyone won? Worked out only when the announcement is over, so the announcement itself gives nothing away
    const st = this.st; if (st.phase === 'verdict' && st.out >= 0 && this.P(st.out).role === 'jester') return 'jester';
    const m = this.living(p => p.role === 'mafia').length, rest = this.living().length - m;
    return !m ? 'town' : m >= rest ? 'mafia' : '';
  }
  static WON = { town: 'The town wins', mafia: 'The Mafia wins', jester: 'The Jester wins' };
  finish(w) {
    const st = this.st; st.phase = 'over'; st.over = true; st.winner = w; st.left = 0; st.seq++; this.due = [];
    const names = this.winners().map(i => this.P(i).name);
    this.say(`${MafiaGame.WON[w]}! ${w === 'jester' ? names[0] + ' wanted to be voted out' : w === 'town' ? 'Every Mafia member is gone' : `${names.join(' & ')} took over the town`}`);
    this.io.fx('winner'); this.io.update();
  }
  winners() { const st = this.st, o = []; st.players.forEach((p, i) => { if (MAFIA.ROLES[p.role].side === st.winner) o.push(i); }); return o; }

  /* ---------- what a player does ---------- */
  static targets(st, pi) {   // who this player may choose at night. Everyone gets the same kind of screen, Villagers included
    const me = st.players[pi]; if (!me || !me.alive) return [];
    return st.players.map((p, i) => i).filter(i => st.players[i].alive && (me.role === 'mafia' ? st.players[i].role !== 'mafia' : me.role === 'doctor' ? i !== st.saved : i !== pi));
  }
  act(pi, a) {
    const st = this.st, p = this.P(pi); if (!p || !a || st.over || st.paused || !p.alive) return false;
    const t = Number.isInteger(a.t) ? a.t : null, ph = st.phase;
    if (a.type === 'ready' && ph === 'roles') { if (st.done[pi]) return false; st.done[pi] = true; }
    else if (a.type === 'pick' && ph === 'night') {
      if (!MafiaGame.targets(st, pi).includes(t) || (st.opts.pass && st.done[pi])) return false;
      st.pick[pi] = t; st.done[pi] = false;
    } else if (a.type === 'done' && ph === 'night') {
      if (st.pick[pi] === null || st.done[pi]) return false; st.done[pi] = true;
      if (st.opts.pass && p.role === 'detective') { const x = st.pick[pi]; st.checks.push({ night: st.day, t: x, mafia: this.P(x).role === 'mafia' }); }   // one phone: they must read it before passing on
    } else if (a.type === 'passed' && ph === 'night' && st.opts.pass) { if (!st.done[pi]) return false; st.passed[pi] = true; }
    else if (a.type === 'ready' && ph === 'talk' && !st.opts.pass) { if (st.done[pi]) return false; st.done[pi] = true; }
    else if (a.type === 'vote' && ph === 'vote' && !st.opts.pass) { if (t !== MAFIA.SKIP && (t === pi || !this.P(t)?.alive)) return false; if (st.vote[pi] === t) return false; st.vote[pi] = t; }
    else if (a.type === 'say' && (ph === 'talk' || ph === 'vote') && !st.opts.pass) {
      if (!['sus', 'trust', 'det'].includes(a.k) || t === pi || !this.P(t)?.alive) return false;
      const mine = st.says.filter(s => s.d === st.day && s.p === pi); if (mine.length >= 4 || mine.some(s => s.t === t && s.k === a.k)) return false;
      st.says.push({ d: st.day, p: pi, k: a.k, t }); GameLog.add(st, MafiaView.sayText(st.players, st.says[st.says.length - 1]));
    } else return false;
    this.settle(); this.io.update(); return true;
  }
  handsVote(t) { const st = this.st; if (st.over || !st.opts.pass || st.phase !== 'vote' || (t !== MAFIA.SKIP && !this.P(t)?.alive)) return false; this.endVote(t); return true; }
  setAway(pi, on) { const p = this.P(pi); if (!p) return; if (!on && p.left) { p.left = false; p.kind = 'human'; GameLog.add(this.st, `${p.name} is back`); this.due = this.due.filter(d => d.pi !== pi); } else if (p.away === on) return; p.away = on; this.io.update(); }
  forfeit(pi) {   // left for good: a computer plays on with the same secret role, so leaving gives nothing away
    const p = this.P(pi); if (!p || p.kind !== 'human') return;
    p.kind = 'cpu'; p.left = true; p.away = false; if (!this.st.over) GameLog.add(this.st, `${p.name} left. A computer plays on`);
    const st = this.st, what = { talk: 'say', vote: 'vote', night: 'night', roles: 'roles' }[st.phase]; if (p.alive && what) this.due.push({ pi, at: st.spent + (1.5 + this.rnd() * 5) * 1000, what });
    this.io.update();
  }
  bot(pi, what) {
    const st = this.st, p = this.P(pi); if (!p.alive || p.kind !== 'cpu') return;
    if (what === 'roles') return this.act(pi, { type: 'ready' });
    const v = MafiaGame.viewFor(st, pi), b = this.brains[pi] ||= MafiaBrain.make(this.n, this.rnd);
    if (what === 'night') { if (st.pick[pi] === null) this.act(pi, { type: 'pick', t: MafiaBrain.night(v, b, this.rnd) }); this.act(pi, { type: 'done' }); }
    if (what === 'say') { const s = MafiaBrain.say(v, b, this.rnd); if (s) this.act(pi, { type: 'say', ...s }); }
    if (what === 'vote') this.act(pi, { type: 'vote', t: MafiaBrain.vote(v, b, this.rnd) });
  }

  /* ---------- what a player may know ---------- */
  static viewFor(st, me) {
    const mine = st.players[me], over = st.over, mafia = !!mine && mine.role === 'mafia', night = st.phase === 'night', open = p => over || (!p.alive && st.opts.reveal);
    const v = {
      phase: st.phase, day: st.day, seq: st.seq, left: st.left, paused: st.paused, opts: st.opts, over, winner: st.winner, msg: st.msg, log: st.log, me,
      players: st.players.map((p, i) => ({ id: p.id, name: p.name, kind: p.left ? 'human' : p.kind, alive: p.alive, away: !!p.away, role: open(p) || i === me || (mafia && p.role === 'mafia') ? p.role : null })),
      died: st.died, out: st.out, says: st.says, hist: st.hist, vote: st.phase === 'vote' || st.phase === 'verdict' ? st.vote : [],
      count: ['roles', 'night', 'talk'].includes(st.phase) ? [st.players.filter((p, i) => p.alive && st.done[i]).length, st.players.filter(p => p.alive).length] : null,
      story: over ? st.story : null, mine: null,
    };
    if (mine) {
      v.mine = { role: mine.role, alive: mine.alive, done: !!st.done[me], pick: night ? st.pick[me] : null, targets: night ? MafiaGame.targets(st, me) : [],
        checks: mine.role === 'detective' ? st.checks : [], barred: night && mine.role === 'doctor' ? st.saved : -1,
        mates: mafia && night && mine.alive ? st.players.map((p, i) => i !== me && p.alive && p.role === 'mafia' && st.pick[i] !== null ? [i, st.pick[i]] : null).filter(Boolean) : [] };
    }
    return v;
  }
}

/* ======================================================================================= */
/*  Computer players                                                                       */
/* ======================================================================================= */
const MafiaBrain = (() => {
  const make = (n, rnd) => ({ gut: Array.from({ length: n }, () => rnd()) });   // a first impression of everyone, different for every computer player
  const isMafia = r => r === 'mafia';
  // how suspicious everyone alive looks from this seat: public votes, claims and deaths, plus their own private knowledge
  function suspicion(v, b) {
    const s = b.gut.map(g => g * 1.5), P = v.players, bad = v.mine.role === 'mafia';
    for (const h of v.hist) if (h.votes && h.out >= 0 && P[h.out].role) h.votes.forEach((t, i) => { if (t === h.out) s[i] += isMafia(P[h.out].role) ? -.7 : .3; else if (t !== null && isMafia(P[h.out].role)) s[i] += .3; });
    for (const x of v.says) {
      const by = P[x.p], known = P[x.t].alive ? null : P[x.t].role;
      if (x.k === 'det') {
        if (known) s[x.p] += isMafia(known) ? -4 : 5;
        else if (!by.alive && by.role) s[x.t] += by.role === 'detective' ? 40 : isMafia(by.role) ? -1 : 0;
        else s[x.t] += 2;
      } else if (known) s[x.p] += (x.k === 'sus') === isMafia(known) ? -.5 : .3;
      else if (by.alive || by.role !== 'mafia') s[x.t] += x.k === 'sus' ? .35 : -.25;
    }
    for (const c of v.mine.checks) s[c.t] = c.mafia ? 100 : -100;
    if (v.mine.role === 'detective') for (const x of v.says) if (x.k === 'det' && x.p !== v.me && P[x.p].alive) s[x.p] += 20;   // someone else claims to be me
    if (bad) P.forEach((p, i) => { if (isMafia(p.role)) s[i] = -60; });
    if (bad) for (const x of v.says) if (x.k === 'det' && isMafia(P[x.t].role) && P[x.p].alive) s[x.p] += 4;
    s[v.me] = -999; P.forEach((p, i) => { if (!p.alive) s[i] = -999; });
    return s;
  }
  const best = (list, f) => list.reduce((a, i) => (a < 0 || f(i) > f(a) ? i : a), -1);
  function night(v, b, rnd) {
    const T = v.mine.targets, s = suspicion(v, b), role = v.mine.role, claims = i => v.says.some(x => x.k === 'det' && x.p === i), jit = T.map(() => rnd()), J = i => jit[T.indexOf(i)];
    if (role === 'mafia') { const m = v.mine.mates.length ? v.mine.mates[0][1] : -1; if (m >= 0 && rnd() < .85) return m; return best(T, i => (claims(i) ? 6 : 0) - s[i] * .3 + J(i) * 2); }   // the ones the town trusts, and whoever says they are the Detective
    if (role === 'doctor') return best(T, i => (claims(i) ? 4 : 0) + (i === v.me ? .5 : 0) - s[i] * .15 + J(i) * 1.6);
    if (role === 'detective') return best(T, i => (v.mine.checks.some(c => c.t === i) ? -50 : 0) + s[i] + J(i) * .8);
    return best(T, i => s[i]);
  }
  function say(v, b, rnd) {
    const s = suspicion(v, b), alive = v.players.map((_, i) => i).filter(i => v.players[i].alive && i !== v.me), top = best(alive, i => s[i]);
    if (top < 0) return null;
    const found = v.mine.checks.find(c => c.mafia && v.players[c.t].alive); if (found && (v.day > 2 || rnd() < .6)) return { k: 'det', t: found.t };
    const accuser = v.mine.role === 'mafia' && v.says.find(x => x.k === 'det' && x.d === v.day && v.players[x.t].role === 'mafia' && v.players[x.p].alive);
    if (accuser && rnd() < .5) return { k: 'det', t: accuser.p };   // "no, I am the Detective!"
    if (v.mine.role === 'mafia' && v.day > 1 && rnd() < .06) return { k: 'det', t: top };   // a bluff
    const clear = v.mine.checks.find(c => !c.mafia && v.players[c.t].alive); if (clear && rnd() < .5) return { k: 'trust', t: clear.t };
    if (rnd() < .55) return { k: 'sus', t: v.mine.role === 'jester' ? alive[Math.floor(rnd() * alive.length)] : top };
    return null;
  }
  function vote(v, b, rnd) {
    const s = suspicion(v, b), alive = v.players.map((_, i) => i).filter(i => v.players[i].alive && i !== v.me);
    v.vote.forEach(t => { if (t >= 0 && t !== null) s[t] += v.mine.role === 'mafia' && s[t] < -50 ? 0 : .55; });   // people follow the crowd
    const top = best(alive, i => s[i]); if (top < 0) return MAFIA.SKIP;
    if (v.mine.role === 'jester') return alive[Math.floor(rnd() * alive.length)];
    return s[top] < (v.day === 1 ? 1.25 : .8) && v.mine.role !== 'mafia' ? MAFIA.SKIP : top;
  }
  return { make, suspicion, night, say, vote };
})();

/* ======================================================================================= */
/*  View                                                                                   */
/* ======================================================================================= */
// v is a player's view (MafiaGame.viewFor). ui: { peek, sel, host, until, solo, pass, footer }
//   pass: undefined online and alone; { who, step: 'cover' | 'act' | 'note' | 'table' } when one phone goes round
const MafiaView = (() => {
  const esc = s => (typeof UI !== 'undefined' ? UI.esc(s) : String(s)), nice = n => String(n).replace(/🤖/g, '').trim(), R = MAFIA.ROLES;
  const nm = (P, i) => nice(P[i].name), list = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || '';
  const sayText = (P, s) => ({ sus: `${nm(P, s.p)} suspect${nm(P, s.p) === 'You' ? '' : 's'} ${nm(P, s.t)}`, trust: `${nm(P, s.p)} trust${nm(P, s.p) === 'You' ? '' : 's'} ${nm(P, s.t)}`, det: `${nm(P, s.p)} say${nm(P, s.p) === 'You' ? '' : 's'}: “I am the Detective. ${nm(P, s.t)} is Mafia!”` }[s.k]);

  function heading(v, ui) {
    const n = v.day, me = v.mine, live = me && me.alive, pass = ui.pass;
    const dead = me && !me.alive && !v.over, jest = dead && me.role === 'jester';
    const T = { roles: ['🎭', 'Your secret role', ''], night: ['🌙', `Night ${n}`, ''], dawn: ['🌅', `Morning ${n}`, ''], talk: ['☀️', `Day ${n}: talk`, ''], vote: ['🗳️', `Day ${n}: vote`, ''], verdict: ['⚖️', `Day ${n}: result`, ''], over: [v.winner === 'mafia' ? '🔪' : v.winner === 'jester' ? '🃏' : '🌞', MafiaGame.WON[v.winner] || '', ''] }[v.phase];
    let line = '';
    if (v.paused) line = 'The host paused the game.';
    else if (v.phase === 'roles') line = !live ? 'Everyone is reading their role.' : me.done ? 'Waiting for the others to read their role…' : 'Hold the card to see your role. Then tap <b>I’m ready</b>.';
    else if (v.phase === 'night') line = !live ? 'The town is asleep. Watch quietly.' : me.done ? 'Done. Waiting for everyone else…'
      // people sitting together must not read a role off a glance at the screen: only alone against computers does it say more
      : !ui.solo ? 'Tap one player, then ' + (pass ? '<b>Lock in</b>' : '<b>Done</b>') + '. Hold the card to see what your tap does.'
      : { mafia: v.opts.mafia > 1 ? 'Choose who to remove. The most picked one goes; a tie is settled by chance.' : 'Choose who to remove tonight.', detective: 'Choose who to check. You get the answer in the morning.', doctor: 'Choose who to protect tonight. You may choose yourself.', villager: 'Who do you suspect most? Only you see this.', jester: 'Who do you suspect most? Only you see this.' }[me.role];
    else if (v.phase === 'dawn' || v.phase === 'verdict') line = esc(v.msg.replace(/^Morning \d+\. /, '').replace(/🤖 ?/g, '')) + '.' + (v.phase === 'verdict' && v.out >= 0 && v.players[v.out]?.role === 'jester' && v.opts.reveal ? ' <b>The Jester wins!</b>' : '');
    else if (v.phase === 'talk') line = !me ? 'Talk it over. Who is Mafia?' : !live ? 'The town is talking. You can only listen.' : ui.sel != null ? `What do you say about <b>${esc(nm(v.players, ui.sel))}</b>?` : 'Talk it over. Tap a player to accuse or defend them.';
    else if (v.phase === 'vote') line = pass ? 'Count to three and point. Then tap whoever got the most fingers.' : !live ? 'The town is voting. You can only watch.' : v.vote[v.me] == null ? 'Tap who should go, or skip. You can change your vote.' : 'Vote in. You can still change it.';
    else if (v.phase === 'over') line = esc(v.msg.split('! ').slice(1).join('! ').replace(/🤖 ?/g, '')) + '.';
    const clock = !v.over && !v.paused && ui.until ? `<span class="mf-clock" aria-hidden="true"><span class="secs" data-until="${ui.until}"></span></span>` : '';
    const count = v.count && !pass && !v.over && !(v.phase === 'talk' && ui.solo) ? `<small class="mf-count">${v.count[0]} of ${v.count[1]} ${v.phase === 'talk' ? 'ready to vote' : 'done'}</small>` : '';
    return `<div class="mf-sky"><span class="mf-orb" aria-hidden="true">${T[0]}</span><div class="mf-h"><h2>${T[1]}</h2><p class="mf-line">${line}</p>${count}</div>${clock}</div>
      ${!dead ? '' : jest && v.phase === 'verdict' && v.out === v.me ? '<p class="mf-dead-note win">🃏 <b>You win!</b> You were the Jester, and they voted you out.</p>'
        : `<p class="mf-dead-note">💀 <b>You are out of the game.</b> ${jest && (v.opts.reveal || ui.solo) ? 'The Jester only wins when voted out by day, not when removed at night.' : 'Keep what you know to yourself.'}</p>`}`;
  }
  // what the secret card shows while it is held. Everyone's card has the same parts, so a glance at someone holding it says nothing
  function secret(v) {
    const m = v.mine; if (!m) return '';
    const r = R[m.role], mates = m.role === 'mafia' ? v.players.map((p, i) => i).filter(i => i !== v.me && v.players[i].role === 'mafia') : [];
    let note = 'No news for you last night.';
    if (v.phase === 'roles') note = m.role === 'mafia' ? (mates.length ? `Your partners: <b>${esc(list(mates.map(i => nm(v.players, i))))}</b>` : 'You work alone.') : 'You know nobody else’s role.';
    else if (m.role === 'mafia') note = mates.length ? `Partners: <b>${esc(list(mates.map(i => nm(v.players, i) + (v.players[i].alive ? '' : ' (out)'))))}</b>` : 'You work alone.';
    else if (m.checks.length) note = m.checks.slice(-6).map(c => `Night ${c.night}: ${esc(nm(v.players, c.t))} is <b>${c.mafia ? 'MAFIA' : 'not Mafia'}</b>`).join('<br>');
    else if (m.role === 'detective' && v.phase === 'night') note = 'Tap the player you want to check.';
    else if (m.role === 'doctor' && m.barred >= 0) note = `You protected ${esc(nm(v.players, m.barred))} last night, so not again tonight.`;
    if (v.phase === 'night' && m.role === 'mafia' && m.alive && mates.length) note += m.mates.length ? '<br>' + m.mates.map(x => `${esc(nm(v.players, x[0]))} picked <b>${esc(nm(v.players, x[1]))}</b>`).join('<br>') : '<br>No partner has picked yet.';
    if (v.phase === 'night' && m.role === 'doctor' && m.barred < 0) note = 'Tap the player you want to protect.';
    if (v.phase === 'night' && (m.role === 'villager' || m.role === 'jester')) note = 'Your tap does nothing. It only keeps your role secret.';
    return `<b class="mf-role"><span aria-hidden="true">${r.icon}</span> ${r.name}</b><span class="mf-what">${r.what}</span><span class="mf-note">${note}</span>`;
  }
  const card = v => v.mine && !v.over ? `<button type="button" class="mf-card" data-mf="peek" aria-label="Hold to see your secret role and notes"><span class="mf-cover"><span aria-hidden="true">🤫</span> <b>Hold to see your role${v.phase === 'roles' ? '' : ' and notes'}</b></span><span class="mf-secret"></span></button>` : '';

  function grid(v, ui) {
    const P = v.players, m = v.mine, live = !!(m && m.alive), night = v.phase === 'night', voting = v.phase === 'vote', pass = ui.pass, talk = v.phase === 'talk';
    const votes = P.map((_, i) => v.vote.filter(t => t === i).length), shown = voting || v.phase === 'verdict';
    return `<div class="mf-grid n${P.length}" role="group" aria-label="Players">${P.map((p, i) => {
      const can = p.alive && !v.paused && !v.over && (night ? live && m.targets.includes(i) && !(pass && m.done) : voting ? pass ? true : live && i !== v.me : talk ? live && i !== v.me && !pass : false);
      const on = night ? m && m.pick === i : voting ? (pass ? ui.sel === i : v.vote[v.me] === i) : talk && ui.sel === i;
      const mates = night && m && ui.solo ? m.mates.filter(x => x[1] === i).map(x => nm(P, x[0])) : [], partner = night && live && ui.solo && m.role === 'mafia' && i !== v.me && p.role === 'mafia';
      const sub = !p.alive ? (p.role ? R[p.role].name : 'Out') : v.over ? R[p.role].name : shown && v.vote[i] != null ? (v.vote[i] < 0 ? 'skips' : '→ ' + nm(P, v.vote[i])) : mates.length ? list(mates) + ' picked' : partner ? 'your partner' : night && ui.solo && m && m.barred === i ? 'not again' : p.away ? 'away' : i === v.me && nm(P, i) !== 'You' ? 'you' : '';
      const label = `${nm(P, i)}${i === v.me && nm(P, i) !== 'You' ? ' (you)' : ''}${p.alive ? '' : ', out of the game'}${sub && sub !== 'you' ? ', ' + sub.replace('→', 'votes for') : ''}${shown && votes[i] ? `, ${votes[i]} vote${votes[i] > 1 ? 's' : ''}` : ''}`;
      return `<button type="button" class="mf-p${p.alive ? '' : ' dead'}${on ? ' on' : ''}${i === v.me ? ' me' : ''}${can ? ' can' : ''}${v.over || (!p.alive && p.role) ? ' r-' + p.role : ''}" data-mf="t" data-i="${i}" ${can ? `aria-pressed="${!!on}"` : 'disabled'} aria-label="${esc(label)}">
        ${UI.avatar(p.name, p.id, p.kind === 'cpu')}${!p.alive ? '<i class="mf-x" aria-hidden="true">💀</i>' : ''}${shown && votes[i] ? `<i class="mf-votes" aria-hidden="true">${votes[i]}</i>` : ''}
        <span class="mf-n">${esc(nm(P, i))}</span><small>${esc(sub)}</small></button>`;
    }).join('')}</div>`;
  }
  function actions(v, ui) {
    const m = v.mine, live = !!(m && m.alive), B = (k, t, cls = 'b-raise', x = '') => `<button type="button" class="b ${cls}" data-mf="${k}" ${x}>${t}</button>`, o = [];
    if (v.over || v.paused) return '';
    if (ui.pass) {
      if (v.phase === 'roles') o.push(B('ready', 'Hide and pass on'));
      if (v.phase === 'night') o.push(m.done ? B('passed', 'Hide and pass on') : B('done', 'Lock in', 'b-raise', m.pick === null ? 'disabled' : ''));
      if (v.phase === 'vote') o.push(B('hands', ui.sel == null ? 'Vote out' : `Vote out ${esc(nm(v.players, ui.sel))}`, 'b-raise', ui.sel == null ? 'disabled' : ''), B('nobody', 'Nobody goes', 'b-ghost'));
    } else if (live) {
      if (v.phase === 'roles') o.push(m.done ? B('', 'Ready ✓', 'b-ghost', 'disabled') : B('ready', 'I’m ready'));
      if (v.phase === 'night') o.push(m.done ? B('', 'Done ✓ (tap a player to change)', 'b-ghost', 'disabled') : B('done', 'Done', 'b-raise', m.pick === null ? 'disabled' : ''));
      if (v.phase === 'talk') {
        if (ui.sel != null && v.players[ui.sel]?.alive) o.push(B('sus', '👀 I suspect them', 'b-ghost'), B('trust', '👍 I trust them', 'b-ghost'), B('det', '🔍 “I checked: Mafia!”', 'b-ghost'));
        else o.push(m.done ? B('', 'Ready to vote ✓', 'b-ghost', 'disabled') : B('ready', ui.solo ? 'Go to the vote' : 'Ready to vote'));
      }
      if (v.phase === 'vote') o.push(B('skip', v.vote[v.me] === MAFIA.SKIP ? 'Skipping ✓' : 'Skip: nobody goes', 'b-ghost', `aria-pressed="${v.vote[v.me] === MAFIA.SKIP}"`));
    }
    if (ui.host && ui.sel == null) {
      if (v.phase === 'dawn' || v.phase === 'verdict') o.push(B('next', 'Continue', ui.pass || ui.solo ? 'b-raise' : 'b-ghost'));
      if (v.phase === 'talk' && !(ui.solo && live)) o.push(B('next', 'Start the vote', ui.pass ? 'b-raise' : 'b-ghost'));
      if (v.phase === 'talk') o.push(B('more', '+1 min', 'b-ghost'));
      if (v.phase === 'vote' && !ui.pass && !ui.solo) o.push(B('next', 'Close the vote', 'b-ghost'));
    }
    return o.length ? `<div class="mf-act">${o.join('')}</div>` : '';
  }
  function feed(v) {
    const day = v.says.filter(s => s.d === v.day); if (!['talk', 'vote'].includes(v.phase) || !day.length) return '';
    return `<ul class="mf-feed" aria-label="What was said today">${day.slice().reverse().map(s => `<li class="${s.k}">${esc(sayText(v.players, s))}</li>`).join('')}</ul>`;
  }
  function story(v) {   // only ever sent once the game is over
    const P = v.players, N = i => esc(nm(P, i));
    return (v.story || []).map(s => {
      if (s.night) {
        const o = [], who = Object.keys(s.picks).map(i => `${N(i)} picked ${N(s.picks[i])}`);
        o.push(s.asleep ? `The Mafia did not choose in time, so chance chose ${N(s.victim)}.` : `The Mafia went for <b>${N(s.victim)}</b>${who.length > 1 ? ` (${who.join(', ')})` : ''}.`);
        if (s.save) o.push(`Doctor (${N(s.save.by)}) protected ${s.save.t === s.save.by ? 'their own house' : N(s.save.t)}.`);
        if (s.check) o.push(`Detective (${N(s.check.by)}) checked ${N(s.check.t)}: ${s.check.mafia ? 'Mafia' : 'not Mafia'}.`);
        o.push(s.died >= 0 ? `${N(s.died)} died.` : 'Everyone survived.');
        return `<li><b>🌙 Night ${s.night}</b><span>${o.join(' ')}</span></li>`;
      }
      const c = P.map((_, i) => s.votes.filter(t => t === i).length), tally = c.map((k, i) => k ? `${N(i)} ${k}` : '').filter(Boolean).join(', ');
      return `<li><b>☀️ Day ${s.day}</b><span>${s.out >= 0 ? `${N(s.out)} ${N(s.out) === 'You' ? 'were' : 'was'} voted out (${R[P[s.out].role].name}).` : s.tie ? 'The vote was tied.' : 'Nobody was voted out.'}${tally ? ` Votes: ${tally}.` : ''}</span></li>`;
    }).join('');
  }
  const mix = v => `<p class="mf-mix">${esc(MafiaGame.mix(v.opts, v.players.length))}${v.opts.reveal ? '' : ' · roles stay hidden until the end'}</p>`;
  function html(v, ui) {
    const night = v.phase === 'night' || v.phase === 'roles', cls = v.over ? 'day over' : night ? 'night' : v.phase === 'dawn' ? 'dawn' : 'day', pass = ui.pass;
    if (pass && pass.step === 'cover') return `<div class="mf ${cls} mf-coverpage"><div class="mf-pass"><span aria-hidden="true">📱</span><p>${v.phase === 'roles' ? 'Secret roles' : `Night ${v.day}`}</p><h2>Pass the phone to<br><b>${esc(nm(v.players, pass.who))}</b></h2>
        <p class="mf-line">Everyone else: look away.</p><button type="button" class="b b-raise big" data-mf="open">I’m ${esc(nm(v.players, pass.who))}</button></div>${ui.footer || ''}</div>`;
    const priv = pass && pass.step === 'act' && v.phase === 'night' && v.mine.done;
    return `<div class="mf ${cls}${pass && pass.step === 'act' ? ' private' : ''}">${pass && pass.step === 'act' ? `<p class="mf-whose">Only for <b>${esc(nm(v.players, pass.who))}</b></p>` : ''}
      <div class="mf-side">${priv ? `<div class="mf-sky"><span class="mf-orb" aria-hidden="true">🌙</span><div class="mf-h"><h2>Locked in</h2><p class="mf-line">Hold the card to read your note. Everyone gets this screen, news or not.</p></div></div>` : heading(v, ui)}${card(v)}${actions(v, ui)}${feed(v)}${v.over ? '' : mix(v)}</div>
      <div class="mf-main">${priv ? '' : grid(v, ui)}${v.over ? `<h3 class="mf-sh">What really happened</h3><ol class="mf-story">${story(v)}</ol>` : ''}</div>${ui.footer || ''}</div>`;
  }

  /* ---------- drawing without losing the held card, the focus or the scroll ---------- */
  function paint(node, v, ui) {
    node._mf = { v, ui };
    if (!node._mfWired) wire(node);
    if (ui.peek && v.mine && !v.over && node._mfKey === v.phase + v.me) { const s = node.querySelector('.mf-secret'); if (s) s.innerHTML = secret(v); return; }   // the card is being held: only its text changes until it is let go
    ui.peek = false; node._mfKey = v.phase + v.me;
    const h = html(v, ui); if (node._mfHtml === h && node.firstChild) return;
    const a = document.activeElement, key = a && node.contains(a) ? [a.dataset.mf, a.dataset.i] : null;
    UI.setHTML(node, h); node._mfHtml = h;
    const c = node.querySelector('.mf-clock .secs'); if (c && !c.textContent) c.textContent = Math.max(0, Math.ceil((c.dataset.until - Date.now()) / 1000)) + 's';
    if (key) [...node.querySelectorAll('[data-mf]')].find(b => b.dataset.mf === key[0] && b.dataset.i === key[1] && !b.disabled)?.focus({ preventScroll: true });
  }
  function wire(node) {
    node._mfWired = true; let t = null;
    const show = on => {
      clearTimeout(t); const s = node._mf, c = node.querySelector('.mf-card'); if (!s || s.ui.peek === on || (on && !c)) return;
      s.ui.peek = on;
      if (c) { c.classList.toggle('open', on); c.querySelector('.mf-secret').innerHTML = on ? secret(s.v) : ''; }
      if (!on) paint(node, s.v, s.ui);
    };
    node._mfHide = () => show(false);
    node.addEventListener('pointerdown', e => { const c = e.target.closest?.('.mf-card'); if (!c) return; try { c.setPointerCapture(e.pointerId); } catch {} show(true); });
    for (const k of ['pointerup', 'pointercancel', 'lostpointercapture']) node.addEventListener(k, () => show(false));
    node.addEventListener('contextmenu', e => { if (e.target.closest?.('.mf-card')) e.preventDefault(); });
    node.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && e.target.closest?.('.mf-card')) { e.preventDefault(); if (!e.repeat) show(true); } });
    node.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') show(false); });
    node.addEventListener('focusout', () => show(false));
    node.addEventListener('click', e => {   // a screen reader's "activate" has no press to hold: show it for a few seconds and read it out
      const c = e.target.closest?.('.mf-card'); if (!c || e.detail !== 0 || e.pointerType === 'touch' || e.pointerType === 'mouse') return;
      show(true); UI.announce(c.querySelector('.mf-secret').textContent); t = setTimeout(() => show(false), 6000);
    });
  }
  // a tap. act(a) sends the player's move, host(a) the host's. Returns true if it was ours.
  function click(b, v, ui, act, host) {
    const k = b.dataset.mf; if (k === undefined) return false;
    const i = +b.dataset.i;
    if (k === 't') {
      if (v.phase === 'night') act({ type: 'pick', t: i });
      else if (v.phase === 'vote' && !ui.pass) act({ type: 'vote', t: i });
      else ui.sel = ui.sel === i ? null : i;
    } else if (k === 'skip') act({ type: 'vote', t: MAFIA.SKIP });
    else if (['ready', 'done', 'passed'].includes(k)) act({ type: k });
    else if (['sus', 'trust', 'det'].includes(k)) { const t = ui.sel; ui.sel = null; act({ type: 'say', k, t }); }
    else if (k === 'next') host({ type: 'next' });
    else if (k === 'more') host({ type: 'more' });
    return true;
  }
  const sound = n => ({ mfnight: () => Sfx.owl?.(), mfdawn: () => Sfx.bell?.(1), mfdeath: () => Sfx.bell?.(3), mfvote: () => Sfx.turn(), mfout: () => Sfx.lose() })[n]?.();
  return { html, secret, paint, click, sound, sayText, story };
})();

/* ======================================================================================= */
/*  Single-phone screen                                                                    */
/* ======================================================================================= */
const Mafia = (() => {
  const KEY = 'cardroom.mafia', CPU = ['Raju', 'Meena', 'Arjun', 'Kavya', 'Imran', 'Priya', 'Vikram', 'Anita', 'Rohan', 'Sunita', 'Karan'];
  let el = null, game = null, ui = null, clock = null;
  let setup = { mode: 1, cpus: 6, names: ['', '', '', '', '', ''], mafia: 0, detective: true, doctor: true, jester: false, reveal: true, talk: 120, ...(load('setup') || {}) };
  function load(k) { try { return JSON.parse(localStorage.getItem(KEY + '.' + k)); } catch { return null; } }
  function save() { try { if (game) localStorage.setItem(KEY + '.game', JSON.stringify(game.st)); localStorage.setItem(KEY + '.setup', JSON.stringify(setup)); } catch {} }
  const io = {
    update() { save(); draw(); },
    fx(name) { if (name === 'winner') { if (game.st.opts.pass || game.winners().includes(0)) UI.burst(game.st.opts.pass ? MafiaGame.WON[game.st.winner] + '!' : 'You win!', 'big'); else Sfx.lose(); } else MafiaView.sound(name); },
    hold: () => document.visibilityState === 'hidden' || !!document.querySelector('dialog[open]'),
  };
  const count = () => +setup.mode === 2 ? setup.names.length : setup.cpus + 1;
  function renderSetup() {
    const n = count(), top = MAFIA.maxMafia(n), auto = MAFIA.autoMafia(n, setup.jester), pass = +setup.mode === 2; if (setup.mafia > top) setup.mafia = 0;
    const sel = (k, vals, f) => `<select data-o="${k}">${vals.map(v => `<option value="${v}" ${setup[k] == v ? 'selected' : ''}>${f(v)}</option>`).join('')}</select>`, tick = (k, t) => `<label class="check"><input type="checkbox" data-o="${k}" ${setup[k] ? 'checked' : ''}> ${t}</label>`;
    const saved = load('game');
    el.innerHTML = `<div class="ludo-setup mludo-setup mf-setup">
      <div class="ludo-hero biz-hero">🕵️</div>
      <h2 class="wordmark small">Mafia</h2>
      <p class="tagline">Trust nobody. Well, almost nobody</p>
      <a class="tile t-friends online-cta" href="#mp"><div class="art"><span class="biz-art">📱</span></div>
        <div class="txt"><b>Play with friends</b><small>Everyone on their own phone, 5 to 12 players. Create a room and pick Mafia</small></div><span class="go">›</span></a>
      <div class="or"><span>or play on this phone</span></div>
      <div class="opts">
        <label>Game ${sel('mode', [1, 2], v => v === 1 ? 'You with computers' : 'Pass one phone round')}</label>
        <label>Players <span class="stepper"><button type="button" data-s="-1" aria-label="Fewer players" ${n <= MAFIA.MIN ? 'disabled' : ''}>−</button><b>${n}</b><button type="button" data-s="1" aria-label="More players" ${n >= MAFIA.MAX ? 'disabled' : ''}>+</button></span></label>
        <label>Mafia ${sel('mafia', [0, ...Array.from({ length: top }, (_, i) => i + 1)], v => v ? v : `Suggested (${auto})`)}</label>
        <label>Discussion ${sel('talk', [60, 120, 180, 300], v => v / 60 + ' min')}</label>
        ${tick('detective', 'Detective')}${tick('doctor', 'Doctor')}${tick('jester', 'Jester (wins if voted out by day)')}${tick('reveal', 'Show a player’s role when they go')}
      </div>
      ${pass ? `<fieldset class="mf-names"><legend>Who is playing?</legend>${setup.names.map((x, i) => `<input data-name="${i}" maxlength="14" autocomplete="off" aria-label="Player ${i + 1}" placeholder="Player ${i + 1}" value="${UI.esc(x)}">`).join('')}</fieldset>` : ''}
      <p class="hint small">${pass ? 'The phone goes round for the secret parts and lies on the table for the talking. Each player sees their role only while holding the card.' : `You and ${setup.cpus} computer players. They know only what a person in their seat would know.`} In play: ${UI.esc(MafiaGame.mix({ mafia: setup.mafia || auto, detective: setup.detective, doctor: setup.doctor, jester: setup.jester }, n))}.</p>
      ${saved && saved.v === 1 && !saved.over ? '<button class="b b-ghost wide" data-k="resume">Resume last game</button>' : ''}
      <button class="b b-raise big" data-k="start">Start game</button>
    </div>`;
  }
  // whose private turn it is on the shared phone (-1: nobody's, the phone is on the table)
  const whose = () => { const st = game.st; if (!st.opts.pass) return 0; const list = st.phase === 'roles' ? st.done : st.phase === 'night' ? st.passed : null; return list ? st.players.findIndex((p, i) => p.alive && !list[i]) : -1; };
  function draw() {
    if (!el || !game) return;
    const st = game.st, pass = st.opts.pass, who = whose();
    if (ui.seq !== st.seq) { ui.seq = st.seq; ui.sel = null; }
    if (pass) { if (ui.who !== who) { ui.who = who; ui.open = false; } ui.pass = who < 0 ? { step: 'table' } : { who, step: ui.open ? 'act' : 'cover' }; }
    ui.until = game.timed() && !st.over ? Date.now() + st.left : null;
    // stable text while only the clock moves: round the target so repeated draws match
    if (ui.until && ui.at && Math.abs(ui.until - ui.at) < 600) ui.until = ui.at; ui.at = ui.until;
    ui.footer = `<div class="mf-foot">${st.over ? '<button class="b b-raise big" data-k="again">Play again</button><button class="b b-ghost wide small-b2" data-k="menu">Change setup</button>' : '<button class="b b-ghost wide small-b2" data-k="menu">Setup / quit</button>'}</div>`;
    let box = el.querySelector('.mf-root'); if (!box) { el.innerHTML = '<div class="mf-root"></div>'; box = el.firstChild; }
    const v = pass && who >= 0 && !ui.open ? MafiaGame.viewFor(st, -1) : MafiaGame.viewFor(st, pass ? who : 0);
    MafiaView.paint(box, v, ui);
  }
  function start(st) {
    game?.stop(); const pass = +setup.mode === 2;
    const names = setup.names.map((x, i) => x.trim() || 'Player ' + (i + 1)), seen = {};
    const players = pass ? names.map(x => { const k = x.toLowerCase(); seen[k] = (seen[k] || 0) + 1; return { name: seen[k] > 1 ? `${x} ${seen[k]}` : x, kind: 'human' }; }) : [{ name: 'You', kind: 'human' }, ...CPU.slice(0, setup.cpus).map(n => ({ name: n + ' 🤖', kind: 'cpu' }))];
    game = st ? MafiaGame.restore(st, io) : new MafiaGame({ players, mafia: setup.mafia, detective: setup.detective, doctor: setup.doctor, jester: setup.jester, reveal: setup.reveal, talk: setup.talk, night: 45, pass }, io);
    ui = { peek: false, sel: null, host: true, solo: !game.st.opts.pass, who: -2, open: false };
    el.innerHTML = ''; clearInterval(clock); clock = setInterval(resync, 500); save(); game.run();
  }
  function resync() { const n = el?.querySelector('.mf-clock .secs'); if (!n || !game) return; const t = Date.now() + game.st.left; if (Math.abs(t - n.dataset.until) > 700) n.dataset.until = ui.at = t; }   // the clock stands still while a dialog is open
  function onClick(e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    const k = b.dataset.k;
    if (!game) {
      if (b.dataset.s) { const d = +b.dataset.s; if (+setup.mode === 2) { if (d > 0 && setup.names.length < MAFIA.MAX) setup.names.push(''); else if (d < 0 && setup.names.length > MAFIA.MIN) setup.names.pop(); } else setup.cpus = Math.max(MAFIA.MIN - 1, Math.min(MAFIA.MAX - 1, setup.cpus + d)); save(); renderSetup(); el.querySelector(`[data-s="${b.dataset.s}"]:not(:disabled)`)?.focus(); return; }
      if (k === 'start') return start(); if (k === 'resume') return start(load('game')); return;
    }
    if (k === 'again') return start();
    if (k === 'menu') { const go = () => { game.stop(); clearInterval(clock); save(); game = null; renderSetup(); }; if (!game.st.over) UI.ask('Leave this game? It is saved — you can resume it later.', 'Leave').then(ok => ok && game && go()); else go(); return; }
    const m = b.dataset.mf; if (m === undefined || m === 'peek') return;
    if (m === 'open') { ui.open = true; el.scrollTop = 0; return draw(); }
    if (m === 'hands') { const t = ui.sel; ui.sel = null; return void game.handsVote(t); }
    if (m === 'nobody') return void game.handsVote(MAFIA.SKIP);
    const me = game.st.opts.pass ? whose() : 0;
    MafiaView.click(b, MafiaGame.viewFor(game.st, me), ui, a => { if ((a.type === 'ready' || a.type === 'passed') && game.st.opts.pass) { ui.open = false; el.scrollTop = 0; } game.act(me, a); }, a => a.type === 'more' ? game.extend() : game.skip());
    draw();
  }
  function onChange(e) {
    const o = e.target.dataset.o; if (!o) return;
    setup[o] = e.target.type === 'checkbox' ? e.target.checked : +e.target.value; save(); if (!game) { renderSetup(); el.querySelector(`[data-o="${o}"]`)?.focus(); }
  }
  function onInput(e) { const i = e.target.dataset.name; if (i !== undefined) { setup.names[+i] = e.target.value; save(); } }
  // Someone else may look when the phone wakes up: a private page goes back under its cover.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && game && ui) { el?.querySelector('.mf-root')?._mfHide?.(); if (game.st.opts.pass && ui.open) { ui.open = false; draw(); } } });
  function mount(container) { el = container; el.onclick = onClick; el.onchange = onChange; el.oninput = onInput; game = null; renderSetup(); }
  function unmount() { game?.stop(); clearInterval(clock); if (game && !game.st.over) save(); game = null; if (el) el.onclick = el.onchange = el.oninput = null; el = null; }
  return { mount, unmount, get game() { return game; } };
})();
