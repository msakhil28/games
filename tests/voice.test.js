// Voice chat: roster/relay, mesh pairing (glare avoidance), late joiners, mute sync, cleanup and failure paths.
// Every browser API is mocked (no real audio here); see voice.js for the adapter boundary.  Run: node --test tests/*.test.js
const test = require('node:test'), assert = require('node:assert');
const Voice = require('../voice.js');

/* ---------- a fake clock so retry / wait timers are deterministic ---------- */
function clock() {
  let now = 0, q = [], n = 0;
  return {
    setTimeout(f, ms) { const id = ++n; q.push({ id, at: now + (ms || 0), f }); return id; },
    clearTimeout(id) { q = q.filter(t => t.id !== id); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at);
        const t = q[0];
        if (!t || t.at > end) break;
        q.shift(); now = t.at; t.f();
      }
      now = end;
    },
    pending: () => q.length,
    now: () => now,
  };
}
const flush = async (k = 30) => { for (let i = 0; i < k; i++) await new Promise(r => setImmediate(r)); };

/* ---------- mock media + WebRTC ---------- */
let trackN = 0;
class Track { constructor(label) { this.id = 't' + (++trackN); this.kind = 'audio'; this.label = label; this.enabled = true; this.readyState = 'live'; this.onended = null; }
  stop() { this.readyState = 'ended'; } }
class Stream { constructor(tracks) { this.tracks = tracks; this.level = 0.2; } getTracks() { return this.tracks; } getAudioTracks() { return this.tracks.filter(t => t.kind === 'audio'); } }
const registry = new Map();   // sdp token -> pc
let pcN = 0;
class PC {
  constructor(cfg) {
    this.cfg = cfg; this.n = ++pcN; this.trs = []; this.localDescription = null; this.remoteDescription = null;
    this.signalingState = 'stable'; this.connectionState = 'new'; this.closed = false; this.ice = []; this.badIce = 0;
    this.onicecandidate = this.ontrack = this.onconnectionstatechange = this.oniceconnectionstatechange = null;
    PC.all.push(this);
  }
  addTransceiver(t, init) { const tr = { direction: init.direction, sender: { track: typeof t === 'string' ? null : t, async replaceTrack(x) { this.track = x; }, setStreams() {} } }; this.trs.push(tr); return tr; }
  getTransceivers() { return this.trs; }
  async createOffer() { return { type: 'offer', sdp: 'sdp-' + this.n + '-' + this.trs.map(t => t.direction).join() }; }
  async createAnswer() { return { type: 'answer', sdp: 'sdp-' + this.n + '-' + this.trs.map(t => t.direction).join() }; }
  async setLocalDescription(d) {
    if (this.closed) throw new Error('closed');
    this.localDescription = d; registry.set(d.sdp, this);
    this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable';
    setImmediate(() => { if (this.closed) return; [1, 2].forEach(i => this.onicecandidate?.({ candidate: { candidate: 'cand' + i + '@' + this.n, toJSON() { return { candidate: this.candidate }; } } })); this.onicecandidate?.({ candidate: null }); });
    this.maybeUp();
  }
  async setRemoteDescription(d) {
    if (this.closed) throw new Error('closed');
    this.remoteDescription = d; this.remote = registry.get(d.sdp);
    if (d.type === 'offer') { if (!this.trs.length) this.addTransceiver('audio', { direction: 'recvonly' }); this.signalingState = 'have-remote-offer'; }
    else this.signalingState = 'stable';
    this.maybeUp();
  }
  async addIceCandidate(c) { if (!this.remoteDescription) { this.badIce++; throw new Error('no remote description'); } this.ice.push(c); }
  maybeUp() {
    if (!(this.localDescription && this.remoteDescription && this.signalingState === 'stable')) return;
    setImmediate(() => {
      if (this.closed) return;
      const r = this.remote, sending = r && r.trs.some(t => t.sender.track && t.direction !== 'recvonly' && t.direction !== 'inactive');
      const bad = PC.failAll;
      if (sending && !bad) { const tr = r.trs[0].sender.track, s = new Stream([new Track('remote:' + tr.label)]); this.ontrack?.({ track: s.tracks[0], streams: [s] }); }
      this.setState(bad ? 'failed' : 'connected');
    });
  }
  setState(s) { this.connectionState = s; this.onconnectionstatechange?.(); }
  close() { this.closed = true; this.connectionState = 'closed'; }
}
PC.all = []; PC.failAll = false;

function adapter(opts = {}) {
  const A = {
    clock: opts.clock || clock(), audios: [], removed: [], ctxs: [], gumCalls: 0, streams: [],
    supported: () => opts.supported !== false,
    canCapture: () => opts.secure !== false,
    async getUserMedia(c) {
      A.gumCalls++; A.lastConstraints = c;
      if (opts.gumGate) await opts.gumGate;
      if (opts.gumError) { const e = new Error(opts.gumError); e.name = opts.gumError; throw e; }
      const s = new Stream([new Track('mic:' + opts.name)]); A.streams.push(s); return s;
    },
    createPC: cfg => new PC(cfg),
    newStream: t => new Stream(t),
    createAudioContext() {
      const ctx = { state: 'running', closed: false, sources: [],
        resume: async () => {}, close() { this.closed = true; this.state = 'closed'; },
        createMediaStreamSource(ms) { const s = { ms, connect() {}, disconnect() { this.off = true; } }; this.sources.push(s); return s; },
        createAnalyser() { return { fftSize: 512, src: null, getFloatTimeDomainData(buf) { const lvl = A.levelOf ? A.levelOf() : 0.2; for (let i = 0; i < buf.length; i++) buf[i] = i % 2 ? lvl : -lvl; } }; } };
      A.ctxs.push(ctx); return ctx;
    },
    createAudio() { const a = { muted: false, volume: 1, paused: true, srcObject: null, play() { this.paused = false; return opts.autoplayBlocked ? Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })) : Promise.resolve(); }, pause() { this.paused = true; }, removeAttribute() {} }; A.audios.push(a); return a; },
    unlockAudio: a => { a.unlocked = true; },
    removeAudio: a => { a.srcObject = null; A.removed.push(a); },
    iceServers: () => [],
  };
  A.timers = A.clock;
  return A;
}

/* ---------- a simulated room: the host's roster relays messages between the clients ---------- */
function room(ids, opts = {}) {
  const roster = new Voice.VoiceRoster(opts.max);
  const clk = clock();
  const log = [], clients = {}, adapters = {}, announced = [], down = new Set();
  const deliver = (to, m) => setImmediate(() => { if (!down.has(to)) clients[to]?.onSignal(m); });
  const broadcast = () => { const v = roster.view(); setImmediate(() => ids.forEach(id => { if (!down.has(id)) clients[id]?.setRoster(v); })); };
  const hostHandle = (from, msg) => {
    log.push({ from, ...msg });
    const r = roster.handle(from, msg);
    r.out.forEach(([to, m]) => deliver(to, m));
    if (r.changed) broadcast();
  };
  for (const id of ids) {
    adapters[id] = adapter({ clock: clk, name: id, ...(opts.per?.[id] || {}) });
    clients[id] = Voice.createClient({ myId: id, adapter: adapters[id], announce: (k, who) => announced.push([id, k, who]),
      send: m => { if (!down.has(id)) setImmediate(() => hostHandle(id, m)); } });
  }
  return {
    roster, clients, adapters, log, announced, clk,
    // the room data connection of `id` dropped (host forgets them) / came back
    drop(id) { down.add(id); if (roster.drop(id)) broadcast(); clients[id].linkDown(); },
    restore(id) { down.delete(id); clients[id].linkRestored(); setImmediate(() => clients[id].setRoster(roster.view())); },
  };
}
const connectedTo = c => [...c._peers.values()].filter(p => p.state === 'connected').map(p => p.id).sort();
const offers = log => log.filter(m => m.k === 'sig' && m.d.type === 'offer');

/* ---------- pure helpers ---------- */
test('shouldCall: exactly one side of every pair makes the offer', () => {
  const ids = ['p-a1', 'p-zz', 'p-09', 'p-k', 'A', 'b', 'p-a10', 'p-a2'];
  for (const a of ids) for (const b of ids) if (a !== b) assert.equal(Voice.shouldCall(a, b) + Voice.shouldCall(b, a), 1, a + ' / ' + b);
});

test('level meter: fast attack, hold, hysteresis and release', () => {
  const m = Voice.createMeter();
  assert.equal(m.push(0).speaking, false);
  let r;
  for (let i = 0; i < 2; i++) r = m.push(0.1, 100);
  assert.ok(r.speaking, 'speaks within 200 ms of loud input');
  r = m.push(0, 100); assert.ok(r.speaking, 'still speaking: level above the lower threshold, or within the hold time');
  for (let i = 0; i < 3; i++) r = m.push(0, 100);
  for (let i = 0; i < 20; i++) r = m.push(0, 100);
  assert.equal(r.speaking, false); assert.ok(r.level < 0.001);
  const q = Voice.createMeter();
  for (let i = 0; i < 30; i++) r = q.push(0.01, 100);   // quiet background noise never counts as speech
  assert.equal(r.speaking, false);
  // time-based smoothing: two 50 ms samples == one 100 ms sample
  const m100 = Voice.createMeter(), m50 = Voice.createMeter();
  m100.push(0.2, 100); m50.push(0.2, 50); m50.push(0.2, 50);
  assert.ok(Math.abs(m100.level - m50.level) < 1e-9);
  assert.ok(Math.abs(Voice.rms([0.5, -0.5, 0.5, -0.5]) - 0.5) < 1e-9);
  assert.equal(Voice.rms([]), 0);
});

test('getUserMedia errors become friendly codes', () => {
  const c = n => Voice.classify({ name: n });
  assert.equal(c('NotAllowedError'), 'denied'); assert.equal(c('SecurityError'), 'denied');
  assert.equal(c('NotFoundError'), 'nomic'); assert.equal(c('OverconstrainedError'), 'nomic');
  assert.equal(c('NotReadableError'), 'busy'); assert.equal(c('Weird'), 'failed');
  for (const k of ['denied', 'nomic', 'busy', 'insecure', 'failed', 'unsupported', 'full', 'ended']) assert.ok(Voice.MESSAGES[k]);
  assert.ok(Voice.canListenAfter('denied') && !Voice.canListenAfter('unsupported') && !Voice.canListenAfter('full'));
});

test('roster: join / state / leave / cap, and the relay only connects two people who are both in voice', () => {
  const r = new Voice.VoiceRoster(3);
  assert.deepEqual(r.handle('a', { k: 'join', muted: false }), { changed: true, out: [] });
  assert.equal(r.handle('a', { k: 'join' }).changed, false, 'repeat join is a no-op');
  r.handle('b', { k: 'join', listen: true });
  assert.equal(r.handle('a', { k: 'state', muted: true }).changed, true);
  assert.deepEqual(r.view(), [{ id: 'a', muted: true, deaf: false, listen: false }, { id: 'b', muted: false, deaf: false, listen: true }]);
  assert.deepEqual(r.handle('a', { k: 'sig', to: 'b', d: { type: 'offer', sid: 1, sdp: 'x' } }).out, [['b', { t: 'vc', k: 'sig', from: 'a', d: { type: 'offer', sid: 1, sdp: 'x' } }]]);
  assert.deepEqual(r.handle('a', { k: 'sig', to: 'c', d: {} }).out, [], 'not to someone outside voice');
  assert.deepEqual(r.handle('c', { k: 'sig', to: 'a', d: {} }).out, [], 'not from someone outside voice');
  assert.deepEqual(r.handle('a', { k: 'sig', to: 'a', d: {} }).out, [], 'not to yourself');
  assert.deepEqual(r.handle('a', { k: 'sig', to: 'b', d: { sdp: 'x'.repeat(30000) } }).out, [], 'oversized payload dropped');
  assert.deepEqual(r.handle('a', { k: 'sig', to: 'b', d: 'str' }).out, []);
  r.handle('c', { k: 'join' });
  assert.deepEqual(r.handle('d', { k: 'join' }), { changed: false, out: [['d', { t: 'vc', k: 'full', max: 3 }]] });
  assert.equal(r.handle('b', { k: 'leave' }).changed, true);
  assert.equal(r.drop('zz'), false); assert.equal(r.drop('c'), true);
  assert.deepEqual(r.view().map(e => e.id), ['a']);
  assert.equal(r.handle('a', null).changed, false); assert.equal(r.handle('a', { k: 'bogus' }).changed, false);
});

/* ---------- the mesh ---------- */
test('three people join: one offer per pair (lower id calls), everyone hears everyone', async () => {
  const R = room(['p-c', 'p-a', 'p-b']);
  for (const id of ['p-c', 'p-a', 'p-b']) assert.equal(await R.clients[id].join(), true);
  await flush();
  for (const id of ['p-a', 'p-b', 'p-c']) assert.deepEqual(connectedTo(R.clients[id]), ['p-a', 'p-b', 'p-c'].filter(x => x !== id), id);
  const o = offers(R.log).map(m => m.from + '>' + m.to).sort();
  assert.deepEqual(o, ['p-a>p-b', 'p-a>p-c', 'p-b>p-c']);
  // constraints: audio only, mono, with the browser's voice processing on
  assert.deepEqual(R.adapters['p-a'].lastConstraints, { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false });
  // remote audio is playing in an (unlocked) audio element
  const a = R.clients['p-a']._peers.get('p-b').audio;
  assert.ok(a && a.srcObject && !a.paused && a.unlocked);
  // level meters see everyone (local + 2 remote)
  const lv = R.clients['p-a'].tick(100);
  assert.deepEqual(Object.keys(lv).sort(), ['p-a', 'p-b', 'p-c']);
  assert.ok(Object.values(lv).every(x => x.speaking));
  // ICE candidates were exchanged and none arrived before a remote description
  assert.ok(PC.all.every(pc => pc.badIce === 0));
  assert.ok(R.clients['p-b']._peers.get('p-c').pc.ice.length >= 2);
  for (const id in R.clients) R.clients[id].leave();
});

test('late joiner connects to everyone already in voice; announcements fire', async () => {
  const R = room(['p-1', 'p-3', 'p-2']);
  await R.clients['p-1'].join(); await R.clients['p-3'].join(); await flush();
  assert.deepEqual(connectedTo(R.clients['p-1']), ['p-3']);
  const before = offers(R.log).length;
  await R.clients['p-2'].join(); await flush();
  assert.deepEqual(connectedTo(R.clients['p-2']), ['p-1', 'p-3']);
  assert.deepEqual(connectedTo(R.clients['p-3']), ['p-1', 'p-2']);
  assert.deepEqual(offers(R.log).slice(before).map(m => m.from + '>' + m.to).sort(), ['p-1>p-2', 'p-2>p-3']);
  assert.ok(R.announced.some(([who, k, id]) => who === 'p-1' && k === 'join' && id === 'p-2'));
  for (const id in R.clients) R.clients[id].leave();
});

test('leaving voice stops the mic, closes every connection, removes audio and closes the AudioContext', async () => {
  const R = room(['p-a', 'p-b', 'p-c']);
  for (const id of ['p-a', 'p-b', 'p-c']) await R.clients[id].join();
  await flush();
  const A = R.adapters['p-b'], c = R.clients['p-b'];
  const pcs = [...c._peers.values()].map(p => p.pc), auds = [...c._peers.values()].map(p => p.audio);
  c.leave(); await flush();
  assert.equal(c.status().phase, 'off');
  assert.ok(A.streams[0].getTracks().every(t => t.readyState === 'ended'), 'mic track stopped');
  assert.ok(pcs.every(pc => pc.closed));
  assert.ok(auds.every(a => A.removed.includes(a)) && A.audios.every(a => A.removed.includes(a)), 'every audio element removed');
  assert.ok(A.ctxs.every(x => x.closed));
  assert.ok(A.ctxs[0].sources.every(s => s.off), 'analyser sources disconnected');
  assert.equal(c._peers.size, 0);
  assert.deepEqual(R.roster.view().map(e => e.id), ['p-a', 'p-c']);
  assert.deepEqual(connectedTo(R.clients['p-a']), ['p-c'], 'the others drop their link to the leaver');
  assert.ok(R.announced.some(([who, k, id]) => who === 'p-a' && k === 'leave' && id === 'p-b'));
  R.clients['p-a'].leave(); R.clients['p-c'].leave();
  assert.equal(R.clk.pending(), 0, 'no timers left behind');
});

test('mute and deafen: track disabled, state synced to everyone, deafen silences all audio and restores mute', async () => {
  const R = room(['p-a', 'p-b']);
  await R.clients['p-a'].join(); await R.clients['p-b'].join(); await flush();
  const a = R.clients['p-a'], track = R.adapters['p-a'].streams[0].tracks[0];
  a.setMuted(true); await flush();
  assert.equal(track.enabled, false);
  assert.equal(R.clients['p-b'].status().roster.find(e => e.id === 'p-a').muted, true);
  assert.equal(R.clients['p-b'].tick(100)['p-a'].level < 0.2, true, 'a muted person is not drawn as speaking');
  a.setDeaf(true); await flush();
  assert.ok(a._peers.get('p-b').audio.muted, 'remote audio muted while deafened');
  assert.equal(a.status().muted, true);
  a.setDeaf(false); await flush();
  assert.equal(a._peers.get('p-b').audio.muted, false);
  assert.equal(a.status().muted, true, 'was muted before deafen -> still muted');
  a.setMuted(false); await flush();
  assert.equal(track.enabled, true);
  assert.deepEqual(R.roster.view().find(e => e.id === 'p-a'), { id: 'p-a', muted: false, deaf: false, listen: false });
  // per-person mute and volume are local only
  a.setPeerMuted('p-b', true); a.setPeerVolume('p-b', 0.4);
  const out = a._peers.get('p-b').audio;
  assert.equal(out.muted, true); assert.equal(out.volume, 0.4);
  assert.equal(R.roster.view().find(e => e.id === 'p-b').muted, false);
  a.leave(); R.clients['p-b'].leave();
});

test('permission denied: no join sent, nothing left open; listen-only still works and hears others', async () => {
  const R = room(['p-a', 'p-b'], { per: { 'p-a': { gumError: 'NotAllowedError' } } });
  await R.clients['p-b'].join();
  assert.equal(await R.clients['p-a'].join(), false);
  await flush();
  const st = R.clients['p-a'].status();
  assert.equal(st.phase, 'off'); assert.equal(st.error, 'denied');
  assert.ok(!R.log.some(m => m.from === 'p-a' && m.k === 'join'));
  assert.ok(R.adapters['p-a'].ctxs.every(c => c.closed));
  assert.equal(await R.clients['p-a'].join({ listen: true }), true);
  await flush();
  assert.equal(R.adapters['p-a'].gumCalls, 1, 'listen-only never asks for the mic');
  assert.deepEqual(R.roster.view().find(e => e.id === 'p-a'), { id: 'p-a', muted: false, deaf: false, listen: true });
  assert.deepEqual(connectedTo(R.clients['p-a']), ['p-b']);
  const tr = R.clients['p-a']._peers.get('p-b').pc.getTransceivers()[0];
  assert.equal(tr.direction, 'recvonly');
  assert.ok(R.clients['p-a']._peers.get('p-b').audio.srcObject, 'the listener receives p-b');
  assert.ok(!R.clients['p-b']._peers.get('p-a').stream, 'nothing is received from the listener');
  R.clients['p-a'].setMuted(true);
  assert.equal(R.clients['p-a'].status().muted, false, 'a listener has nothing to mute');
  R.clients['p-a'].leave(); R.clients['p-b'].leave();
});

test('no microphone, insecure page, unsupported browser', async () => {
  const R = room(['p-a', 'p-b', 'p-c'], { per: { 'p-a': { gumError: 'NotFoundError' }, 'p-b': { secure: false }, 'p-c': { supported: false } } });
  assert.equal(await R.clients['p-a'].join(), false); assert.equal(R.clients['p-a'].status().error, 'nomic');
  assert.equal(await R.clients['p-b'].join(), false); assert.equal(R.clients['p-b'].status().error, 'insecure');
  assert.equal(R.adapters['p-b'].gumCalls, 0);
  assert.equal(await R.clients['p-c'].join({ listen: true }), false); assert.equal(R.clients['p-c'].status().error, 'unsupported');
  await flush();
  assert.equal(R.roster.view().length, 0);
});

test('voice is capped: the 9th person is told it is full and their mic is released', async () => {
  const ids = Array.from({ length: 9 }, (_, i) => 'p-' + i);
  const R = room(ids);
  for (const id of ids.slice(0, 8)) await R.clients[id].join();
  await flush(60);
  assert.equal(R.roster.view().length, 8);
  assert.equal(connectedTo(R.clients['p-0']).length, 7);
  assert.equal(offers(R.log).length, 28, '8 people -> 28 pairs -> 28 offers');
  await R.clients['p-8'].join(); await flush();
  const st = R.clients['p-8'].status();
  assert.equal(st.phase, 'off'); assert.equal(st.error, 'full');
  assert.ok(R.adapters['p-8'].streams[0].tracks.every(t => t.readyState === 'ended'));
  ids.forEach(id => R.clients[id].leave());
});

test('glare: an offer from the side that should be answering is ignored while our own call is in progress', async () => {
  const R = room(['p-a', 'p-b']);
  await R.clients['p-a'].join(); await R.clients['p-b'].join(); await flush();
  const p = R.clients['p-a']._peers.get('p-b'), pc = p.pc;
  R.clients['p-a'].onSignal({ t: 'vc', k: 'sig', from: 'p-b', d: { type: 'offer', sid: 'rogue', sdp: 'x' } });
  await flush();
  assert.equal(R.clients['p-a']._peers.get('p-b').pc, pc, 'kept our own connection');
  // and duplicates of a known offer don't restart anything on the answering side
  const q = R.clients['p-b']._peers.get('p-a');
  R.clients['p-b'].onSignal({ t: 'vc', k: 'sig', from: 'p-a', d: { type: 'offer', sid: q.sid, sdp: 'again' } });
  await flush();
  assert.equal(R.clients['p-b']._peers.get('p-a'), q);
  // stale answers / candidates for an old session are ignored
  R.clients['p-a'].onSignal({ t: 'vc', k: 'sig', from: 'p-b', d: { type: 'ice', sid: 'old', c: { candidate: 'zzz' } } });
  assert.ok(!pc.ice.some(c => c.candidate === 'zzz'));
  R.clients['p-a'].leave(); R.clients['p-b'].leave();
});

test('reconnect: room link drops (peers closed, mic kept), comes back, voice rejoins automatically', async () => {
  const R = room(['p-a', 'p-b', 'p-c']);
  for (const id of ['p-a', 'p-b', 'p-c']) await R.clients[id].join();
  await flush();
  R.drop('p-b'); await flush();
  assert.equal(R.clients['p-b']._peers.size, 0);
  assert.equal(R.clients['p-b'].status().phase, 'on');
  assert.equal(R.adapters['p-b'].streams[0].tracks[0].readyState, 'live', 'mic kept while reconnecting');
  assert.deepEqual(connectedTo(R.clients['p-a']), ['p-c']);
  R.restore('p-b'); await flush(60);
  assert.deepEqual(R.roster.view().map(e => e.id).sort(), ['p-a', 'p-b', 'p-c']);
  assert.deepEqual(connectedTo(R.clients['p-b']), ['p-a', 'p-c']);
  assert.deepEqual(connectedTo(R.clients['p-a']), ['p-b', 'p-c']);
  for (const id in R.clients) R.clients[id].leave();
});

test('a failed connection is retried with a fresh session; the answering side asks the caller to retry', async () => {
  const R = room(['p-a', 'p-b']);
  await R.clients['p-a'].join(); await R.clients['p-b'].join(); await flush();
  const p = R.clients['p-a']._peers.get('p-b');
  p.pc.setState('failed');
  assert.equal(R.clients['p-a'].status().peers['p-b'].state, 'failed');
  R.clk.advance(1000); await flush();
  const p2 = R.clients['p-a']._peers.get('p-b');
  assert.notEqual(p2, p); assert.notEqual(p2.sid, p.sid); assert.ok(p.pc.closed);
  assert.equal(p2.state, 'connected');
  // the callee side notices first ('disconnected' that doesn't recover) and sends 'restart'
  const q = R.clients['p-b']._peers.get('p-a');
  q.pc.setState('disconnected');
  R.clk.advance(6000); R.clk.advance(1000); await flush();
  assert.ok(R.log.some(m => m.from === 'p-b' && m.k === 'sig' && m.d.type === 'restart'));
  assert.equal(R.clients['p-b'].status().peers['p-a'].state, 'connected');
  assert.notEqual(R.clients['p-b']._peers.get('p-a').sid, q.sid);
  R.clients['p-a'].leave(); R.clients['p-b'].leave();
});

test('gives up after repeated failures instead of looping forever', async () => {
  const R = room(['p-a', 'p-b']);
  await R.clients['p-a'].join(); await R.clients['p-b'].join(); await flush();
  PC.failAll = true;   // every new connection fails from now on (e.g. a strict NAT without TURN)
  try {
    R.clients['p-a']._peers.get('p-b').pc.setState('failed');
    for (let i = 0; i < 10; i++) { R.clk.advance(10000); await flush(); }
    const before = offers(R.log).length;
    assert.ok(before <= 1 + 5 + 5, 'bounded retries: ' + before);
    R.clk.advance(60000); await flush();
    assert.equal(offers(R.log).length, before, 'no more offers once both sides gave up');
    assert.equal(R.clients['p-a'].status().peers['p-b'].state, 'failed');
  } finally { PC.failAll = false; }
  R.clients['p-a'].leave(); R.clients['p-b'].leave();
});

test('leaving while the permission prompt is still open releases the mic when it arrives', async () => {
  let open; const gate = new Promise(r => { open = r; });
  const R = room(['p-a'], { per: { 'p-a': { gumGate: gate } } });
  const j = R.clients['p-a'].join();
  assert.equal(R.clients['p-a'].status().phase, 'starting');
  R.clients['p-a'].leave();
  open(); assert.equal(await j, false);
  assert.ok(R.adapters['p-a'].streams[0].tracks.every(t => t.readyState === 'ended'));
  await flush();
  assert.ok(!R.log.some(m => m.k === 'join'));
});

test('autoplay blocked: the UI is asked for a tap, and the tap resumes playback', async () => {
  const R = room(['p-a', 'p-b'], { per: { 'p-a': { autoplayBlocked: true } } });
  await R.clients['p-a'].join(); await R.clients['p-b'].join(); await flush();
  assert.equal(R.clients['p-a'].status().needsTap, true);
  R.clients['p-a'].tapToPlay();
  assert.equal(R.clients['p-a'].status().needsTap, false);
  R.clients['p-a'].leave(); R.clients['p-b'].leave();
});

test('a lost offer is recovered: the answering side asks again after a few seconds', async () => {
  const R = room(['p-a', 'p-b']);
  await R.clients['p-a'].join(); await flush();
  // swallow p-a's first offer
  const orig = R.clients['p-b'].onSignal; let dropped = 0;
  R.clients['p-b'].onSignal = m => { if (m.d?.type === 'offer' && !dropped++) return; orig(m); };
  await R.clients['p-b'].join(); await flush();
  assert.equal(R.clients['p-b']._peers.size, 0);
  R.clk.advance(5000); await flush();
  assert.deepEqual(connectedTo(R.clients['p-b']), ['p-a']);
  R.clients['p-a'].leave(); R.clients['p-b'].leave();
  assert.equal(R.clk.pending(), 0);
});

test('microphone unplugged mid-call: switch to listening only and tell the room', async () => {
  const R = room(['p-a', 'p-b']);
  await R.clients['p-a'].join(); await R.clients['p-b'].join(); await flush();
  const t = R.adapters['p-a'].streams[0].tracks[0];
  t.onended();
  await flush();
  const st = R.clients['p-a'].status();
  assert.equal(st.listen, true); assert.equal(st.error, 'ended'); assert.equal(t.readyState, 'ended');
  assert.equal(R.roster.view().find(e => e.id === 'p-a').listen, true);
  R.clients['p-a'].leave(); R.clients['p-b'].leave();
});
