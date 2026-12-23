// Mafia: rules, privacy of every payload, computer players, and the online room.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const noop = () => {};
const ctx = vm.createContext({ console, Math, JSON, Date, setInterval, clearInterval, setTimeout, clearTimeout, queueMicrotask, localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  UI: { esc: s => String(s).replace(/</g, '&lt;'), avatar: () => '' }, Sfx: {}, Store: { fmt: n => '$' + n }, document: { addEventListener: noop }, Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [] }; } } } });
vm.runInContext(['gamelog.js', 'scoreboard.js', 'mafia.js', 'mp-host.js', 'mp-mafia.js'].map(read).join('\n;') + ';Object.assign(this, { MAFIA, MafiaGame, MafiaBrain, MafiaView, RoomHost, GAME_LIMITS, gameFit });', ctx);
const { MAFIA, MafiaGame, MafiaView, RoomHost, gameFit } = ctx;
const plain = o => JSON.parse(JSON.stringify(o));
const table = (roles, o = {}, io = {}) => {   // a game of people with these exact roles, already in its first night
  const g = new MafiaGame({ players: roles.map((_, i) => ({ name: 'N' + i, kind: o.kind || 'human' })), ...o }, { update: noop, fx: noop, ...io });
  roles.forEach((r, i) => { g.P(i).role = r; }); g.st.opts.mafia = roles.filter(r => r === 'mafia').length; g.startNight(); return g;
};
const T = ['mafia', 'mafia', 'detective', 'doctor', 'villager', 'villager', 'villager'];
const pick = (g, o) => { for (const [i, t] of Object.entries(o)) assert.equal(g.act(+i, { type: 'pick', t }), true, `${i} picks ${t}`); };
const day = g => { g.skip(); assert.equal(g.st.phase, 'talk'); g.skip(); assert.equal(g.st.phase, 'vote'); };
const vote = (g, o) => { for (const [i, t] of Object.entries(o)) assert.equal(g.act(+i, { type: 'vote', t }), true); g.skip(); };

test('roles: suggested numbers, a fair limit, and the options', () => {
  for (let n = 5; n <= 12; n++) {
    const r = MAFIA.setup(n), m = r.filter(x => x === 'mafia').length;
    assert.equal(r.length, n); assert.equal(m, MAFIA.autoMafia(n)); assert.ok(m >= 1 && m <= MAFIA.maxMafia(n) && m < n / 2);
    assert.equal(MAFIA.setup(n, { mafia: 99 }).filter(x => x === 'mafia').length, MAFIA.maxMafia(n), 'never more than the limit');
    assert.ok(r.includes('detective') && r.includes('doctor') && !r.includes('jester'));
    assert.equal(MAFIA.setup(n, { jester: true, doctor: false, detective: false }).filter(x => ['doctor', 'detective'].includes(x)).length, 0);
  }
  assert.equal(MAFIA.maxMafia(12), 4); assert.equal(MAFIA.maxMafia(5), 1);
  assert.equal(gameFit('mafia', 4).ok, false); assert.equal(gameFit('mafia', 12).ok, true); assert.equal(gameFit('mafia', 13).ok, false);
});

test('night: the most picked player dies, unless the Doctor protects them', () => {
  let g = table(T); pick(g, { 0: 4, 1: 4, 3: 5 }); g.endNight(); assert.equal(g.st.died, 4); assert.equal(g.P(4).alive, false); assert.match(g.st.msg, /N4 did not survive/);
  g = table(T); pick(g, { 0: 4, 1: 4, 3: 4 }); g.endNight(); assert.equal(g.st.died, -1); assert.ok(g.P(4).alive); assert.match(g.st.msg, /Everyone survived/); assert.doesNotMatch(g.st.msg, /N4|octor/);
});

test('night: the Mafia see each other’s picks, may change them, and a tie falls on one of the two', () => {
  const seen = new Set();
  for (let k = 0; k < 40; k++) {
    const g = table(T); pick(g, { 0: 4, 1: 5 });
    assert.deepEqual(plain(MafiaGame.viewFor(g.st, 0).mine.mates), [[1, 5]]);
    assert.equal(g.act(0, { type: 'pick', t: 1 }), false, 'not a partner'); assert.equal(g.act(0, { type: 'pick', t: 0 }), false, 'nor yourself');
    g.endNight(); seen.add(g.st.died);
  }
  assert.deepEqual([...seen].sort(), [4, 5]);
  const g = table(T); pick(g, { 0: 4, 1: 5 }); pick(g, { 0: 5 }); g.endNight(); assert.equal(g.st.died, 5);
});

test('night: if the Mafia sleep through, chance picks someone who is not Mafia', () => {
  for (let k = 0; k < 30; k++) { const g = table(T); g.endNight(); assert.ok(g.st.died >= 2); }
});

test('the Doctor may protect themselves, but nobody two nights running', () => {
  const g = table(T); pick(g, { 0: 3, 3: 3 }); g.endNight(); assert.ok(g.P(3).alive);
  day(g); g.skip(); g.skip(); assert.equal(g.st.phase, 'night'); assert.equal(g.st.day, 2);
  assert.equal(g.act(3, { type: 'pick', t: 3 }), false); assert.equal(MafiaGame.viewFor(g.st, 3).mine.barred, 3);
  pick(g, { 0: 6, 1: 6, 3: 4 }); g.endNight(); day(g); g.skip(); g.skip(); assert.equal(g.act(3, { type: 'pick', t: 3 }), true, 'fine again after a night off');
});

test('the Detective learns Mafia or not, in the morning, and only them; the Jester reads as not Mafia', () => {
  const g = table(['mafia', 'jester', 'detective', 'villager', 'villager', 'villager']); pick(g, { 2: 0, 0: 3 }); g.act(2, { type: 'done' });
  assert.equal(MafiaGame.viewFor(g.st, 2).mine.checks.length, 0, 'not before morning');
  g.endNight(); assert.deepEqual(plain(MafiaGame.viewFor(g.st, 2).mine.checks), [{ night: 1, t: 0, mafia: true }]);
  for (const i of [-1, 0, 1, 3, 4, 5]) assert.ok(!JSON.stringify(MafiaGame.viewFor(g.st, i)).includes('"mafia":true'));
  day(g); g.skip(); g.skip(); pick(g, { 2: 1 }); g.endNight(); assert.equal(g.st.checks[1].mafia, false);
});

test('the night waits for every tap, lasts a minimum time, and its end does not depend on who tapped last', () => {
  for (const last of [0, 2, 3, 4]) {
    const g = table(T); T.forEach((_, i) => { if (i !== last) { g.act(i, { type: 'pick', t: MafiaGame.targets(g.st, i)[0] }); g.act(i, { type: 'done' }); } });
    g.tick(8000); assert.equal(g.st.phase, 'night');
    g.act(last, { type: 'pick', t: MafiaGame.targets(g.st, last)[0] }); g.tick(100); assert.equal(g.st.phase, 'night', 'a pick alone is not done'); g.act(last, { type: 'done' }); assert.equal(g.st.phase, 'dawn');
  }
  const g = table(T); T.forEach((_, i) => { g.act(i, { type: 'pick', t: MafiaGame.targets(g.st, i)[0] }); g.act(i, { type: 'done' }); });
  assert.equal(g.st.phase, 'night'); g.tick(3000); assert.equal(g.st.phase, 'night'); g.tick(3100); assert.equal(g.st.phase, 'dawn');
  const h = table(T); assert.equal(h.skip(), false, 'the host cannot cut a night short'); h.tick(30000); assert.equal(h.st.phase, 'dawn');
});

test('someone whose phone dropped never holds up the night; the timer covers the rest', () => {
  const g = table(T); g.setAway(4, true); T.forEach((_, i) => { if (i !== 4) { g.act(i, { type: 'pick', t: MafiaGame.targets(g.st, i)[0] }); g.act(i, { type: 'done' }); } });
  g.tick(6100); assert.equal(g.st.phase, 'dawn');
});

test('voting: changeable, plurality, ties and skips send nobody', () => {
  const to = () => { const g = table(T); pick(g, { 0: 6, 1: 6 }); g.endNight(); day(g); return g; };
  let g = to(); assert.equal(g.act(0, { type: 'vote', t: 0 }), false, 'not yourself'); assert.equal(g.act(0, { type: 'vote', t: 6 }), false, 'not the dead'); assert.equal(g.act(6, { type: 'vote', t: 0 }), false, 'the dead have no vote');
  g.act(2, { type: 'vote', t: 5 }); vote(g, { 2: 0, 3: 0, 4: 1 }); assert.equal(g.st.out, 0); assert.match(g.st.msg, /N0 was voted out. They were Mafia/);
  g = to(); vote(g, { 2: 0, 3: 1 }); assert.equal(g.st.out, -1); assert.match(g.st.msg, /tied/);
  g = to(); vote(g, { 2: 0, 3: 0, 4: -1, 5: -1 }); assert.equal(g.st.out, -1, 'as many skips as votes');
  g = to(); vote(g, { 2: 0, 3: 0, 4: -1 }); assert.equal(g.st.out, 0);
  g = to(); g.skip(); assert.equal(g.st.out, -1, 'no votes at all');
  g = to(); [0, 1, 2, 3, 4, 5].forEach(i => g.act(i, { type: 'vote', t: -1 })); assert.equal(g.st.left, 4000, 'all in: a last moment to change'); g.act(5, { type: 'vote', t: 0 }); assert.equal(g.st.phase, 'vote'); g.tick(4000); assert.equal(g.st.phase, 'verdict');
});

test('winning: town, Mafia at half, and the Jester by being voted out', () => {
  let g = table(['mafia', 'detective', 'doctor', 'villager', 'villager']); pick(g, { 0: 3 }); g.endNight(); day(g); vote(g, { 1: 0, 2: 0 }); assert.equal(g.st.over, false, 'the announcement comes first'); g.skip(); assert.equal(g.st.winner, 'town'); assert.deepEqual(plain(g.winners()), [1, 2, 3, 4], 'the dead win with their side');
  g = table(['mafia', 'detective', 'doctor', 'villager', 'villager']); pick(g, { 0: 3 }); g.endNight(); day(g); vote(g, { 0: 4, 1: 4 }); g.skip(); assert.equal(g.st.phase, 'night'); pick(g, { 0: 1 }); g.endNight(); g.skip(); assert.equal(g.st.winner, 'mafia');
  g = table(['mafia', 'jester', 'doctor', 'villager', 'villager']); pick(g, { 0: 3 }); g.endNight(); day(g); vote(g, { 0: 1, 2: 1 }); g.skip(); assert.equal(g.st.winner, 'jester'); assert.deepEqual(plain(g.winners()), [1]);
  g = table(['mafia', 'jester', 'doctor', 'villager', 'villager']); pick(g, { 0: 3 }); g.endNight(); day(g); vote(g, { 0: 1, 2: 1 }); assert.match(MafiaView.html(MafiaGame.viewFor(g.st, 1), {}), /You win!/); assert.doesNotMatch(MafiaView.html(MafiaGame.viewFor(g.st, 1), {}), /You are out of the game/); assert.match(MafiaView.html(MafiaGame.viewFor(g.st, 4), {}), /The Jester wins!/);
  g = table(['mafia', 'jester', 'doctor', 'villager', 'villager']); pick(g, { 0: 1 }); g.endNight(); g.skip(); assert.equal(g.st.over, false, 'dying at night wins the Jester nothing');
});

test('discussion: only the present players’ “ready” counts, the clock can be extended, talking is limited', () => {
  const g = table(T); pick(g, { 0: 6, 1: 6 }); g.endNight(); g.skip(); const left = g.st.left; g.extend(); assert.equal(g.st.left, left + 60000);
  assert.equal(g.act(6, { type: 'say', k: 'sus', t: 0 }), false, 'the dead cannot talk'); assert.equal(g.act(2, { type: 'say', k: 'x', t: 0 }), false);
  [0, 1, 3, 4, 5].forEach(t => g.act(2, { type: 'say', k: 'sus', t })); assert.equal(g.st.says.length, 4);
  g.setAway(5, true); [0, 1, 2, 3].forEach(i => g.act(i, { type: 'ready' })); assert.equal(g.st.phase, 'talk'); g.act(4, { type: 'ready' }); assert.equal(g.st.phase, 'vote');
});

test('PRIVACY: no view, message, log or event ever tells a player more than they may know', () => {
  let views = 0;
  for (let k = 0; k < 60; k++) for (const reveal of [true, false]) {
    const n = 5 + k % 8, fx = [], g = new MafiaGame({ players: Array.from({ length: n }, (_, i) => ({ name: 'B' + i, kind: 'cpu' })), jester: k % 2 === 1, reveal, talk: 60 }, { update: noop, fx: x => fx.push(x) });
    for (let t = 0; t < 4000 && !g.st.over; t++) {
      g.tick(1000); if (g.st.over) break; const st = g.st;
      for (let me = -1; me < n; me++) {
        const v = plain(MafiaGame.viewFor(st, me)), R = me < 0 ? '' : st.players[me].role; views++;
        v.players.forEach((p, i) => { const ok = i === me || (!st.players[i].alive && reveal) || (R === 'mafia' && st.players[i].role === 'mafia'); assert.equal(p.role, ok ? st.players[i].role : null, `role of ${i} for ${me}`); });
        assert.equal(v.story, null);
        assert.deepEqual(Object.keys(v).sort(), ['count', 'day', 'died', 'hist', 'left', 'log', 'me', 'mine', 'msg', 'opts', 'out', 'over', 'paused', 'phase', 'players', 'says', 'seq', 'story', 'vote', 'winner'], 'nothing new slips into a view unnoticed');
        if (me < 0) assert.equal(v.mine, null);
        else { if (R !== 'detective') assert.deepEqual(v.mine.checks, []); if (R !== 'mafia') assert.deepEqual(v.mine.mates, []); if (R !== 'doctor') assert.equal(v.mine.barred, -1); if (st.phase !== 'night') assert.equal(v.mine.pick, null); }
        v.hist.forEach(h => assert.ok(Object.keys(h).every(x => ['d', 'died', 'votes', 'out'].includes(x))));
        if (me >= 0) { const s = MafiaView.html(v, {}); assert.ok(!s.includes(MAFIA.ROLES[R].what), 'the page itself does not hold the secret until the card is held'); }
      }
      if (!reveal) assert.doesNotMatch(st.log.slice(0, -1).join(' ').replace(/says: “I am the Detective. .*?is Mafia!”/g, ''), /Mafia|Doctor|Jester|Villager|They were/);
    }
    assert.ok(g.st.over); assert.ok(fx.every(x => ['mfnight', 'mfdawn', 'mfdeath', 'mfvote', 'mfout', 'winner'].includes(x)));
  }
  assert.ok(views > 5000);
});

test('every Villager, Doctor, Detective and Mafia night screen has the same buttons, and “your turn” is the same for all', () => {
  const g = table(T), shape = i => MafiaView.html(MafiaGame.viewFor(g.st, i), {}).match(/data-mf="(\w+)"/g).join();
  for (let i = 1; i < T.length; i++) assert.equal(shape(i), shape(0));
});

test('computer players at every table size finish, with every winner possible', () => {
  const won = {};
  for (let n = 5; n <= 12; n++) for (let k = 0; k < 40; k++) {
    const g = new MafiaGame({ players: Array.from({ length: n }, (_, i) => ({ name: 'B' + i, kind: 'cpu' })), jester: k % 2 === 1, talk: 60 }, { update: noop, fx: noop });
    let t = 0; while (!g.st.over && t++ < 5000) g.tick(1000);
    assert.ok(g.st.over, `n=${n}`); won[g.st.winner] = (won[g.st.winner] || 0) + 1;
    assert.equal(MafiaView.story(MafiaGame.viewFor(g.st, 0)).match(/<li>/g).length, g.st.story.length);
  }
  assert.ok(won.town > 40 && won.mafia > 40 && won.jester > 10, JSON.stringify(won));
});

test('one phone passed round: private turns in order, the check is shown at once, the vote is a show of hands', () => {
  const g = new MafiaGame({ players: T.map((_, i) => ({ name: 'N' + i, kind: 'human' })), pass: true }, { update: noop, fx: noop }); T.forEach((r, i) => { g.P(i).role = r; });
  g.tick(1e6); assert.equal(g.st.phase, 'roles', 'no clock in the private parts');
  T.forEach((_, i) => g.act(i, { type: 'ready' })); assert.equal(g.st.phase, 'night');
  T.forEach((_, i) => {
    assert.equal(g.act(i, { type: 'passed' }), false); g.act(i, { type: 'pick', t: i === 2 ? 0 : i < 2 ? 5 : i === 3 ? 4 : 0 }); g.act(i, { type: 'done' });
    if (i === 2) assert.equal(MafiaGame.viewFor(g.st, 2).mine.checks[0].mafia, true);
    assert.equal(g.act(i, { type: 'pick', t: 6 }), false, 'locked'); assert.equal(g.st.phase, 'night'); g.act(i, { type: 'passed' });
  });
  assert.equal(g.st.phase, 'dawn'); assert.equal(g.st.died, 5); assert.equal(g.st.checks.length, 1); g.tick(1e6); assert.equal(g.st.phase, 'dawn'); g.skip(); g.skip(); assert.equal(g.st.phase, 'vote');
  assert.equal(g.handsVote(5), false); assert.equal(g.handsVote(0), true); assert.equal(g.st.out, 0); assert.equal(g.P(0).alive, false);
});

/* ---------- the room ---------- */
function room(n, bots = 0) {
  const got = {}, h = new RoomHost({ id: 'h', name: 'Host' }, v => { (got.h ||= []).push(plain(v)); }); h.onLocalEvent = e => (got.h ||= []).push(plain(e));
  for (let i = 1; i < n; i++) h.members.push({ id: 'g' + i, name: 'G' + i, chips: 0, online: true, conn: { send: m => (got['g' + i] ||= []).push(plain(m)), close: noop }, lastSeen: Date.now() });
  h.hostCommand({ t: 'settings', patch: { game: 'mafia', bots, mfJest: true, mfReveal: false } }); h.startGame(); return { h, got, g: h.engine.game };
}
const wait = ms => new Promise(r => setTimeout(r, ms));

test('online: the actual messages to every phone, the host’s screen included, hold only that player’s secrets', async () => {
  const { h, got, g } = room(6, 3); clearInterval(g.timer); assert.equal(g.n, 9); assert.equal(h.capacity(), 12);
  const roleOf = Object.fromEntries(g.st.players.map(p => [p.id, p.role]));
  const people = g.st.players.map((p, i) => [p, i]).filter(([p]) => p.kind === 'human');
  for (let t = 0; t < 4000 && !g.st.over; t++) {
    people.forEach(([p, i]) => { if (p.alive && g.st.phase === 'roles') h.handle(p.id, { t: 'act', a: { type: 'ready' } }); if (p.alive && g.st.phase === 'night') { h.handle(p.id, { t: 'act', a: { type: 'pick', t: MafiaGame.targets(g.st, i)[t % 3] } }); h.handle(p.id, { t: 'act', a: { type: 'done' } }); } if (p.alive && g.st.phase === 'vote') h.handle(p.id, { t: 'act', a: { type: 'vote', t: -1 } }); });
    g.tick(1500); await wait(0);
  }
  assert.ok(g.st.over); let states = 0;
  for (const [id, list] of Object.entries(got)) for (const m of list) {
    const s = m.s || m; if (!s.game) { if (m.t === 'fx' && m.name !== 'winner') assert.equal(m.who, null); continue; } if (s.game.st.over) continue; states++;
    s.game.st.players.forEach(p => { if (p.role) assert.ok(p.id === id || (p.role === 'mafia' && roleOf[id] === 'mafia'), `${id} was told ${p.id} is ${p.role}`); });
    assert.equal(s.game.st.story, null); if (roleOf[id] !== 'detective') assert.equal(s.game.st.mine.checks.length, 0); if (roleOf[id] !== 'mafia') assert.equal(s.game.st.mine.mates.length, 0);
    assert.equal(s.over, null);
  }
  assert.ok(states > 100);
  const o = h.result; assert.ok(o.title.includes('wins')); assert.equal(o.ranking.length, 9); assert.ok(o.winners.length); assert.ok(h.wins.log[0].game === 'Mafia'); h.close();
});

test('online: only the host moves the day on; nobody acts for someone else; watchers see only public facts', async () => {
  const { h, g } = room(5); clearInterval(g.timer); g.startNight(); g.endNight(); const s = g.st;
  h.handle('g1', { t: 'act', a: { type: 'next' } }); assert.equal(s.phase, 'dawn'); h.handle('h', { t: 'act', a: { type: 'next' } }); assert.notEqual(s.phase, 'dawn');
  const v = plain(h.engine.view('stranger')); assert.equal(v.me, -1); assert.equal(v.st.mine, null); assert.ok(v.st.players.every(p => !p.role)); assert.equal(v.you, false); h.close();
});

test('online: leaving hands the seat to a computer with the same role, coming back takes it again', () => {
  const { h, g } = room(6); clearInterval(g.timer); const i = g.st.players.findIndex(p => p.id === 'g2'), role = g.P(i).role;
  g.startNight(); h.removeMember('g2', 'G2 left'); assert.equal(g.P(i).kind, 'cpu'); assert.equal(g.P(i).role, role); g.tick(9000); assert.equal(g.st.done[i], true, 'the computer plays the night');
  h.members.push({ id: 'g2', name: 'G2', chips: 0, online: true, conn: null }); h.engine.presence('g2'); assert.equal(g.P(i).kind, 'human'); assert.equal(h.engine.view('g2').st.mine.role, role); h.close();
});

test('online: a dropped phone is away, a reload keeps roles, picks and the clock, and pause stops the clock', () => {
  const { h, g } = room(6); clearInterval(g.timer); g.startNight(); const t = MafiaGame.targets(g.st, 1)[0]; h.handle('g1', { t: 'act', a: { type: 'pick', t } }); g.tick(1500);
  h.member('g3').online = false; h.engine.presence('g3'); assert.equal(g.P(3).away, true);
  h.handle('h', { t: 'pause', on: true }); const left = g.st.left; g.tick(1500); assert.equal(g.st.left, left); assert.equal(h.engine.view('g1').you, false); h.handle('h', { t: 'pause', on: false });
  const snap = plain(h.snapshot()), b = new RoomHost({ id: 'h', name: 'Host' }, noop, snap), st = b.engine.game.st;
  assert.equal(st.phase, 'night'); assert.equal(st.pick[1], t); assert.equal(st.left, left); assert.deepEqual(st.players.map(p => p.role), g.st.players.map(p => p.role)); b.finishRecovery(); clearInterval(b.engine.game.timer);
  h.hostCommand({ t: 'rematch' }); assert.equal(h.engine.game.st.phase, 'roles'); assert.notEqual(h.engine.game, g); h.close(); b.close();
});

test('a glance at a phone at night says nothing: the same words for every role until the card is held', () => {
  const g = table(T); pick(g, { 1: 4 });
  const text = i => MafiaView.html(MafiaGame.viewFor(g.st, i), {}).replace(/ me | me"| can|disabled|aria-pressed="\w+"/g, '').match(/mf-line">.*?<\/p>/)[0];
  for (const i of [2, 3, 4]) assert.equal(text(i), text(0));
  assert.doesNotMatch(MafiaView.html(MafiaGame.viewFor(g.st, 0), {}), /partner|picked|not again/); assert.match(MafiaView.secret(MafiaGame.viewFor(g.st, 0)), /N1 picked <b>N4/);
});

test('online: no emotes at night or from the dead, and everyone may send them again once it is over', () => {
  const { MafiaRoomEngine } = vm.runInContext('({ MafiaRoomEngine })', ctx), st = { over: false, phase: 'day', players: [{ id: 'a', alive: true }, { id: 'b', alive: false }] };
  const e = Object.assign(Object.create(MafiaRoomEngine.prototype), { game: { st } }), q = () => ['a', 'b', 'watcher'].map(i => e.hushed(i));
  assert.deepEqual(q(), [false, true, true]); st.phase = 'night'; assert.deepEqual(q(), [true, true, true]); st.over = true; assert.deepEqual(q(), [false, false, false]);
});
