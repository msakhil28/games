// Room messages: the host checks who writes, what and how often, keeps the last few and hands them to whoever comes in.  Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), noop = () => {};
let now = 1e12;   // the host's clock, moved on by hand
function world() {
  const ctx = vm.createContext({
    console, JSON, Math, clearTimeout, setInterval, clearInterval, queueMicrotask, setTimeout, Date: class extends Date { static now() { return now; } }, localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    UI: { esc: String }, Store: { fmt: n => '$' + n }, Net: { host: async () => ({ code: 'ABCDE', close: noop }) }, Sfx: new Proxy({}, { get: () => noop }), document: { addEventListener: noop }, matchMedia: () => ({ matches: false }),
    Voice: { VoiceRoster: class { drop() {} view() { return []; } handle() { return { out: [], changed: false }; } } },
  });
  vm.runInContext(['gamelog.js', 'scoreboard.js', 'mafia.js', 'mp-host.js', 'mp-mafia.js'].map(read).join('\n;') + ';this.RoomHost = RoomHost;', ctx);
  return ctx;
}
const plain = x => JSON.parse(JSON.stringify(x));
function phone(host, id, hello = {}) {   // a guest's phone: everything it is sent ends up in `got`
  let data; const p = { got: [], send: m => data(m), of: t => p.got.filter(m => m.t === t) };
  host.accept({ send: m => p.got.push(plain(m)), onData: f => { data = f; }, onClose: noop, close: noop });
  p.send({ t: 'hello', id, name: id, secret: 's' + id, proto: 1, msgs: 1, ...hello }); return p;
}
function room(resume) { const W = world(), host = new W.RoomHost({ id: 'h', name: 'Host' }, noop, resume); host.mine = []; host.onLocalEvent = e => host.mine.push(plain(e)); return { W, host }; }
const say = (p, text, more) => { now += 3000; p.send({ t: 'msg', text, k: 7, ...more }); };

test('everyone gets a message, with the name that belongs to the connection', () => {
  const { host } = room(), mom = phone(host, 'Mom'), dad = phone(host, 'Dad');
  say(mom, 'hello', { from: 'Dad', name: 'Dad', id: 99 });
  for (const m of [mom.of('msg')[0], dad.of('msg')[0], host.mine.find(e => e.t === 'msg')]) { assert.equal(m.m.text, 'hello'); assert.equal(m.m.from, 'Mom'); assert.equal(m.m.name, 'Mom'); assert.equal(m.m.id, 1); }
  host.handle('h', { t: 'msg', text: 'hi all' }); assert.equal(dad.of('msg')[1].m.name, 'Host');
});
test('text is trimmed, shortened and cleaned; nothing empty gets through', () => {
  const { host } = room(), p = phone(host, 'Mom'), last = () => p.of('msg').at(-1).m.text;
  say(p, '  a\n\tb\u0000\u0007c  '); assert.equal(last(), 'a b c');
  say(p, 'x\u202Egnp.exe\u2066'); assert.equal(last(), 'xgnp.exe', 'no marks that turn text around');
  say(p, '👨‍👩‍👧 ok'); assert.equal(last(), '👨‍👩‍👧 ok', 'joined emoji stay whole');
  say(p, '😀'.repeat(400)); assert.equal([...last()].length, 200); assert.ok(last().endsWith('😀'));
  say(p, '<img src=x onerror=alert(1)>'); assert.equal(last(), '<img src=x onerror=alert(1)>', 'kept as text; the screen escapes it');
  const n = p.of('msg').length;
  for (const bad of ['', '   ', '\u200B\u200D', '\n', null, undefined, 5, {}, ['a']]) say(p, bad);
  assert.equal(p.of('msg').length, n); assert.ok(p.of('msgno').every(m => m.why === 'empty' && m.k === 7));
});
test('nobody can flood the room, and the sender is told', () => {
  const { host } = room(), p = phone(host, 'Mom'), q = phone(host, 'Dad'); now += 60000;
  for (let i = 0; i < 40; i++) { p.send({ t: 'msg', text: 'n' + i, k: i }); now += 100; }
  assert.equal(p.of('msg').length, 5); assert.equal(p.of('msgno').length, 35); assert.equal(p.of('msgno')[0].why, 'fast'); assert.equal(q.of('msgno').length, 0);
  q.send({ t: 'msg', text: 'me too' }); assert.equal(q.of('msg').at(-1).m.text, 'me too', 'others are not held back');
  now += 11000; p.send({ t: 'msg', text: 'later' }); assert.equal(p.of('msg').at(-1).m.text, 'later');
});
test('only the last 60 are kept; newcomers get them in parts that fit one message between phones', () => {
  const { host } = room(), p = phone(host, 'Mom');
  assert.deepEqual(p.of('msgs'), [{ t: 'msgs', list: [], first: true, last: true }]);
  for (let i = 1; i <= 75; i++) say(p, i + '😀'.repeat(197));
  assert.equal(host.msgs.length, 60);
  const late = phone(host, 'Late'), parts = late.of('msgs'), all = parts.flatMap(m => m.list);
  assert.equal(all.length, 60); assert.deepEqual([all[0].id, all.at(-1).id], [16, 75]);
  assert.deepEqual([parts[0].first, parts[0].last, parts.at(-1).first, parts.at(-1).last], [true, false, false, true]);
  for (const m of parts) assert.ok(Buffer.byteLength(JSON.stringify(m)) < 16300, 'PeerJS refuses bigger ones');
});
test('the frequent room updates do not carry the messages', async () => {
  const { host } = room(), p = phone(host, 'Mom'); say(p, 'needle'); p.got.length = 0; host.update(); await null; await null;
  assert.ok(p.of('state').length); assert.ok(!JSON.stringify(p.of('state')).includes('needle'));
});
test('messages survive the host’s page reloading, and numbering goes on', async () => {
  const { host } = room(), p = phone(host, 'Mom'); say(p, 'one'); say(p, 'two');
  const { host: back } = room(plain(host.snapshot())); await back.open(); clearInterval(back.pinger);
  assert.deepEqual(back.mine.find(e => e.t === 'msgs').list.map(m => m.text), ['one', 'two'], 'the host’s own screen');
  const again = phone(back, 'Mom'); assert.deepEqual(again.of('msgs')[0].list.map(m => m.text), ['one', 'two']);
  say(again, 'three'); assert.equal(again.of('msg')[0].m.id, 3);
  const old = plain(host.snapshot()); delete old.msgs; assert.equal(room(old).host.msgs.length, 0, 'a room saved by an older app');
});
test('someone removed can’t write; computer players don’t', () => {
  const { host } = room(), p = phone(host, 'Mom'); host.handle('h', { t: 'kick', id: 'Mom' }); say(p, 'still here?'); assert.equal(host.msgs.length, 0);
  host.members.push({ id: 'bot-x', name: 'Bot', bot: true, online: true }); host.handle('bot-x', { t: 'msg', text: 'beep' }); assert.equal(host.msgs.length, 0);
});
test('phones with an older app play on without messages, and the room is told who they are', () => {
  const { host } = room(), old = phone(host, 'Old', { msgs: undefined }), p = phone(host, 'Mom');
  const flag = id => host.viewFor('h').members.find(m => m.id === id).noMsgs;
  assert.equal(flag('Old'), true); assert.equal(flag('Mom'), undefined); assert.equal(flag('h'), undefined);
  assert.match(read('mp-host.js'), /const ROOM_PROTO = 1;/); say(p, 'hi'); assert.ok(old.of('welcome').length);
});
test('Mafia: nobody writes at night, the dead and the watchers never; everyone can once it is over', () => {
  const { host } = room(), ps = ['a', 'b', 'c', 'd'].map(id => phone(host, id));
  host.handle('h', { t: 'settings', patch: { game: 'mafia' } }); host.startGame(); assert.equal(host.phase, 'mafia');
  const e = host.engine, st = e.game.st, late = phone(host, 'late'), sent = p => { const n = host.msgs.length; say(p, 'psst'); return host.msgs.length > n; };
  st.phase = 'night'; for (const p of ps) { assert.equal(sent(p), false); assert.equal(p.of('msgno').at(-1).why, 'hushed'); }
  st.paused = true; assert.equal(sent(ps[0]), false, 'a paused night is still night'); st.paused = false;
  st.phase = 'day'; assert.equal(sent(ps[0]), true); assert.equal(sent(late), false, 'watching');
  st.players[e.seatOf('b')].alive = false; assert.equal(sent(ps[1]), false, 'dead'); assert.equal(ps[2].of('msgno').length, 1, 'only the sender is told');
  st.over = true; for (const p of [...ps, late]) assert.equal(sent(p), true); e.stop();
});
test('the screen escapes text and names, and typing stays out of the game', () => {
  const src = read('messages.js');
  assert.match(src, /<p dir="auto">\$\{esc\(m\.text\)\}<\/p>/); assert.match(src, /<b>\$\{esc\(m\.name\)\}<\/b> <span dir="auto">\$\{esc\(m\.text\)\}/);
  assert.doesNotMatch(src, /\$\{m\.(text|name)\}<|fetch\(|localStorage/); assert.match(src, /e\.key !== 'Escape'\) e\.stopPropagation/);
  assert.match(read('messages.css'), /\.msg-form input \{[^}]*font: \d+ 16px/, 'an iPhone zooms in on anything smaller');
});

test('a tap on the game while messages are open only closes them: it never reaches the game', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'messages.js'), 'utf8');
  assert.match(src, /'pointerdown', e => \{[^]*?close\(\);[^]*?e\.stopPropagation\(\)[^]*?'click', e => \{[^]*?e\.stopPropagation\(\); e\.preventDefault\(\)/);
});
