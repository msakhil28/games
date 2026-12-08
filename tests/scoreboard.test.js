// Family scoreboard: placement points, ties, teams, persistence and the size cap.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');

const ctx = vm.createContext({ console, JSON, Math, Date });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'scoreboard.js'), 'utf8') + ';this.Scoreboard = Scoreboard;', ctx);
const { Scoreboard } = ctx;
const fakeStore = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, m }; };
const R = (name, place, extra = {}) => ({ id: 'id-' + name, name, place, ...extra });

test('points: 3 / 2 / 1 with three or more, 3 / 1 when only two are playing', () => {
  assert.deepEqual([1, 2, 3, 4].map(p => Scoreboard.pointsFor(p, 4)), [3, 2, 1, 0]);
  assert.deepEqual([1, 2, 3].map(p => Scoreboard.pointsFor(p, 3)), [3, 2, 1]);
  assert.deepEqual([1, 2].map(p => Scoreboard.pointsFor(p, 2)), [3, 1]);
});

test('place(): ties share a place and the next place is skipped', () => {
  const r = Scoreboard.place([{ n: 'a', s: 9 }, { n: 'b', s: 9 }, { n: 'c', s: 5 }, { n: 'd', s: 1 }], x => x.s);
  assert.deepEqual(r.map(x => x.place), [1, 1, 3, 4]);
});

test('award(): points, wins and games accumulate by NAME across games', () => {
  const b = Scoreboard.blank();
  Scoreboard.award(b, [R('Mom', 1), R('Dad', 2), R('Sis', 3), R('Uncle', 4)]);
  Scoreboard.award(b, [R('Dad', 1), R('Mom', 2)]);
  const v = Scoreboard.view(b);
  assert.deepEqual(v.map(e => [e.name, e.pts, e.wins, e.games]), [['Dad', 5, 1, 2], ['Mom', 4, 1, 2], ['Sis', 1, 0, 1], ['Uncle', 0, 0, 1]]);
});

test('award(): every teammate gets the team placement; computer players are never scored', () => {
  const b = Scoreboard.blank();
  const gained = Scoreboard.award(b, [R('A', 1, { team: 0 }), R('C', 1, { team: 0 }), R('B', 2, { team: 1 }), R('D', 2, { team: 1 }), R('Ace 🤖', 3, { team: 2, bot: true })]);
  assert.deepEqual({ ...gained }, { A: 3, C: 3, B: 2, D: 2 });
  assert.equal(Object.keys(b.players).length, 4);
  // two teams only: the losing side still gets 1
  const b2 = Scoreboard.blank();
  assert.deepEqual({ ...Scoreboard.award(b2, [R('A', 1, { team: 0 }), R('B', 2, { team: 1 })]) }, { A: 3, B: 1 });
});

test('award(): tied players share the points of the place', () => {
  const b = Scoreboard.blank();
  const g = Scoreboard.award(b, [R('A', 1), R('B', 1), R('C', 3)]);
  assert.deepEqual({ ...g }, { A: 3, B: 3, C: 1 });
});

test('persistence: round-trips through storage, survives corrupt data, and is keyed by lower-case name', () => {
  const st = fakeStore(), b = Scoreboard.blank();
  Scoreboard.award(b, [R('Mom', 1), R('Dad', 2)]);
  Scoreboard.save(b, st);
  assert.ok(st.m[Scoreboard.KEY]);
  assert.equal(Scoreboard.KEY, 'cardroom.scoreboard.v1');
  const again = Scoreboard.load(st);
  Scoreboard.award(again, [R('mom', 2), R('Dad', 1)]);
  const v = Scoreboard.view(again);
  assert.equal(v.length, 2);
  assert.equal(v.find(e => e.name === 'mom').games, 2);   // same person, new spelling of the name
  st.setItem(Scoreboard.KEY, '{not json');
  assert.equal(Scoreboard.view(Scoreboard.load(st)).length, 0);
  assert.equal(Scoreboard.view(Scoreboard.load({ getItem() { throw new Error('denied'); } })).length, 0);
});

test('cap: the list never grows past the limit and the longest-idle players go first', () => {
  const b = Scoreboard.blank();
  for (let i = 0; i < Scoreboard.CAP + 10; i++) Scoreboard.award(b, [R('P' + i, 1), R('Q' + i, 2)], 1000 + i);
  assert.ok(Object.keys(b.players).length <= Scoreboard.CAP);
  assert.ok(!b.players.p0);
  assert.ok(b.players['q' + (Scoreboard.CAP + 9)]);
});
