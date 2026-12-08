// Voice chat for multiplayer rooms — opt-in, audio-only, full mesh (up to 8 people).
//
// Signalling: guests are only connected to the room host, so every voice message travels over the existing
// room data connections. The host keeps the *voice roster* (who is in voice, muted, deafened, listening only),
// shares it with everyone inside the normal room view, and relays WebRTC offers / answers / ICE candidates
// between the two people they are meant for ({t:'vc', k:'sig', to|from, d}). Each pair of people in voice gets
// one RTCPeerConnection; to avoid "glare" (both sides calling each other at once) the person with the
// lower player id always makes the offer and the other side always answers.
//
// Nothing here touches the microphone until join() is called from a tap. Every browser API (getUserMedia,
// RTCPeerConnection, AudioContext, <audio>, timers) goes through an adapter so tests can swap in mocks.
const Voice = (() => {
  const MAX = 8;
  const CONSTRAINTS = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false };
  const MAX_SIG = 20000;            // an audio-only SDP is ~2–6 KB; anything much bigger is not ours
  const RETRIES = 5;

  /* ---------- pure helpers ---------- */
  // Exactly one side of every pair calls: the lower id. Antisymmetric, so two clients never both offer.
  const shouldCall = (me, other) => String(me) < String(other);

  // Root-mean-square of one block of audio samples (-1..1).
  function rms(buf) {
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return buf.length ? Math.sqrt(s / buf.length) : 0;
  }

  // Smoothed level + "is speaking" with a fast attack, slow release, hysteresis and a hold time,
  // so the ring doesn't flicker between syllables.
  function createMeter({ attack = 0.6, release = 0.45, on = 0.04, off = 0.026, hold = 250 } = {}) {
    let level = 0, speaking = false, t = 0, lastLoud = -Infinity;
    return {
      push(x, dt = 100) {
        t += dt;
        const k = x > level ? attack : release;                  // per 100 ms, so any sampling rate behaves the same
        level += (x - level) * (1 - Math.pow(1 - k, dt / 100));
        if (level < 1e-5) level = 0;
        if (level >= on || (speaking && level >= off)) { speaking = true; lastLoud = t; }
        else if (speaking && t - lastLoud >= hold) speaking = false;
        return { level, speaking };
      },
      reset() { level = 0; speaking = false; lastLoud = -Infinity; },
      get level() { return level; }, get speaking() { return speaking; },
    };
  }

  // getUserMedia failures -> a short code the UI turns into a friendly sentence.
  function classify(e) {
    const n = e && e.name;
    if (n === 'NotAllowedError' || n === 'PermissionDeniedError' || n === 'SecurityError') return 'denied';
    if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError') return 'nomic';
    if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') return 'busy';
    return 'failed';
  }
  const MESSAGES = {
    denied: 'Microphone access was blocked. Allow it for this site in your browser settings — or join to listen only.',
    nomic: 'No microphone was found on this device. You can still join to listen.',
    busy: 'Your microphone is being used by another app. Close it and try again — or join to listen only.',
    insecure: 'This page can’t use the microphone (it needs a secure https link). You can still join to listen.',
    failed: 'The microphone could not be started. Check that no other app is using it, then try again, or join to listen only.',
    unsupported: 'Voice chat isn’t supported in this browser.',
    full: `Voice chat is full (${MAX} people).`,
    ended: 'Your microphone stopped — you’re now listening only.',
  };
  const canListenAfter = code => ['denied', 'nomic', 'busy', 'insecure', 'failed', 'ended'].includes(code);

  /* ---------- host side: the roster and the signalling relay ---------- */
  class VoiceRoster {
    constructor(max = MAX) { this.max = max; this.list = []; }
    has(id) { return this.list.some(e => e.id === id); }
    view() { return this.list.map(e => ({ ...e })); }
    drop(id) { const n = this.list.length; this.list = this.list.filter(e => e.id !== id); return this.list.length !== n; }
    // Handles one {t:'vc'} message from member `from`. Returns { changed, out: [[to, msg], …] }.
    handle(from, msg) {
      const out = [];
      if (!msg || typeof msg !== 'object') return { changed: false, out };
      const flags = { muted: !!msg.muted, deaf: !!msg.deaf, listen: !!msg.listen };
      switch (msg.k) {
        case 'join': {
          const e = this.list.find(x => x.id === from);
          if (e) { const changed = e.muted !== flags.muted || e.deaf !== flags.deaf || e.listen !== flags.listen; Object.assign(e, flags); return { changed, out }; }
          if (this.list.length >= this.max) { out.push([from, { t: 'vc', k: 'full', max: this.max }]); return { changed: false, out }; }
          this.list.push({ id: from, ...flags });
          return { changed: true, out };
        }
        case 'leave': return { changed: this.drop(from), out };
        case 'state': {
          const e = this.list.find(x => x.id === from);
          if (!e) return { changed: false, out };
          const changed = e.muted !== flags.muted || e.deaf !== flags.deaf;
          e.muted = flags.muted; e.deaf = flags.deaf;
          return { changed, out };
        }
        case 'sig': {
          const to = msg.to;
          if (typeof to !== 'string' || to === from || !this.has(from) || !this.has(to)) return { changed: false, out };
          if (!msg.d || typeof msg.d !== 'object' || JSON.stringify(msg.d).length > MAX_SIG) return { changed: false, out };
          out.push([to, { t: 'vc', k: 'sig', from, d: msg.d }]);
          return { changed: false, out };
        }
      }
      return { changed: false, out };
    }
  }

  /* ---------- the browser adapter (tests pass their own) ---------- */
  function browserAdapter(opts = {}) {
    let box = null;
    const container = () => {
      if (!box || !box.isConnected) {
        box = document.createElement('div');
        box.id = 'vc-audio'; box.hidden = true; box.setAttribute('aria-hidden', 'true');
        document.body.appendChild(box);
      }
      return box;
    };
    // 0.1 s of silence: playing it inside the user's tap "unlocks" each <audio> element on iOS Safari.
    const silence = (() => {
      const n = 800, b = new Uint8Array(44 + n), v = new DataView(b.buffer), w = (o, s) => [...s].forEach((c, i) => { b[o + i] = c.charCodeAt(0); });
      w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
      b.fill(128, 44);
      let s = ''; b.forEach(x => { s += String.fromCharCode(x); });
      return 'data:audio/wav;base64,' + btoa(s);
    })();
    return {
      supported: () => typeof RTCPeerConnection !== 'undefined',
      canCapture: () => !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
      getUserMedia: c => navigator.mediaDevices.getUserMedia(c),
      createPC: cfg => new RTCPeerConnection(cfg),
      newStream: tracks => new MediaStream(tracks),
      createAudioContext: () => { const C = window.AudioContext || window.webkitAudioContext; try { return C ? new C() : null; } catch { return null; } },
      createAudio: () => {
        const a = document.createElement('audio');
        a.autoplay = true; a.setAttribute('playsinline', ''); a.setAttribute('webkit-playsinline', '');
        container().appendChild(a);
        return a;
      },
      unlockAudio: a => { try { a.muted = true; a.src = silence; const p = a.play(); p && p.catch(() => {}); } catch {} },
      removeAudio: a => { try { a.pause(); a.srcObject = null; a.removeAttribute('src'); a.load?.(); } catch {} a.remove(); },
      // what is actually arriving from a peer: audio bytes (network), samples played (sound output) and whether the route goes through a relay
      getStats: async pc => {
        const r = await pc.getStats(); let bytes = 0, samples = 0, pair = null;
        r.forEach(s => {
          if (s.type === 'inbound-rtp' && s.kind === 'audio') { bytes += s.bytesReceived || 0; samples += s.totalSamplesReceived || 0; }
          if (s.type === 'candidate-pair' && (s.selected || (s.nominated && s.state === 'succeeded'))) pair = s;
        });
        const lc = pair && r.get(pair.localCandidateId), rc = pair && r.get(pair.remoteCandidateId);
        return { bytes, samples, relay: !!((lc && lc.candidateType === 'relay') || (rc && rc.candidateType === 'relay')) };
      },
      iceServers: () => opts.iceServers || [{ urls: 'stun:stun.l.google.com:19302' }],
      timers: { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: t => clearTimeout(t), now: () => Date.now() },
    };
  }

  /* ---------- the client: one per device ---------- */
  // send(msg): deliver a {t:'vc'} message to the host. onChange(): something the UI shows changed.
  // announce(kind, id): someone joined / left voice (for the screen-reader live region).
  function createClient({ myId, send, adapter, onChange = () => {}, announce = () => {} }) {
    const A = adapter, T = A.timers || { setTimeout, clearTimeout };
    const now = () => (T.now ? T.now() : Date.now());
    let phase = 'off';                // off | starting | on
    let listen = false, muted = false, deaf = false, mutedBeforeDeaf = false;
    let error = null, needsTap = false, joined = false, linkUp = true;
    let stream = null, track = null, ctx = null, local = null;
    let roster = [], prevIds = null;
    const peers = new Map();          // id -> peer
    const prefs = new Map();          // id -> { muted, volume }  (this device only)
    const waits = new Map();          // id -> timer: callee waiting for an offer
    let pool = [];                    // unlocked <audio> elements ready for remote streams
    let seq = 0, statsAt = 0;

    const change = () => { try { onChange(); } catch (e) { console.warn(e); } };
    const pref = id => prefs.get(id) || { muted: false, volume: 1 };
    const sendSig = (to, d) => send({ t: 'vc', k: 'sig', to, d });
    const inRoster = () => roster.some(e => e.id === myId);
    const newSid = () => myId + ':' + (++seq) + ':' + Math.random().toString(36).slice(2, 7);

    /* ----- audio output ----- */
    function takeAudio() { return pool.pop() || A.createAudio(); }
    function applyOut(p) {
      if (!p.audio) return;
      const pr = pref(p.id);
      p.audio.muted = deaf || pr.muted;
      try { p.audio.volume = Math.max(0, Math.min(1, pr.volume)); } catch {}
    }
    function play(p) {
      if (!p.audio) return;
      try {
        const r = p.audio.play();
        if (r && r.catch) r.then(() => { if (needsTap && [...peers.values()].every(q => !q.audio || !q.audio.paused)) { needsTap = false; change(); } })
          .catch(e => { if (e && e.name === 'NotAllowedError') { needsTap = true; change(); } });
      } catch {}
    }
    function meterFor(ms) {
      if (!ctx || !ms) return null;
      try {
        const src = ctx.createMediaStreamSource(ms), an = ctx.createAnalyser();
        an.fftSize = 4096; src.connect(an);   // ~85 ms window at 48 kHz: with 50 ms sampling no sound is missed
        return { src, an, buf: new Float32Array(an.fftSize), meter: createMeter() };
      } catch { return null; }
    }
    function dropMeter(m) { if (m) try { m.src.disconnect(); } catch {} }

    /* ----- peer connections ----- */
    function newPeer(id, caller, sid) {
      const pc = A.createPC({ iceServers: A.iceServers() });
      const p = { id, pc, caller, sid, state: 'connecting', pendingIce: [], remoteSet: false, audio: null, stream: null, m: null, discTimer: null, retries: 0, at: now() };
      peers.set(id, p);
      pc.onicecandidate = e => { if (e.candidate && peers.get(id) === p) sendSig(id, { type: 'ice', sid: p.sid, c: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate }); };
      pc.ontrack = e => {
        if (peers.get(id) !== p) return;
        const ms = (e.streams && e.streams[0]) || A.newStream([e.track]);
        if (p.stream === ms) return;
        p.stream = ms;
        if (!p.audio) p.audio = takeAudio();
        p.audio.srcObject = ms;
        applyOut(p); play(p);
        dropMeter(p.m); p.m = meterFor(ms);
        change();
      };
      const onState = () => {
        if (peers.get(id) !== p) return;
        const s = pc.connectionState || pc.iceConnectionState;
        if (s === 'connected' || s === 'completed') {
          T.clearTimeout(p.discTimer); p.discTimer = null;
          if (p.state !== 'connected') { p.state = 'connected'; p.retries = 0; change(); }
        } else if (s === 'failed') trouble(p);
        else if (s === 'disconnected' && !p.discTimer) p.discTimer = T.setTimeout(() => { p.discTimer = null; const s2 = pc.connectionState || pc.iceConnectionState; if (peers.get(id) === p && s2 !== 'connected' && s2 !== 'completed') trouble(p); }, 6000);
      };
      pc.onconnectionstatechange = onState;
      pc.oniceconnectionstatechange = onState;
      return p;
    }
    function closePeer(id, keepRetries) {
      const p = peers.get(id); if (!p) return;
      peers.delete(id);
      T.clearTimeout(p.discTimer);
      try { p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = p.pc.oniceconnectionstatechange = null; p.pc.close(); } catch {}
      dropMeter(p.m);
      if (p.audio) A.removeAudio(p.audio);
      if (keepRetries) return p.retries;
    }
    async function call(id) {
      const old = peers.get(id), retries = old ? old.retries : 0;
      closePeer(id);
      const p = newPeer(id, true, newSid());
      p.retries = retries;
      try {
        p.pc.addTransceiver(track || 'audio', track ? { direction: 'sendrecv', streams: [stream] } : { direction: 'recvonly' });
        const offer = await p.pc.createOffer();
        if (peers.get(id) !== p) return;
        await p.pc.setLocalDescription(offer);
        if (peers.get(id) !== p) return;
        sendSig(id, { type: 'offer', sid: p.sid, sdp: p.pc.localDescription.sdp });
      } catch (e) { console.warn('voice offer', e); if (peers.get(id) === p) trouble(p); }
    }
    async function answer(from, d) {
      const cur = peers.get(from);
      if (cur && cur.sid === d.sid) return;                          // duplicate
      if (cur && cur.caller && shouldCall(myId, from)) return;      // glare: we are the caller, ignore theirs
      T.clearTimeout(waits.get(from)); waits.delete(from);
      const retries = cur ? cur.retries : 0;
      closePeer(from);
      const p = newPeer(from, false, d.sid);
      p.retries = retries;
      try {
        await p.pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
        if (peers.get(from) !== p) return;
        p.remoteSet = true;
        const tr = p.pc.getTransceivers()[0];
        if (tr) {
          if (track) { await tr.sender.replaceTrack(track); tr.sender.setStreams?.(stream); tr.direction = 'sendrecv'; }
          else tr.direction = 'recvonly';
        }
        const ans = await p.pc.createAnswer();
        if (peers.get(from) !== p) return;
        await p.pc.setLocalDescription(ans);
        if (peers.get(from) !== p) return;
        sendSig(from, { type: 'answer', sid: p.sid, sdp: p.pc.localDescription.sdp });
        flushIce(p);
      } catch (e) { console.warn('voice answer', e); if (peers.get(from) === p) trouble(p); }
    }
    async function flushIce(p) {
      const list = p.pendingIce; p.pendingIce = [];
      for (const c of list) try { await p.pc.addIceCandidate(c); } catch {}
    }
    // A connection failed or never came up: the caller dials again (with back-off), the callee asks it to.
    function trouble(p) {
      if (peers.get(p.id) !== p || phase !== 'on') return;
      p.state = 'failed';
      change();
      if (++p.retries > RETRIES) return;
      const id = p.id, delay = Math.min(8000, 700 * 2 ** (p.retries - 1));
      T.setTimeout(() => {
        if (peers.get(id) !== p || phase !== 'on' || !wanted().includes(id)) return;
        if (p.caller) call(id); else sendSig(id, { type: 'restart' });
      }, delay);
    }

    /* ----- keeping the mesh in line with the roster ----- */
    const wanted = () => (phase === 'on' && joined && linkUp && inRoster()) ? roster.filter(e => e.id !== myId).map(e => e.id) : [];
    function reconcile() {
      const want = wanted();
      for (const id of [...peers.keys()]) if (!want.includes(id)) closePeer(id);
      for (const id of [...waits.keys()]) if (!want.includes(id)) { T.clearTimeout(waits.get(id)); waits.delete(id); }
      for (const id of want) {
        if (peers.has(id)) continue;
        if (shouldCall(myId, id)) call(id);
        else if (!waits.has(id)) {
          // The other side will call us. If no offer shows up (lost message), ask for one.
          waits.set(id, T.setTimeout(function ask() {
            if (peers.has(id) || !wanted().includes(id)) { waits.delete(id); return; }
            sendSig(id, { type: 'restart' });
            waits.set(id, T.setTimeout(ask, 8000));
          }, 5000));
        }
      }
    }

    /* ----- public API ----- */
    async function join({ listen: listenOnly = false } = {}) {
      if (phase !== 'off') return false;
      if (!A.supported()) { error = 'unsupported'; change(); return false; }
      error = null; phase = 'starting'; change();
      // Inside the tap: create/resume the AudioContext and unlock <audio> elements (iOS autoplay rules).
      if (!ctx) { ctx = A.createAudioContext(); }
      try { ctx && ctx.resume && ctx.resume().catch(() => {}); } catch {}
      if (A.unlockAudio && !pool.length) for (let i = 0; i < MAX - 1; i++) { const a = A.createAudio(); A.unlockAudio(a); pool.push(a); }
      if (!listenOnly) {
        if (!A.canCapture()) return fail('insecure');
        try { stream = await A.getUserMedia(CONSTRAINTS); }
        catch (e) { return fail(classify(e)); }
        if (phase !== 'starting') { stream.getTracks().forEach(t => t.stop()); stream = null; return false; }
        track = stream.getAudioTracks()[0] || null;
        if (!track) { stream.getTracks().forEach(t => t.stop()); stream = null; return fail('nomic'); }
        track.onended = () => { if (phase !== 'on' || !track) return; stopLocal(); listen = true; error = 'ended'; sendJoin(); change(); };
        local = meterFor(stream);
      }
      listen = !track; muted = false; deaf = false; joined = false;
      phase = 'on';
      sendJoin();
      change();
      return true;
    }
    function fail(code) { phase = 'off'; error = code; teardownAudio(); change(); return false; }
    function sendJoin() { send({ t: 'vc', k: 'join', muted, deaf, listen }); }
    function sendState() { send({ t: 'vc', k: 'state', muted, deaf }); }
    function stopLocal() {
      if (stream) stream.getTracks().forEach(t => { t.onended = null; t.stop(); });
      dropMeter(local); local = null; stream = null; track = null;
    }
    function teardownAudio() {
      pool.forEach(a => A.removeAudio(a)); pool = [];
      if (ctx) { try { ctx.close(); } catch {} ctx = null; }
    }
    function teardown() {
      for (const id of [...peers.keys()]) closePeer(id);
      waits.forEach(t => T.clearTimeout(t)); waits.clear();
      stopLocal(); teardownAudio();
      phase = 'off'; joined = false; needsTap = false; listen = false; muted = false; deaf = false;
    }
    function leave({ silent = false } = {}) {
      if (phase === 'off') return;
      const was = phase;
      teardown();
      if (!silent && was === 'on') send({ t: 'vc', k: 'leave' });
      change();
    }
    function setMuted(b) {
      if (phase !== 'on' || listen) return;
      muted = !!b;
      if (track) track.enabled = !muted;
      if (!muted && deaf) { deaf = false; peers.forEach(applyOut); }
      sendState(); change();
    }
    function setDeaf(b) {
      if (phase !== 'on') return;
      b = !!b; if (b === deaf) return;
      deaf = b;
      if (deaf) { mutedBeforeDeaf = muted; muted = true; }
      else muted = mutedBeforeDeaf;
      if (track) track.enabled = !muted;
      peers.forEach(applyOut);
      sendState(); change();
    }
    function setPeerMuted(id, b) { prefs.set(id, { ...pref(id), muted: !!b }); const p = peers.get(id); p && applyOut(p); change(); }
    function setPeerVolume(id, v) { prefs.set(id, { ...pref(id), volume: Math.max(0, Math.min(1, +v || 0)) }); const p = peers.get(id); p && applyOut(p); change(); }

    // The room view carries the roster. Diff it for announcements, then line the mesh up with it.
    function setRoster(list) {
      list = Array.isArray(list) ? list.filter(e => e && typeof e.id === 'string').slice(0, MAX) : [];
      const ids = list.map(e => e.id);
      if (prevIds) {
        ids.filter(id => !prevIds.includes(id) && id !== myId).forEach(id => announce('join', id));
        prevIds.filter(id => !ids.includes(id) && id !== myId).forEach(id => announce('leave', id));
      }
      prevIds = ids;
      roster = list;
      if (phase === 'on') {
        if (inRoster()) joined = true;
        else if (joined && linkUp) { joined = false; sendJoin(); }   // the host lost us (e.g. it restarted our seat): ask again
      }
      reconcile();
      change();
    }
    function onSignal(m) {
      if (!m || m.t !== 'vc') return;
      if (m.k === 'full') { if (phase === 'on') { teardown(); error = 'full'; change(); } return; }
      if (m.k !== 'sig' || phase !== 'on' || typeof m.from !== 'string' || !m.d) return;
      const from = m.from, d = m.d, p = peers.get(from);
      if (d.type === 'offer' && typeof d.sdp === 'string') answer(from, d);
      else if (d.type === 'answer' && p && p.caller && p.sid === d.sid && typeof d.sdp === 'string') {
        if (p.pc.signalingState !== 'have-local-offer') return;
        p.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp }).then(() => { p.remoteSet = true; flushIce(p); }).catch(e => { console.warn('voice answer', e); trouble(p); });
      } else if (d.type === 'ice' && p && p.sid === d.sid && d.c) {
        if (p.remoteSet) p.pc.addIceCandidate(d.c).catch(() => {}); else p.pendingIce.push(d.c);
      } else if (d.type === 'restart' && shouldCall(myId, from) && wanted().includes(from)) {
        if (p && (p.state === 'failed' || (p.state === 'connecting' && now() - p.at < 3000))) return;   // our own retry / a fresh call is on its way
        call(from);
      }
    }
    // The room's data connection dropped / came back (mp.js reconnects by itself).
    function linkDown() { linkUp = false; joined = false; reconcile(); change(); }
    function linkRestored() { linkUp = true; if (phase === 'on') sendJoin(); reconcile(); change(); }
    // The page came back to the foreground (phone woke up): resume audio, retry anything that died.
    function visible() {
      if (phase !== 'on') return;
      try { ctx && ctx.state !== 'running' && ctx.resume().catch(() => {}); } catch {}
      peers.forEach(p => { if (p.audio && p.audio.paused) play(p); const s = p.pc.connectionState || p.pc.iceConnectionState; if (s === 'failed' || s === 'closed') { p.retries = 0; trouble(p); } });
    }
    // Called from a tap when the browser refused to autoplay.
    function tapToPlay() { needsTap = false; try { ctx && ctx.resume(); } catch {} peers.forEach(play); change(); }

    // Sample the level meters (the UI calls this ~10 times a second while voice is on).
    function tick(dt = 100) {
      const out = {};
      const read = m => { if (!m) return 0; try { m.an.getFloatTimeDomainData(m.buf); return rms(m.buf); } catch { return 0; } };
      if (local) out[myId] = local.meter.push(muted ? 0 : read(local), dt);
      peers.forEach(p => {
        const e = roster.find(x => x.id === p.id);
        if (p.m) out[p.id] = p.m.meter.push(e && e.muted ? 0 : read(p.m), dt);
      });
      statsAt += dt;
      if (A.getStats && phase === 'on' && statsAt >= 2000) { statsAt = 0; peers.forEach(pollStats); }
      return out;
    }
    // Every 2 s: is audio arriving from this peer, and is it being played? (lets the panel say what is wrong)
    function pollStats(p) {
      if (p.state !== 'connected' || p.polling) return;
      p.polling = true;
      A.getStats(p.pc).then(s => {
        p.polling = false; if (peers.get(p.id) !== p) return;
        const t = now(), prev = p.st || { bytes: 0, samples: 0 };
        const netOk = s.bytes > prev.bytes;
        if (netOk || !p.lastBytesAt) p.lastBytesAt = t;
        const paused = !!(p.audio && p.audio.paused);
        if (!paused || !p.pausedAt) p.pausedAt = paused ? t : 0;
        const before = p.diag;
        p.st = s; p.relay = s.relay;
        // "no audio" only counts after 10 s of nothing; a peer that is merely quiet still sends packets
        p.diag = t - p.lastBytesAt > 10000 ? 'nonet' : (paused && t - p.pausedAt >= 4000) ? 'blocked' : '';
        if (paused) play(p);   // try to resume; if the browser refuses, play() raises the "tap to turn on sound" button
        if (p.diag !== before) change();
      }).catch(() => { p.polling = false; });
    }
    function status() {
      const ps = {};
      roster.forEach(e => {
        if (e.id === myId) return;
        const p = peers.get(e.id), pr = pref(e.id);
        ps[e.id] = { state: phase !== 'on' ? 'off' : p ? p.state : 'connecting', muted: pr.muted, volume: pr.volume, hasAudio: !!(p && p.stream), diag: e.listen && p && p.diag === 'nonet' ? '' : (p && p.diag) || '', relay: !!(p && p.relay) };
      });
      return { phase, listen, muted, deaf, error, needsTap, joined, inVoice: phase === 'on', roster: roster.map(e => ({ ...e })), peers: ps };
    }
    return { join, leave, setMuted, setDeaf, setPeerMuted, setPeerVolume, setRoster, onSignal, linkDown, linkRestored, visible, tapToPlay, tick, status,
      toggleMute: () => setMuted(!muted), toggleDeaf: () => setDeaf(!deaf), get phase() { return phase; }, _peers: peers };
  }

  return { MAX, CONSTRAINTS, MESSAGES, shouldCall, rms, createMeter, classify, canListenAfter, VoiceRoster, browserAdapter, createClient };
})();
if (typeof module !== 'undefined') module.exports = Voice;
