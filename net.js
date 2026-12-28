// Networking for multiplayer rooms.
// Default transport: WebRTC data channels via PeerJS (uses the free public PeerJS signaling server,
// so no backend is needed). The host's device runs the game; guests connect to it with a room code.
// Testing transports (URL query): ?transport=local  -> BroadcastChannel between tabs of one browser
//                                 ?peerhost=HOST&peerport=PORT -> a self-hosted PeerJS server (add &turn=URL for a relay list, &relay=1 to allow only the relay)
// The last room this device joined, remembered across closing the app so a one-tap "Rejoin" is possible.
// Pure helpers (storage is passed in) so they can be tested without a browser.
const RoomMemory = (() => {
  const KEY = 'cardroom.lastRoom', TTL = 6 * 3600 * 1000;
  return {
    KEY, TTL,
    save(store, code, name, now = Date.now()) { try { store.setItem(KEY, JSON.stringify({ code, name: name || '', at: now })); } catch {} },
    load(store, now = Date.now()) {
      try {
        const r = JSON.parse(store.getItem(KEY) || 'null');
        if (r && /^[A-Z0-9]{5}$/.test(r.code) && now - r.at < TTL && now - r.at >= -60000) return { code: r.code, name: String(r.name || ''), at: r.at };
        if (r) store.removeItem(KEY);
      } catch {}
      return null;
    },
    clear(store) { try { store.removeItem(KEY); } catch {} },
  };
})();

// How long and how often a guest keeps trying to get back into a room after the connection drops.
const RoomRetry = {
  WINDOW: 10 * 60 * 1000,   // give up after about ten minutes
  delay(n) { return n <= 1 ? 500 : n <= 4 ? 1000 : n <= 10 ? 3000 : n <= 30 ? 5000 : 10000; },   // quick at first (the host may just be reloading), then gentle: 3s, 5s, 10s
  since(ms) {   // "45s", "1m 20s", "6m"
    const s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60);
    return m < 1 ? `${s}s` : s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  },
};

// Who this tab is. The first tab uses the identity kept in localStorage, so closing and reopening the app keeps its seat and its hosted
// room. A second tab opened while the first one is using multiplayer gets its own identity and storage (sessionStorage): two tabs with
// one identity would take over each other's room and rename each other. A Web Lock, held while a tab uses an identity, tells which is free.
const Ident = (() => {
  const LOCAL = new URLSearchParams(location.search).get('transport') === 'local';   // test mode: every tab is a different player
  const KEY = 'cardroom.clientId', TAB = 'cardroom.ownTab';
  const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
  const flag = () => { try { return sessionStorage.getItem(TAB) === '1'; } catch { return false; } };
  let store = LOCAL || flag() ? sessionStorage : localStorage, held = null, asking = null;
  const idOf = s => { let id = s.getItem(KEY); if (!id) s.setItem(KEY, id = 'p-' + rnd(8)); return id; };
  const secretOf = s => { let v = s.getItem('cardroom.secret'); if (!v) s.setItem('cardroom.secret', v = 's-' + rnd(12)); return v; };
  // hold the lock for this id until release(); false when another tab has it. A page that is reloading waits a moment for its old self to let go.
  const take = (id, wait) => new Promise(done => {
    const ac = new AbortController(), t = wait ? setTimeout(() => ac.abort(), wait) : 0;
    navigator.locks.request('cardroom.id.' + id, wait ? { signal: ac.signal } : { ifAvailable: true }, lock => {
      clearTimeout(t); if (!lock) return done(false);
      return new Promise(free => { held = free; done(true); });
    }).catch(() => done(false));
  });
  async function claim() {
    if (LOCAL || held || !navigator.locks) return;
    if (flag() && !sessionStorage.getItem('cardroom.host') && !sessionStorage.getItem('cardroom.session') && await take(idOf(localStorage), 0)) {   // the other tab is gone and this one has no room of its own: be the main player again
      sessionStorage.removeItem(TAB); store = localStorage; return;
    }
    const nav = performance.getEntriesByType?.('navigation')[0]?.type;
    if (await take(idOf(store), nav === 'reload' || nav === 'back_forward' ? 1500 : 150)) return;
    for (const k of Object.keys(sessionStorage)) if (k.startsWith('cardroom.')) sessionStorage.removeItem(k);   // a duplicated tab starts with a copy of the other tab's storage
    sessionStorage.setItem(TAB, '1'); store = sessionStorage;
    await take(idOf(store), 0);
  }
  return {
    get store() { return store; }, get id() { return idOf(store); }, get secret() { return secretOf(store); },
    get ownTab() { return !LOCAL && store !== localStorage; },
    claim() { return asking ||= claim().catch(() => {}).finally(() => { asking = null; }); },
    release() { held?.(); held = null; },
  };
})();

// Where phones look for a way to each other (ICE servers).
// STUN tells a phone its public address; that is enough on most home Wi-Fi and mobile networks. When a network or VPN blocks direct
// connections, traffic has to go through a relay (TURN), and when it blocks UDP altogether, through a relay that also speaks TCP or TLS.
// RELAY_URL: an https address that returns { iceServers: [...] } or a plain list of them, fetched when a room is made or joined, e.g.
//   https://YOUR-APP.metered.live/api/v1/turn/credentials?apiKey=YOUR-TURN-KEY      (this key is meant to be public; never put a secret key here)
//   or a small Cloudflare Worker that asks Cloudflare's TURN service for short-lived credentials.
// While it is empty (or can't be reached) the shared public PeerJS relays are used: they are best effort, with no promise that they are up.
const Ice = (() => {
  const RELAY_URL = '';
  const q = new URLSearchParams(location.search), url = (q.get('peerhost') && q.get('turn')) || RELAY_URL;   // ?turn= only works together with a test server
  const STUN = { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] };
  const SHARED = { urls: ['eu-0', 'us-0'].flatMap(h => [`turn:${h}.turn.peerjs.com:3478`, `turn:${h}.turn.peerjs.com:3478?transport=tcp`]), username: 'peerjs', credential: 'peerjsp' };
  const config = { iceServers: [STUN, SHARED], iceTransportPolicy: q.get('peerhost') && q.get('relay') ? 'relay' : 'all', sdpSemantics: 'unified-plan' };   // one object, kept by every Peer: refreshing it reaches the next connection
  let at = 0, busy = null;
  function parse(j) {   // keep what a browser accepts; port 53 is blocked by browsers and only wastes time
    const list = Array.isArray(j) ? j : [].concat(j?.iceServers || []);
    return list.map(s => ({ ...s, urls: [].concat(s?.urls || s?.url || []).filter(u => /^(stun|turns?):/.test(u) && !/:53(\?|$)/.test(u)) })).filter(s => s.urls.length)
      .map(({ urls, username, credential }) => (username ? { urls, username, credential } : { urls }));
  }
  async function refresh() {
    if (!url || (at && Date.now() - at < 30 * 60000)) return;
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 4000);
    try {
      const r = await fetch(url, { signal: ac.signal, cache: 'no-store' }); if (!r.ok) throw Error('HTTP ' + r.status);
      const got = parse(await r.json()); if (!got.some(s => s.username)) throw Error('no relay in the answer');
      config.iceServers = [STUN, ...got]; at = Date.now();
    } catch (e) { console.warn('[room] relay list not available, using the shared relays:', e.message); }
    clearTimeout(t);
  }
  return { config, parse, own: () => at > 0, refresh: () => busy ||= refresh().finally(() => { busy = null; }) };
})();

// Follows one WebRTC connection while it opens: which kinds of address each side offered, and how it went. For the console and the "Details" line.
function iceTrace(pc, label) {
  const mine = new Set(), theirs = new Set(), states = [], t0 = Date.now(); let relayErr = '';
  const kind = c => c?.type || / typ (\w+)/.exec(c?.candidate || '')?.[1];
  const note = s => { if (s && states[states.length - 1] !== s) { states.push(s); console.info(`[room] ${label}: ${s} after ${((Date.now() - t0) / 1000).toFixed(1)}s`, text()); } };
  const fromSdp = d => { for (const m of String(d?.sdp || '').matchAll(/a=candidate:.* typ (\w+)/g)) theirs.add(m[1]); };
  const list = s => (s.size ? [...s].sort().join('+') : 'none');
  const text = () => { fromSdp(pc?.remoteDescription); return `this phone: ${list(mine)} · other phone: ${pc?.remoteDescription ? list(theirs) : 'no answer'} · ${states.join('→') || 'new'}${relayErr ? ' · relay error ' + relayErr : ''}`; };
  if (pc) {
    pc.addEventListener('icecandidate', e => { const k = kind(e.candidate); if (k) mine.add(k); });
    pc.addEventListener('icecandidateerror', e => { if (/^turns?:/.test(e.url || '')) relayErr = String(e.errorCode); });
    pc.addEventListener('iceconnectionstatechange', () => note(pc.iceConnectionState));
    const add = pc.addIceCandidate.bind(pc); pc.addIceCandidate = c => { const k = kind(c); if (k) theirs.add(k); return add(c); };
  }
  return {
    text, answered: () => !!pc?.remoteDescription,
    deaf: () => { fromSdp(pc?.remoteDescription); return !theirs.size; },   // the other phone offered no address at all
    stuck: () => pc?.iceGatheringState === 'complete' && !mine.size,   // this phone found no address at all, so waiting longer can't help
    async route() {   // how the two phones ended up connected: 'host', 'srflx', 'prflx' or 'relay'
      try {
        const r = await pc.getStats(); let pair = null;
        r.forEach(s => { if (s.type === 'transport' && s.selectedCandidatePairId) pair = r.get(s.selectedCandidatePairId); });
        if (!pair) r.forEach(s => { if (s.type === 'candidate-pair' && (s.selected || (s.nominated && s.state === 'succeeded'))) pair = s; });
        const a = r.get(pair?.localCandidateId)?.candidateType, b = r.get(pair?.remoteCandidateId)?.candidateType;
        const way = a === 'relay' || b === 'relay' ? 'relay' : a || ''; console.info(`[room] ${label}: connected through ${way || '?'}`, text()); return way;
      } catch { return ''; }
    },
  };
}

const Net = (() => {
  const PREFIX = 'cardroom-v1-';
  const q = new URLSearchParams(location.search);
  const LOCAL = q.get('transport') === 'local';
  const peerOpts = q.get('peerhost')
    ? { host: q.get('peerhost'), port: +(q.get('peerport') || 9000), path: '/', secure: false, debug: 0, config: Ice.config }
    : { debug: 0, config: Ice.config };
  const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const newCode = () => Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

  const fail = (kind, msg) => Object.assign(new Error(msg), { kind });
  const LIB = 'The multiplayer part of Card Room didn’t load. Check your internet connection, then reload the page.';
  const NET = 'Can’t reach the room service. Check your Wi-Fi or mobile data, then try again.';

  // A connection exposes: send(obj), onData(fn), onClose(fn), close()
  function wrapPeerConn(c, onCloseExtra) {
    let closed = false;
    const closeFns = [];
    const fire = () => { if (closed) return; closed = true; closeFns.forEach(f => f()); onCloseExtra && onCloseExtra(); };
    c.on('close', fire);
    c.on('error', fire);
    return {
      send(o) { if (!closed && c.open) try { c.send(o); } catch {} },
      onData(f) { c.on('data', f); },
      onClose(f) { closeFns.push(f); },
      close() { try { c.close(); } catch {} fire(); },
    };
  }

  /* ---------- PeerJS ---------- */
  // onAttempt({ id, state: 'connecting' | 'open' | 'failed', detail }): someone with the code is trying to get in
  let attempts = 0;
  function watchJoin(c, onConn, onAttempt) {
    const id = ++attempts, trace = iceTrace(c.peerConnection, 'guest ' + id); let over = false;
    const end = state => { if (over) return; over = true; clearInterval(t); if (state === 'failed') console.warn(`[room] guest ${id} could not connect:`, trace.text()); onAttempt?.({ id, state, detail: trace.text() }); };
    const t0 = Date.now(), t = setInterval(() => { if (Date.now() - t0 > (trace.deaf() ? 11000 : LINK_MS + 1000)) { end('failed'); try { c.close(); } catch {} } }, 500);
    onAttempt?.({ id, state: 'connecting', detail: '' });
    c.on('open', () => { if (over) return; end('open'); trace.route(); onConn(wrapPeerConn(c)); });
    c.on('error', () => end('failed')); c.on('close', () => end('failed'));
  }
  // key: a private password for the room code at the room service. A host that reloads with the same key gets its code back at once.
  async function hostPeer(onConn, want, onAttempt, key) {
    await Ice.refresh();
    const fresh = setInterval(() => Ice.refresh(), 10 * 60000);   // relay passwords run out: keep them current for friends who join later
    return new Promise((resolve, reject) => {
      if (typeof Peer === 'undefined') return reject(fail('lib', LIB));
      let tries = 0, wantTries = 0;
      const attempt = () => {
        const code = want && wantTries <= 40 ? want : newCode();
        const peer = new Peer(PREFIX + code, key ? { ...peerOpts, token: key } : peerOpts);
        let opened = false;
        peer.on('open', () => {
          opened = true;
          resolve({ code, close: () => { clearInterval(fresh); peer.destroy(); },
            // Back from another app: the line to the room service may be dead without the browser having noticed, and then nobody can
            // get back in. Open a new one. Phones that are already connected don't use it, so they are not disturbed.
            refresh: () => { if (peer.destroyed) return; if (peer.disconnected) peer.reconnect(); else if (peer.open) peer.disconnect(); } });
        });
        peer.on('connection', c => watchJoin(c, onConn, onAttempt));
        peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, opened ? 500 : 1500); });
        peer.on('error', e => {
          if (opened) return console.warn('peer error', e.type);
          peer.destroy();
          if (e.type === 'unavailable-id' && want && wantTries < 40) { wantTries++; setTimeout(attempt, 1500); }   // the old page's id can linger for up to a minute; a new code would strand everyone
          else if (e.type === 'unavailable-id' && ++tries < 5) attempt();
          else { clearInterval(fresh); reject(e.type === 'network' || e.type === 'server-error' ? fail('network', NET)
            : fail('other', 'Couldn’t create the room (' + e.type + '). Close other Card Room tabs, then try again.')); }
        });
      };
      attempt();
    });
  }

  // onStage: 'search' (asking the room service for the room) → 'link' (the host's phone answered; the two are finding a way to each other)
  const ANSWER_MS = 15000, LINK_MS = 30000;
  async function joinPeer(code, onStage) {
    if (typeof Peer === 'undefined') throw fail('lib', LIB);
    onStage?.('search');
    await Ice.refresh();
    return new Promise((resolve, reject) => {
      const peer = new Peer(peerOpts);
      let done = false, trace = null, seen = false;
      const giveUp = err => { if (done) return; done = true; clearInterval(tick); if (trace) { err.detail = `${trace.text()} · relay list: ${Ice.own() ? 'own' : 'shared'}`; console.warn(`[room] could not join ${code} (${err.kind}):`, err.detail); } peer.destroy(); reject(err); };
      const unreachable = () => (trace?.answered()
        ? fail('blocked', `Room ${code} is open and the host’s phone answered, but your two networks won’t let them connect. Turn off any VPN, or both join the same Wi-Fi, or switch one phone to mobile data, then try again.`)
        : trace ? fail('asleep', `Room ${code} exists, but the host’s phone isn’t answering. Ask them to open Card Room and keep the screen on, then try again.`)
          : fail('network', NET));
      const t0 = Date.now(), tick = setInterval(() => {
        if (!seen && trace?.answered()) { seen = true; onStage?.('link'); }
        if (Date.now() - t0 > (seen ? trace.stuck() ? 10000 : LINK_MS : ANSWER_MS)) giveUp(unreachable());
      }, 250);
      peer.on('open', () => {
        if (done || trace) return;
        const c = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        trace = iceTrace(c.peerConnection, 'joining ' + code);
        c.on('error', () => giveUp(unreachable()));   // the browser tried every address and gave up
        c.on('open', () => {
          if (done) return;
          done = true; clearInterval(tick); trace.route();
          resolve(wrapPeerConn(c, () => setTimeout(() => peer.destroy(), 100)));
        });
      });
      peer.on('error', e => {
        if (trace?.answered() && e.type !== 'peer-unavailable') return;   // the room service has done its part; losing it now doesn't matter
        giveUp(e.type === 'peer-unavailable' ? fail('nocode', `No room ${code}. Check the 5 characters with the host.`)
          : e.type === 'network' || e.type === 'server-error' ? fail('network', NET)
            : fail('other', `Couldn’t connect to room ${code} (${e.type}). Check your internet connection and try again.`));
      });
    });
  }

  /* ---------- BroadcastChannel (testing on one device) ---------- */
  function localConn(post, closeHook) {
    const h = { data: [], close: [] };
    let closed = false;
    return {
      _h: h,
      send(o) { if (!closed) post(JSON.parse(JSON.stringify(o))); },
      onData(f) { h.data.push(f); },
      onClose(f) { h.close.push(f); },
      close() { if (closed) return; closed = true; closeHook && closeHook(); h.close.forEach(f => f()); },
      _remoteClosed() { if (closed) return; closed = true; h.close.forEach(f => f()); },
    };
  }
  function hostLocal(onConn, want) {
    const code = want || newCode();
    const bc = new BroadcastChannel('cardroom-' + code);
    const conns = new Map();
    bc.onmessage = ({ data: m }) => {
      if (m.to !== 'host') return;
      if (m.kind === 'hello') {
        const c = localConn(o => bc.postMessage({ to: m.from, kind: 'data', data: o }),
          () => { bc.postMessage({ to: m.from, kind: 'bye' }); conns.delete(m.from); });
        conns.set(m.from, c);
        bc.postMessage({ to: m.from, kind: 'ack' });
        onConn(c);
      } else if (m.kind === 'data') conns.get(m.from)?._h.data.forEach(f => f(m.data));
      else if (m.kind === 'bye') { const c = conns.get(m.from); conns.delete(m.from); c && c._remoteClosed(); }
    };
    return Promise.resolve({ code, refresh() {}, close: () => { conns.forEach(c => c.close()); bc.close(); } });
  }
  function joinLocal(code) {
    return new Promise((resolve, reject) => {
      const bc = new BroadcastChannel('cardroom-' + code);
      const me = Math.random().toString(36).slice(2);
      let c = null;
      const t = setTimeout(() => { bc.close(); reject(fail('nocode', `No room ${code}. Check the 5 characters with the host.`)); }, 1500);
      bc.onmessage = ({ data: m }) => {
        if (m.to !== me) return;
        if (m.kind === 'ack' && !c) {
          clearTimeout(t);
          c = localConn(o => bc.postMessage({ to: 'host', from: me, kind: 'data', data: o }),
            () => { bc.postMessage({ to: 'host', from: me, kind: 'bye' }); setTimeout(() => bc.close(), 50); });
          resolve(c);
        } else if (m.kind === 'data' && c) c._h.data.forEach(f => f(m.data));
        else if (m.kind === 'bye' && c) { c._remoteClosed(); bc.close(); }
      };
      bc.postMessage({ to: 'host', from: me, kind: 'hello' });
    });
  }

  return {
    local: LOCAL,
    host: (onConn, want, onAttempt, key) => (LOCAL ? hostLocal : hostPeer)(onConn, want, onAttempt, key),
    join: (code, onStage) => (LOCAL ? joinLocal : joinPeer)(code.toUpperCase().replace(/[^A-Z0-9]/g, ''), onStage),
  };
})();

