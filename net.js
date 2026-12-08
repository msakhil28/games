// Networking for multiplayer rooms.
// Default transport: WebRTC data channels via PeerJS (uses the free public PeerJS signaling server,
// so no backend is needed). The host's device runs the game; guests connect to it with a room code.
// Testing transports (URL query): ?transport=local  -> BroadcastChannel between tabs of one browser
//                                 ?peerhost=HOST&peerport=PORT -> a self-hosted PeerJS server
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
  delay(n) { return n <= 1 ? 500 : n <= 10 ? 3000 : n <= 30 ? 5000 : 10000; },   // gentle backoff: 3s, then 5s, then 10s
  since(ms) {   // "45s", "1m 20s", "6m"
    const s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60);
    return m < 1 ? `${s}s` : s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  },
};

const Net = (() => {
  const PREFIX = 'cardroom-v1-';
  const q = new URLSearchParams(location.search);
  const LOCAL = q.get('transport') === 'local';
  const peerOpts = q.get('peerhost')
    ? { host: q.get('peerhost'), port: +(q.get('peerport') || 9000), path: '/', secure: false, debug: 0 }
    : { debug: 0 };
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
  function hostPeer(onConn, want) {
    return new Promise((resolve, reject) => {
      if (typeof Peer === 'undefined') return reject(fail('lib', LIB));
      let tries = 0, wantTries = 0;
      const attempt = () => {
        const code = want && wantTries <= 10 ? want : newCode();
        const peer = new Peer(PREFIX + code, peerOpts);
        let opened = false;
        peer.on('open', () => {
          opened = true;
          resolve({ code, close: () => peer.destroy() });
        });
        peer.on('connection', c => c.on('open', () => onConn(wrapPeerConn(c))));
        peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => !peer.destroyed && peer.reconnect(), 1500); });
        peer.on('error', e => {
          if (opened) return console.warn('peer error', e.type);
          peer.destroy();
          if (e.type === 'unavailable-id' && want && wantTries < 10) { wantTries++; setTimeout(attempt, 1500); }   // the old tab's id lingers for a few seconds after a reload
          else if (e.type === 'unavailable-id' && ++tries < 5) attempt();
          else reject(e.type === 'network' || e.type === 'server-error' ? fail('network', NET)
            : fail('other', 'Couldn’t create the room (' + e.type + '). Close other Card Room tabs, then try again.'));
        });
      };
      attempt();
    });
  }

  function joinPeer(code) {
    return new Promise((resolve, reject) => {
      if (typeof Peer === 'undefined') return reject(fail('lib', LIB));
      const peer = new Peer(peerOpts);
      let done = false;
      const giveUp = err => { if (done) return; done = true; clearTimeout(t); peer.destroy(); reject(err); };
      const t = setTimeout(() => giveUp(fail('timeout', `Couldn’t reach room ${code}. Check your Wi-Fi or data, and that the host still has the app open, then try again.`)), 15000);
      peer.on('open', () => {
        const c = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        c.on('open', () => {
          if (done) return;
          done = true; clearTimeout(t);
          resolve(wrapPeerConn(c, () => setTimeout(() => peer.destroy(), 100)));
        });
      });
      peer.on('error', e => giveUp(e.type === 'peer-unavailable' ? fail('nocode', `No room ${code}. Check the 5 characters with the host.`)
        : e.type === 'network' || e.type === 'server-error' ? fail('network', NET)
          : fail('other', `Couldn’t connect to room ${code} (${e.type}). Check your internet connection and try again.`)));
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
    return Promise.resolve({ code, close: () => { conns.forEach(c => c.close()); bc.close(); } });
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
    host: (onConn, want) => (LOCAL ? hostLocal : hostPeer)(onConn, want),
    join: code => (LOCAL ? joinLocal : joinPeer)(code.toUpperCase().replace(/[^A-Z0-9]/g, '')),
  };
})();

