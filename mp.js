// Multiplayer client: home (create/join), lobby, game tables, room menu.
// The host's device also uses this UI; its actions go straight into its RoomHost instead of over the network.
const MP = (() => {
  // Who this tab plays as and where it keeps that (see Ident in net.js). Settled by identify() before the screen is drawn; never changes while in a room.
  let idStore = Ident.store, myId = Ident.id, mySecret = Ident.secret;
  async function identify() { await Ident.claim(); idStore = Ident.store; myId = Ident.id; mySecret = Ident.secret; }
  const SESSION = 'cardroom.session';
  const memStore = { getItem: k => idStore.getItem(k), setItem: (k, v) => idStore.setItem(k, v), removeItem: k => idStore.removeItem(k) };          // the last room joined (code, time, name): kept for 6 hours so a closed app can rejoin with one tap
  const HOSTKEY = 'cardroom.host';   // a snapshot of the room we host (game included), so a reload or an app restart doesn't lose it
  // What lets a refreshed page pick the room back up. Kept (like the "Rejoin" card) for 6 hours, and — outside test mode — in
  // localStorage, so it survives the app being closed and reopened, not just a refresh.
  const keepRead = k => { try { const v = JSON.parse(idStore.getItem(k) || 'null'); if (v && Date.now() - (v.at || 0) < RoomMemory.TTL) return v; if (v) idStore.removeItem(k); } catch {} return null; };
  const keepWrite = (k, v) => { try { idStore.setItem(k, JSON.stringify({ ...v, at: Date.now() })); } catch {} };
  const keepDrop = k => { try { idStore.removeItem(k); } catch {} };
  let hostSaveT = null;
  function saveHost() {
    clearTimeout(hostSaveT); hostSaveT = null;
    if (role === 'host' && host && host.code) keepWrite(HOSTKEY, host.snapshot());
  }
  const saveHostSoon = () => { if (!hostSaveT) hostSaveT = setTimeout(saveHost, 400); };   // game state changes many times a second: save at most every 0.4 s…
  addEventListener('pagehide', () => { saveHost(); if (role === 'host') host?.notifyAway(); });                                                 // …and always right before the page goes away
  addEventListener('beforeunload', saveHost);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveHost(); });
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Store.fmt(n);

  let el = null, role = null, host = null, conn = null, view = null;
  let status = 'home', error = '', code = '', prefill = '', intentional = false;
  let nameErr = '', joinErr = '', rejoinErr = '', invite = null;   // errors shown under their own field; invite = { code, host } when opened from a link
  let joinDiag = '', stage = '';   // technical details of the last failed join; how far the current one has come
  let slowT = null, slow = false, reconStart = 0, reconTick = null, wakeState = 'idle', hintGone = false, copiedAt = 0;
  let lastMsg = '', celebrated = '';
  let toasts = [], emotes = {}, bjBet = 0, raiseTo = 0, lastTurnKey = -1, wasMyTurn = false;
  const deadlines = {};
  let retry = null, lastPing = 0, watchdog = null, wakeLock = null, ticker = null;
  const AWAKE_HINT = 'cardroom.hint.awake';
  const hintSeen = () => { try { return localStorage.getItem(AWAKE_HINT) === '1'; } catch { return false; } };

  /* ---------- connection lifecycle ---------- */
  const myName = () => (idStore.getItem('cardroom.name') || '').trim();

  let resuming = '', resumeTry = null;   // the room code being brought back after a reload; the next attempt when there was no network
  async function createRoom(resume) {
    const name = resume ? myName() : readName(); if (!name) return;
    clearTimeout(resumeTry); resumeTry = null; resuming = resume ? resume.code : '';
    intentional = false; error = nameErr = joinErr = rejoinErr = ''; role = 'host'; status = 'connecting'; startSlow(); render();
    const h = host = new RoomHost({ id: myId, name }, onState, resume);
    host.onLocalEvent = onEvent;
    try {
      const c = await h.open();
      if (host !== h) return h.close();   // cancelled while it was opening
      code = c; resuming = '';
      stopSlow(); status = 'room';
      keepDrop(SESSION);
      if (resume) toast(code !== resume.code ? 'Couldn’t reuse the old room code — friends need the new one' : host.recovering ? 'Room restored — the game carries on when everyone is back' : 'Room restored — back in the lobby');
      keepAwake();
    } catch (e) {
      if (host !== h) return;
      host = null;
      if (resume && e.kind === 'network') {   // no signal just now: the room is still saved, so keep trying instead of losing everybody's game
        slow = true; render(); resumeTry = setTimeout(() => createRoom(resume), 4000); resumeRoom = resume; return;
      }
      stopSlow(); role = null; status = 'home'; error = e.message; resuming = ''; if (e.kind !== 'lib') keepDrop(HOSTKEY);
    }
    render();
  }

  async function joinRoom(c, quiet, viaMemory) {
    const name = (quiet && myName()) || readName(); if (!name) return;
    c = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length !== 5) { joinErr = c.length ? `Room codes have 5 letters or numbers, and you typed ${c.length}. Check the code with the host.` : 'Enter the 5-character room code from the host, or tap Scan QR.'; return render(); }
    intentional = false; error = nameErr = joinErr = rejoinErr = joinDiag = stage = ''; role = 'guest'; code = c;
    if (status !== 'reconnecting') { status = 'connecting'; startSlow(); }
    const n = ++joinNo; joinAt = Date.now();   // only the newest attempt counts: an older one may still be on its way
    render();
    try {
      const cn = await Net.join(c, s => { stage = s; if (n === joinNo && status === 'connecting') render(); });
      if (intentional || n !== joinNo) return cn.close();
      joinAt = 0;
      attach(cn);
      cn.send({ t: 'hello', id: myId, name, secret: mySecret, proto: ROOM_PROTO, msgs: 1 });
    } catch (e) {
      if (intentional || n !== joinNo) return;
      joinAt = 0;
      if (status === 'reconnecting') return scheduleRetry();
      if (intentional) return;   // cancelled while it was still trying
      stopSlow(); role = null; status = 'home'; code = ''; joinDiag = e.detail || '';
      const mem = RoomMemory.load(memStore);
      if (viaMemory || (mem && mem.code === c)) rejoinErr = e.kind === 'nocode' ? `Room ${c} isn’t there any more. The host may have closed it. Tap Forget, then ask them for a new code.` : e.message;
      else { joinErr = e.message; prefill = c; }   // keep the code, so trying again is one tap
      render();
    }
  }
  function startSlow() { clearTimeout(slowT); slow = false; slowT = setTimeout(() => { slow = true; if (status === 'connecting') render(); }, 8000); }
  function stopSlow() { clearTimeout(slowT); slow = false; }

  function attach(cn) {
    conn = cn;
    lastPing = Date.now();
    cn.onData(onMessage);
    cn.onClose(() => { if (conn === cn) onDisconnect(); });
    clearInterval(watchdog);
    watchdog = setInterval(() => { if (conn === cn && Date.now() - lastPing > 13000) cn.close(); }, 2000);
  }

  function onMessage(m) {
    if (!m || typeof m !== 'object') return;
    lastPing = Date.now();
    switch (m.t) {
      case 'ping': conn?.send({ t: 'pong' }); break;
      case 'welcome':
        if ((m.proto || 1) !== ROOM_PROTO) return leave('This app and the host’s are different versions. Both of you: open Settings, tap Update, then join again.', 'join');
        msgOk = false;   // until the host sends its messages: an older app doesn't have any
        code = m.code || code; clearTimeout(retry); retry = null; clearInterval(reconTick); stopSlow();
        if (status === 'reconnecting') toast('Reconnected');
        status = 'room'; invite = null; prefill = ''; keepAwake(); voice?.linkRestored();
        if (role === 'guest') { keepWrite(SESSION, { code }); RoomMemory.save(memStore, code, myName()); }
        break;
      case 'state': if (status !== 'room') status = 'room'; onState(m.s); break;
      case 'toast': case 'emote': case 'fx': case 'shot': case 'msg': case 'msgs': case 'msgno': onEvent(m); break;
      case 'ah': ahNet?.snap(m); break;   // air hockey: 30 table snapshots a second
      case 'fb': fbNet?.snap(m, performance.now()); break;   // Foosball table snapshot, about 30 a second
      case 'vc': voice?.onSignal(m); break;
      case 'away': conn?.close(); break;   // the host's page is reloading: reconnect straight away
      case 'kicked': leave('The host removed you from room ' + code + ', so you can’t rejoin it. Ask the host if that was a mistake, or join a different room.'); break;
      case 'closed': leave('The host closed room ' + code + ', so the game has ended. Ask them to make a new room, or create one yourself.'); break;
      case 'error': leave(m.msg || 'Something went wrong joining the room. Check the code and try again.', 'join'); break;
    }
  }

  function onDisconnect() {
    conn = null;
    clearInterval(watchdog);
    voice?.linkDown();
    if (intentional || role !== 'guest') return;
    if (status !== 'reconnecting') { retryCount = 0; reconStart = Date.now(); retryFor = RoomRetry.WINDOW; }   // lost again before we were properly back: same wait
    startReconnecting();
  }
  function startReconnecting() {
    status = 'reconnecting';
    clearInterval(reconTick); reconTick = setInterval(() => { if (status === 'reconnecting' && el) render(); }, 1000);
    render();
    scheduleRetry();
  }
  let retryCount = 0, retryFor = RoomRetry.WINDOW, joinNo = 0, joinAt = 0, hiddenAt = 0, wokeAt = 0, resumeRoom = null;
  function scheduleRetry() {
    clearTimeout(retry);
    if (Date.now() - reconStart > retryFor) return stopTrying();
    render();
    retry = setTimeout(() => { if (status === 'reconnecting' && !intentional) joinRoom(code, true); }, RoomRetry.delay(++retryCount));
  }
  // Back from another app, or the network is back: phones freeze pages in the background, so check the line now rather than wait for a timer.
  function wake(away = 0) {
    const now = Date.now(); if (now - wokeAt < 800) return; wokeAt = now;
    if (role === 'host') {
      if (host) host.woke(away);
      else if (resumeTry) createRoom(resumeRoom);
      return;
    }
    if (role !== 'guest') return;
    if (status === 'reconnecting') {
      reconStart = now; retryCount = 0;   // time spent in the other app doesn't count as trying
      if (joinAt && now - joinAt < 3000) return;   // an attempt has only just started
      clearTimeout(retry); joinRoom(code, true);
    } else if (status === 'room' && conn) {
      if (now - lastPing > 13000) return conn.close();   // the host has given this line up: get a new one
      const c = conn, before = lastPing; c.send({ t: 'sync' });
      setTimeout(() => { if (conn === c && lastPing === before) c.close(); }, 5000);
    }
  }
  // The retry window is over. Don't forget the room: the home screen keeps its "Rejoin" card.
  function stopTrying() {
    const c = code;
    clearTimeout(retry); clearInterval(watchdog); clearInterval(reconTick);
    vcReset(); closeSheet(); releaseWake(); msgOk = false; RoomMsgs.reset();
    keepDrop(SESSION);
    role = null; view = null; status = 'home'; code = '';
    rejoinErr = `We couldn’t get back into room ${c} after ${RoomRetry.since(Date.now() - reconStart)}. The host may have closed it, or their phone may be asleep. Tap Rejoin to try again.`;
    render();
  }

  function leave(reason, kind) {
    intentional = true; wasMyTurn = false; turnAttention(false, true);
    clearTimeout(retry); clearTimeout(resumeTry); resumeTry = null; resuming = ''; joinNo++; joinAt = 0; clearInterval(watchdog); clearInterval(reconTick); stopSlow();
    vcReset();
    if (host) { host.close(); host = null; }
    if (conn) { conn.send({ t: 'leave' }); const c = conn; conn = null; setTimeout(() => c.close(), 150); }
    clearTimeout(hostSaveT); hostSaveT = null; keepDrop(SESSION); keepDrop(HOSTKEY); RoomMemory.clear(memStore);   // leaving on purpose (or being removed) forgets the room
    if (role === 'guest' && status === 'connecting' || kind === 'join') prefill = code;
    joinDiag = stage = '';
    role = null; view = null; status = 'home'; error = kind === 'join' ? '' : reason || ''; joinErr = kind === 'join' ? reason || '' : ''; rejoinErr = nameErr = ''; code = '';
    releaseWake(); msgOk = false; RoomMsgs.reset();
    closeSheet();
    render();
  }

  function send(msg) {
    if (role === 'host' && host) host.handle(myId, msg);
    else if (conn) conn.send(msg);
  }

  /* ---------- incoming ---------- */
  function onState(v) {
    view = v;
    saveHostSoon();
    vc().setRoster(v.voice || []); mafiaVoice();
    const g = v.game;
    if (g && g.kind !== rulesFor) { rulesFor = g.kind; if (el) window.showRulesOnce?.(g.kind); } else if (!g) rulesFor = '';   // rules dialog, once per game
    const myTurn = !!(g && g.you && !(g.st && g.st.over));
    const betweenDecisions = Date.now() - lastYouAt < 2500;   // after a Hit or Split the host is briefly nobody's-turn: that is still the same turn
    if (myTurn) lastYouAt = Date.now();
    if (myTurn && !wasMyTurn && !betweenDecisions) { navigator.vibrate?.([120, 60, 120]); Sfx.turn(); UI.announce('Your turn'); }
    turnAttention(myTurn && !!el);
    if (g && (g.kind === 'poker' || g.kind === 'blackjack')) {
      if (g.msg !== lastMsg) {
        if (/ calls | raises | bets | all-in|doubles/.test(g.msg)) Sfx.chips();
        else if (/ folds/.test(g.msg)) Sfx.fold();
        lastMsg = g.msg;
      }
      const key = g.kind + ':' + (g.handNo ?? g.round);
      if (g.phase === 'over' && celebrated !== key) {
        celebrated = key;
        if (g.kind === 'poker') {
          const s = g.seats.find(x => x.id === myId);
          if (s?.won) UI.burst(`You win ${fmt(s.won)}`, s.won >= 10 * g.bb ? 'big' : 'win');
          else if (s?.inHand && !s.folded) Sfx.lose();
        } else {
          const p = g.players.find(x => x.id === myId);
          if (p?.net > 0) UI.burst(p.hands.some(h => h.result === 'Blackjack!') ? 'Blackjack!' : `+${fmt(p.net)}`, p.hands.some(h => h.result === 'Blackjack!') ? 'big' : 'win');
          else if (p?.net < 0) Sfx.lose();
        }
      }
    }
    wasMyTurn = myTurn;
    if (g && g.turnKey !== lastTurnKey) { lastTurnKey = g.turnKey; raiseTo = 0; }
    if (g && g.st) {   // board games: animate the dice locally while the host is rolling
      clearInterval(rollAnim);
      if (g.st.rolling) rollAnim = setInterval(() => { rollFace = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)]; render(); }, 80);
    }
    render();
  }
  let rulesFor = '';
  // While it's your turn: the tab title and app badge say so (even from another tab) and the screen edge keeps pulsing until you have moved.
  let attn = false, baseTitle = null, glow = null, attnOffT = null, lastYouAt = 0;
  function turnAttention(on, now) {
    if (on) { clearTimeout(attnOffT); attnOffT = null; }
    else if (attn && !now) { if (!attnOffT) attnOffT = setTimeout(() => { attnOffT = null; turnAttention(false, true); }, 1500); return; }   // ride out the gap between decisions
    else clearTimeout(attnOffT);
    if (on === attn) return;
    attn = on;
    if (baseTitle === null) baseTitle = document.title;
    document.title = on ? '● Your turn - Card Room' : baseTitle;
    try { const r = on ? navigator.setAppBadge?.(1) : navigator.clearAppBadge?.(); r?.catch?.(() => {}); } catch {}
    glow?.remove(); glow = null;
    if (on) {   // keeps pulsing until the turn is over (the next call with on=false removes it)
      glow = document.createElement('div');
      glow.className = 'turn-glow'; glow.setAttribute('aria-hidden', 'true');
      document.body.appendChild(glow);
    }
  }
  let rollAnim = null, rollFace = [1, 1], bizInfo = null, bizManage = false, bizProfile = null, bizTrade = { t: null };
  /* ---------- messages (see messages.js) ---------- */
  const MSGSEEN = 'cardroom.msgSeen';   // the newest message this phone has shown, so what came in during a reload still counts as new
  let msgOk = false, msgParts = [];
  RoomMsgs.init({
    send: (text, k) => send({ t: 'msg', text, k }), opened: () => { if (emoOpen) openEmotes(false); },
    seen: id => { try { memStore.setItem(MSGSEEN, JSON.stringify({ code, id })); } catch {} },
  });
  function onMsg(e) {
    if (e.t === 'msgno') return RoomMsgs.refuse(e.why, e.k);
    if (e.t === 'msg') { if (e.m) RoomMsgs.add(e.m, e.k); if (role === 'host') saveHostSoon(); return; }
    msgParts = (e.first ? [] : msgParts).concat(Array.isArray(e.list) ? e.list : []);
    if (!e.last) return;
    if (role === 'host') code = host.code;
    let was = null; try { was = JSON.parse(memStore.getItem(MSGSEEN)); } catch {}
    RoomMsgs.load(msgParts, was && was.code === code ? +was.id || 0 : null);
    msgOk = true; syncMsgs();
  }
  // Why this player can't write right now: in Mafia the same rule as for reactions and microphones. The host checks it too.
  const msgQuiet = () => (!mfQuiet() ? '' : view.game.me < 0 ? 'You’re watching this Mafia game, so you can’t write until it ends.' : !view.game.st.mine.alive ? 'You’re out of this Mafia game, so you can’t write until it ends.' : 'It’s night, and nobody can write until morning.');
  function syncMsgs() {
    RoomMsgs.sync(!el || !msgOk || !view || !['room', 'reconnecting'].includes(status) ? null
      : { me: myId, quiet: msgQuiet(), away: status !== 'room', old: view.members.filter(m => m.noMsgs).map(m => m.name).join(', ') });
  }
  function onEvent(e) {
    if (e.t === 'vc') return voice?.onSignal(e);
    if (e.t === 'msg' || e.t === 'msgs' || e.t === 'msgno') return onMsg(e);
    if (e.t === 'toast') toast(e.text, e.ms);
    if (e.t === 'fx') {   // sounds and celebrations from Ludo / Business
      const mine = Array.isArray(e.who) ? e.who.includes(myId) : e.who === myId, n = e.name;
      if (n.startsWith('mf')) return MafiaView.sound(n);
      if (n === 'tprize') { if (mine) UI.burst('You win a prize!', 'big'); else Sfx.chips(); return; }
      if (n === 'tbogus') { if (mine) Sfx.lose(); return; }
      if (n === 'tover') { Sfx.win(); return; }
      if (n === 'deal') { Sfx.deal(); return; }
      if (n.startsWith('lc')) { LastCardView.fx(n, mine); return; }
      if (n === 'goal') { if (mine) Sfx.win(); else Sfx.lose(); return; }
      if (n === 'declare') { Sfx.win(); return; }
      if (n === 'win') { if (mine) UI.burst('You win the deal!', 'big'); return; }
      if (n === 'seqmade') { if (mine) UI.burst('Sequence!', 'win'); else Sfx.chips(); return; }
      if (n === 'seqwin') { const g = view?.game; if (mine) UI.burst(g && g.st && g.st.teams < g.st.players.length ? 'Your team wins!' : 'You win!', 'big'); else Sfx.lose(); return; }
      if (['dice', 'hop', 'chip', 'chips', 'capture'].includes(n)) Sfx[n]?.();
      else if (n === 'card') Sfx.flip();
      else if (['build', 'produce', 'trade', 'robber', 'steal'].includes(n)) catanFx(n, mine);
      else if (n === 'home') Sfx.win();
      else if ((n === 'lose' || n === 'jail') && mine) Sfx.lose();
      else if (n === 'winner') { if (mine) UI.burst('You win!', 'big'); else Sfx.lose(); }
      else if (n === 'finish' && mine) UI.burst(e.extra === 1 ? (Array.isArray(e.who) && new Set(e.who).size > 1 ? 'Your team wins!' : 'You win!') : ['', '', '2nd place!', '3rd place!'][e.extra] || 'Finished!', e.extra === 1 ? 'big' : 'win');
    }
    if (e.t === 'shot') (view?.game?.kind === 'pool' ? poolView : carView)?.play(e.info);
    if (e.t === 'emote') {
      emotes[e.from] = { e: e.e, until: Date.now() + 2600 };
      // Poker/Blackjack draw the emote on the player's seat; every other game has no seat to hang it on, so float it on screen.
      const kind = view?.game?.kind;
      if (el && view?.phase !== 'lobby' && kind !== 'poker' && kind !== 'blackjack') {
        const pop = document.createElement('div');
        pop.className = 'emote-pop' + (NUDGE_EMOTES.includes(e.e) ? ' nudge' : '');
        pop.innerHTML = `<span class="ep-e">${esc(e.e)}</span><span class="ep-n">${esc(member(e.from)?.name || '')}</span>`;
        document.body.appendChild(pop);
        setTimeout(() => pop.remove(), 2600);
      }
      setTimeout(render, 2700);
      render();
    }
  }
  function toast(text, ms) {
    UI.announce(text);
    const t = { text, id: Math.random() };
    toasts.push(t); toasts = toasts.slice(-2);
    renderToasts();
    setTimeout(() => { toasts = toasts.filter(x => x !== t); renderToasts(); }, ms || 2600);
  }

  /* ---------- screen wake lock (keeps the host's phone from sleeping) ---------- */
  async function keepAwake() {
    if (!('wakeLock' in navigator)) { wakeState = 'unsupported'; return refreshStatus(); }
    try {
      if (!wakeLock && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
        wakeState = 'ok';
      }
    } catch { wakeState = 'failed'; }
    refreshStatus();
  }
  const refreshStatus = () => { if (el && el.querySelector('#mp-status')) patch('#mp-status', statusBanner()); };
  function releaseWake() { try { wakeLock?.release(); } catch {} wakeLock = null; }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || status !== 'room') return;
    keepAwake();
    voice?.visible();
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') hiddenAt = Date.now(); else { const ms = hiddenAt ? Date.now() - hiddenAt : 0; hiddenAt = 0; wake(ms); } });
  addEventListener('pageshow', e => { if (e.persisted) wake(60000); });   // the page was kept whole while another one was open
  addEventListener('online', () => wake(60000));
  window.addEventListener('beforeunload', e => { if (role === 'host' && host) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- helpers ---------- */
  function readName() {
    const inp = el?.querySelector('#mp-name');
    const name = (inp ? inp.value : myName()).trim().slice(0, 16);
    if (!name) { nameErr = 'Type your name first so your friends know who you are.'; render(); el?.querySelector('#mp-name')?.focus(); return ''; }
    nameErr = '';
    idStore.setItem('cardroom.name', name);
    return name;
  }
  const hostNameNow = () => view?.members?.find(m => m.host)?.name || (role === 'host' ? myName() : '');
  const inviteUrl = () => location.origin + location.pathname + location.search + '#join/' + code + (hostNameNow() ? '/' + encodeURIComponent(hostNameNow()) : '');
  async function share() {
    const url = inviteUrl();
    try {
      if (navigator.share) await navigator.share({ title: 'Join my Card Room', text: `Join my card table! Room code: ${code}`, url });
      else { await navigator.clipboard.writeText(url); toast('Invite link copied'); }
    } catch {}
  }
  let qrCache = { code: '', svg: '' };
  function qrSvg() {
    if (qrCache.code === code) return qrCache.svg;
    try {
      const q = qrcode(0, 'M'); q.addData(inviteUrl()); q.make();
      qrCache = { code, svg: q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) };
    } catch { qrCache = { code, svg: '' }; }
    return qrCache.svg;
  }
  const member = id => view?.members.find(m => m.id === id);
  function deadline(name, key, remaining, total) {
    if (remaining == null) { delete deadlines[name]; return null; }
    const d = deadlines[name];
    if (!d || d.key !== key) deadlines[name] = { key, until: Date.now() + remaining, total: total || remaining };
    return deadlines[name];
  }
  const secsLeft = d => d ? `<span class="secs" data-until="${d.until}"></span>` : '';
  const bubble = id => { const e = emotes[id]; return e && e.until > Date.now() ? `<span class="emote-bubble${UI.nudgeCls(e.e)}">${e.e}</span>` : ''; };

  /* ---------- rendering ---------- */
  function patch(sel, html) {
    const node = el.querySelector(sel);
    if (node && node._html !== html) { UI.setHTML(node, html); node._html = html; }
  }
  function layout(kind, html) {
    if (el.dataset.kind !== kind) { el.dataset.kind = kind; el.scrollTop = 0; el.innerHTML = html + '<div id="mp-toasts" class="toasts"></div>'; renderToasts(true); }
  }

  function render() {
    if (!el) return;
    syncMsgs();
    if (ahView && !(status !== 'home' && view?.game?.kind === 'airhockey')) dropAirHockey();
    if (fbView && !(status !== 'home' && view?.game?.kind === 'foosball')) { fbView.destroy(); fbView = fbNet = fbGame = null; }
    if (poolView && !(status !== 'home' && view?.game?.kind === 'pool')) { poolView.destroy(); poolView = null; }
    if (!(status === 'room' && view && view.phase !== 'lobby' && view.game && view.game.kind === 'catan')) CatanView.reset();   // drop a stale Settlers announcement outside Settlers
    if (!(status === 'room' && view && view.phase !== 'lobby' && view.game)) { setTitle(''); headTools(''); }
    if (status === 'home') return renderHome();
    if (status === 'connecting' || (status === 'room' && !view)) {
      layout('wait', '<div id="mp-wait" class="mp-center"></div>');
      return patch('#mp-wait', `<div class="spinner"></div><p>${role === 'host' ? (resuming ? `Bringing back room ${esc(resuming)}…` : 'Creating your room…') : stage === 'link' ? `Found room ${esc(code)}. Connecting to the host’s phone…` : `Joining room ${esc(code)}…`}</p>
        <p class="slow" role="status">${!slow ? '' : stage === 'link' ? 'Taking longer than usual. The host is there, but the networks are slow to connect you.' : 'Taking longer than usual. Check your Wi-Fi or mobile data.'}</p>
        <button class="btn" data-c="cancel">Cancel</button>`);
    }
    if (status === 'reconnecting' && !view) {
      layout('wait', '<div id="mp-wait" class="mp-center"></div>');
      return patch('#mp-wait', `<div class="spinner"></div><p>Reconnecting to room ${esc(code)}…</p><p class="slow">Trying for ${RoomRetry.since(Date.now() - reconStart)}. The host may be away.</p><button class="btn" data-c="leave">Leave</button>`);
    }
    if (view.phase === 'lobby') renderLobby(); else renderGame();
    if (sheetOpen()) renderSheet();
  }

  function renderHome() {
    layout('home', `<div id="mp-home" class="mp-home">
      <div class="hero"><span>♠</span><span class="red">♥</span><span>♣</span><span class="red">♦</span></div>
      <div id="mp-rejoin" class="rejoin-slot"></div>
      <div id="mp-invite" class="invite-slot"></div>
      <p id="mp-notice" class="error notice" role="alert"></p>
      <label class="field"><span>Your name</span><input id="mp-name" maxlength="16" autocomplete="nickname" aria-describedby="mp-nameerr" value="${esc(myName())}" placeholder="e.g. Sam"></label>
      <p id="mp-nameerr" class="error" aria-live="polite"></p>
      <div class="join-box">
        <div class="jb-h">Join a friend’s room</div>
        <div class="row"><input id="mp-code" maxlength="80" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" inputmode="text" aria-label="Room code" aria-describedby="mp-codeerr" placeholder="ROOM CODE" value="${esc(prefill)}">
          <button class="btn scan" data-c="scan" aria-label="Scan the room’s QR code with your camera"><span aria-hidden="true">📷</span> Scan QR</button></div>
        <button class="btn primary big" data-c="join" id="mp-join">Join room</button>
        <p id="mp-codeerr" class="error" aria-live="polite"></p>
        <p id="mp-diag" class="diag"></p>
      </div>
      <div class="or"><span>or start your own</span></div>
      <button class="btn big" data-c="create">Create a room</button>
      ${Ident.ownTab ? '<p class="hint">Card Room is also open in another tab, so this tab is a separate player with its own name and seat.</p>' : ''}
      ${Net.local ? '<p class="hint">Test mode: rooms only work between tabs of this browser.</p>' : ''}
    </div>`);
    const mem = RoomMemory.load(memStore);
    const inv = invite;
    patch('#mp-rejoin', mem ? `<div class="rejoin-card"><div class="rj-t"><b>Back to your game?</b><small>You were in this room ${esc(ago(mem.at))}. Tap to get back in${mem.name ? ` as ${esc(mem.name)}` : ''}.</small></div>
        <div class="rj-a"><button class="btn primary" data-c="rejoin">Rejoin room ${esc(mem.code)}</button><button class="btn small linky" data-c="forget" aria-label="Forget room ${esc(mem.code)}">Forget</button></div>
        <p class="error" aria-live="polite">${esc(rejoinErr)}</p>${rejoinErr && joinDiag ? `<p class="diag">Details: ${esc(joinDiag)}</p>` : ''}</div>` : '');
    patch('#mp-invite', inv ? `<div class="invite-card"><b>Join ${inv.host ? esc(inv.host) + '’s' : 'this'} room ${esc(inv.code)}?</b><small>Type your name below, then tap Join.</small></div>` : '');
    patch('#mp-notice', esc(error));
    patch('#mp-nameerr', esc(nameErr));
    patch('#mp-codeerr', esc(joinErr));
    patch('#mp-diag', joinErr && joinDiag ? 'Details: ' + esc(joinDiag) : '');
    { const box = el.querySelector('#mp-code'); if (box && prefill && !box.value) box.value = prefill; }
    const nm = el.querySelector('#mp-name'); if (nm) nm.setAttribute('aria-invalid', nameErr ? 'true' : 'false');
    const ci = el.querySelector('#mp-code'); if (ci) ci.setAttribute('aria-invalid', joinErr ? 'true' : 'false');
    patch('#mp-join', invite && invite.host ? `Join ${esc(invite.host)}’s room` : 'Join room');
    el.querySelector('#mp-home').classList.toggle('has-invite', !!inv);
    el.querySelector('#mp-home').classList.toggle('has-rejoin', !!mem);
  }

  const GAME_UI = { poker: ['♠', 'Poker'], blackjack: ['♥', 'Blackjack'], ludo: ['🎲', 'Ludo'], megaludo: ['🪐', 'Mega Ludo'], business: ['🏙️', 'Business'], catan: ['🏝️', 'Settlers'], tambola: ['🎱', 'Tambola'], rummy: ['🃏', 'Rummy'], carrom: ['🎯', 'Carrom'], sequence: ['🔵', 'Sequence'], airhockey: ['🏒', 'Air Hockey'], foosball: ['⚽', 'Foosball'], lastcard: ['🎴', 'Last Card'], pool: ['🎱', '8-Ball Pool'], mafia: ['🕵️', 'Mafia'] };
  function copyCode() {
    const done = () => { copiedAt = Date.now(); const live = el?.querySelector('#lb-copied'); if (live) live.textContent = 'Room code copied'; render(); setTimeout(() => { if (Date.now() - copiedAt >= 1900) { const l = el?.querySelector('#lb-copied'); if (l) l.textContent = ''; render(); } }, 2000); };
    const fallback = () => { try { const t = document.createElement('textarea'); t.value = code; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); done(); } catch { toast('Couldn’t copy. The code is ' + code); } };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(code).then(done, fallback); else fallback();
  }
  function showQr() {
    const d = document.createElement('dialog');
    d.className = 'qr-dlg'; d.setAttribute('aria-label', 'Room QR code');
    d.innerHTML = `<div class="set"><div class="qr big">${qrSvg()}</div><p class="qr-code">${esc(code)}</p><p class="hint small">Friends point their camera at this, or type the code.</p><button class="btn primary" data-x>Close</button></div>`;
    document.body.appendChild(d);
    const close = () => { d.close(); d.remove(); };
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-x]')) close(); });
    d.addEventListener('cancel', () => d.remove());
    d.showModal();
  }

  // host only: friends whose phones are still connecting, or couldn't get through
  function joiningHTML() {
    if (role !== 'host' || !host || !host.joining.length) return '';
    const on = host.joining.filter(x => x.state === 'connecting').length, bad = host.joining.filter(x => x.state === 'failed');
    return `<div class="joining" role="status">${on ? `<p><span class="spinner tiny" aria-hidden="true"></span> ${on > 1 ? on + ' players are' : 'A player is'} connecting…</p>` : ''}
      ${bad.length ? `<p class="bad"><b>A player couldn’t connect.</b> Their network or yours blocks it. Turn off any VPN, or join the same Wi-Fi, then ask them to try again.</p><p class="diag">Details: ${esc(bad[bad.length - 1].detail)}</p>` : ''}</div>`;
  }

  let pickOpen = false;   // the host's list of all games is folded away once one is chosen
  function renderLobby() {
    layout('lobby', `<div id="mp-status"></div><div class="lobby">
      <div id="lb-games"></div>
      <div id="lb-code" class="code-box"></div>
      <div id="lb-members"></div>
      <div id="lb-voice"></div>
      <div id="lb-wins"></div>
      <div id="lb-settings"></div>
      <div id="lb-leave"></div>
    </div><div id="g-over"></div><div id="lb-copied" class="sr-only" aria-live="polite"></div><div id="lb-buttons" class="lb-bar"></div>`);
    const isHost = view.hostId === myId, s = view.settings;
    const hostName = view.members.find(m => m.host)?.name || 'The host';
    const n = view.members.length, gm = s.game, fit = gameFit(gm, n), gname = GAME_LIMITS[gm].name;
    const copied = Date.now() - copiedAt < 2000;
    const N = view.night || null, people = view.members.filter(m => !m.bot).length;
    patch('#lb-games', N?.started ? nightProgress(N, isHost) : `<h3>${N ? 'Game night' : 'Game'}</h3>
      ${isHost ? `<div class="seg night-seg" role="group" aria-label="One game or a game night"><button type="button" data-c="night" data-op="off" class="${N ? '' : 'on'}" aria-pressed="${!N}">One game</button><button type="button" data-c="night" data-op="on" class="${N ? 'on' : ''}" aria-pressed="${!!N}">Game night</button></div>
      ${N ? `<p class="hint small">Tap the games to play, in order. Points from each one add up to the winner of the night.</p>${N.last ? champCard(N.last) : ''}` : ''}
      ${!N && !pickOpen ? `<div class="chosen"><span class="gt-i" aria-hidden="true">${GAME_UI[gm][0]}</span><div><b>${gname}</b><small>${fit.range} players · ${fit.ok ? `fits the ${n} in this room` : esc(fit.reason)}</small></div><button type="button" class="btn small" data-c="pickgame" aria-expanded="false">Change game</button></div>` : `
      <div class="game-grid" role="group" aria-label="${N ? 'Choose the games for the night' : 'Choose a game'}">${Object.keys(GAME_UI).map(id => {
        const f = gameFit(id, N ? people : n), [ic, nm] = GAME_UI[id], at = N ? N.games.indexOf(id) : -1, on = N ? at >= 0 : gm === id;
        const nb = N ? nightBots(id, people, N.bots) : 0, ok = N ? nb !== null : f.ok;
        return `<button type="button" class="gt${on ? ' on' : ''}${ok ? '' : ' nofit'}" aria-label="${nm}, ${f.range} players, ${!ok ? esc(f.need) : N && nb ? `with ${nb} computer${nb > 1 ? 's' : ''}` : `fits ${N ? people : n}`}" ${N ? `data-c="night" data-op="toggle" data-g="${id}"` : `data-set="game" data-v="${id}"`} aria-pressed="${on}">
          ${N && on ? `<span class="gt-no" aria-label="Game ${at + 1}">${at + 1}</span>` : ''}<span class="gt-i" aria-hidden="true">${ic}</span><span class="gt-n">${nm}</span>
          <span class="gt-r">${f.range} players</span>
          <span class="gt-f ${ok ? 'ok' : 'no'}">${!ok ? esc(f.need) : N ? (nb ? `✓ With ${nb} computer${nb > 1 ? 's' : ''}` : `✓ Fits ${people}`) : `✓ Fits ${n}`}</span></button>`;
      }).join('')}</div>`}${N ? nightPlan(N, true) : ''}`
      : N ? `<p class="hint small">${esc(hostName)} is planning a game night. Points from each game add up to the winner of the night.</p>${N.last ? champCard(N.last) : ''}${nightPlan(N, false)}`
      : `<div class="chosen"><span class="gt-i" aria-hidden="true">${GAME_UI[gm][0]}</span><div><b>${esc(hostName)} chose ${gname}</b>
          <small>${fit.range} players · ${fit.ok ? `fits the ${n} in this room` : esc(fit.reason)}</small></div></div>`}`);
    patch('#lb-code', `<button class="qr-btn" data-c="qr" aria-label="Show a bigger QR code"><span class="qr">${qrSvg()}</span><span class="qr-zoom" aria-hidden="true">Tap to enlarge</span></button>
      <div class="inv-t"><small>Room code · tap to copy</small>
        <button class="code" data-c="copy" aria-label="Room code ${esc(code.split('').join(' '))}. Tap to copy"><span class="code-txt">${esc(code)}</span>${[...code].map(c => `<i aria-hidden="true">${esc(c)}</i>`).join('')}</button>
        <span class="copied${copied ? ' on' : ''}" aria-hidden="true">${copied ? '✓ Copied' : ''}</span>
        <small>Friends scan the QR or type the code in “Play with friends”.</small>
        <button class="btn small" data-c="share">Share invite link</button></div>`);
    patch('#lb-members', `<h3>Players <small>(${n}/${Math.max(MAX_MEMBERS, GAME_LIMITS[gm].max)})</small></h3>
      <ul class="members">${view.members.map(m => `<li class="${m.online ? '' : 'off'}" data-vid="${esc(m.id)}">
        ${UI.avatar(m.name, m.id, m.bot)}<span class="nm">${esc(m.name)}${m.id === myId ? ' <em>(you)</em>' : ''}${m.host ? ' <span class="pill host">Host</span>' : ''}${m.bot ? ' <span class="pill cpu">Computer</span>' : ''}${vcTag(m.id)}${bubble(m.id)}${m.online || m.bot ? '' : ' <em>offline</em>'}</span>
        ${['poker', 'blackjack'].includes(gm) ? `<span class="chips-l">${fmt(m.chips)}</span>` : ''}
        ${isHost && !m.host ? `<button class="x" data-c="kick" data-id="${esc(m.id)}" aria-label="Remove ${m.bot ? 'computer player ' : ''}${esc(m.name)} from the room">✕</button>` : ''}
      </li>`).join('')}</ul>${joiningHTML()}`);
    patch('#lb-voice', vcCard());
    patch('#lb-wins', view.wins?.table?.length ? scoreCard(isHost ? '<button class="btn small" data-c="resetboard">Reset scoreboard</button>' : '') : view.wins?.log.length ? winsHTML() : '');
    const opt = (key, vals, cur, label = v => v) => `<select data-set="${key}" ${isHost ? '' : 'disabled'}>${vals.map(v => `<option value="${v}" ${v == cur ? 'selected' : ''}>${label(v)}</option>`).join('')}</select>`;
    const nightHands = N && ['poker', 'blackjack'].includes(gm) ? `<label>Length in the game night ${isHost && !N.started ? `<select data-night="hands">${NIGHT_HANDS.map(v => `<option value="${v}" ${v === N.hands ? 'selected' : ''}>${v} ${gm === 'poker' ? 'hands' : 'rounds'}</option>`).join('')}</select>` : `<b class="static-val">${N.hands} ${gm === 'poker' ? 'hands' : 'rounds'}</b>`}</label>` : '';
    const poker = gm === 'poker', board = ['ludo', 'megaludo', 'business', 'catan', 'tambola', 'rummy', 'carrom', 'sequence', 'airhockey', 'foosball', 'lastcard', 'pool', 'mafia'].includes(gm);
    const bots = `<label>Computer players <span class="stepper">${isHost ? `<button data-c="bots" data-d="-1" aria-label="Fewer computer players">−</button>` : ''}<b>${s.bots}</b>${isHost ? `<button data-c="bots" data-d="1" aria-label="More computer players">+</button>` : ''}</span></label>`;
    patch('#lb-settings', `<h3>${gname} settings ${isHost ? '' : '<small>(set by the host)</small>'}</h3>
      <div class="opts">${nightHands}
        ${gm === 'poker' || gm === 'blackjack' ? `<label>Starting chips ${opt('startChips', [500, 1000, 2000, 5000, 10000], s.startChips, fmt)}</label>` : ''}
        ${poker ? `
          <label>Blinds <small class="gloss">(forced starting bets)</small> ${opt('bb', [10, 20, 50, 100, 200], s.bb, v => `${fmt(v / 2)} / ${fmt(v)}`)}</label>${bots}
          <label>Pause between hands ${opt('handPause', [5, 8, 12, 20], s.handPause || 8, v => v + ' sec')}</label>
          <label class="check"><input type="checkbox" data-set="blindsUp" ${s.blindsUp ? 'checked' : ''} ${isHost ? '' : 'disabled'}> Tournament mode: blinds double every 10 hands</label>` : ''}
        ${gm === 'blackjack' ? `<label>Minimum bet ${opt('minBet', [5, 10, 25, 50, 100], s.minBet, fmt)}</label>` : ''}
        ${gm === 'ludo' ? `${bots}${LUDO.canTeam(n) ? `<label>Format ${opt('ludoTeams', [false, true], s.ludoTeams === true, v => n === 2 ? (v ? 'Teams · 2 colours' : '1 colour each') : v ? '2 teams of 2' : 'Everyone for themselves')}</label>` : ''}<label class="check"><input type="checkbox" data-set="ludoKill" ${s.ludoKill === true ? 'checked' : ''} ${isHost ? '' : 'disabled'}> Must capture before entering home</label>` : ''}
        ${gm === 'megaludo' ? `${bots}${MEGA.canTeam(n) ? `<label>Format ${opt('megaTeams', [false, true], s.megaTeams === true, v => n === 2 ? (v ? 'Teams · 2 colours' : '1 colour each') : v ? `${n / 2} teams of 2` : 'Everyone for themselves')}</label>` : ''}<label>Tokens each ${opt('megaTokens', [2, 3, 4], s.megaTokens || 4)}</label><label class="check"><input type="checkbox" data-set="megaKill" ${s.megaKill === true ? 'checked' : ''} ${isHost ? '' : 'disabled'}> Must capture before entering home</label>` : ''}
        ${gm === 'catan' ? bots : ''}
        ${gm === 'tambola' ? `${bots}<label>Tickets each ${opt('tamTickets', [1, 2, 3], s.tamTickets)}</label>
          <label>Calling speed ${opt('tamSpeed', [3, 5, 8, 12], s.tamSpeed, v => ({ 3: 'Fast', 5: 'Normal', 8: 'Relaxed', 12: 'Slow' }[v]))}</label>` : ''}
        ${gm === 'rummy' ? `${bots}<label>Deals ${opt('rumDeals', [1, 2, 3, 5], s.rumDeals, v => v + (v > 1 ? ' (lowest total wins)' : ''))}</label>` : ''}
        ${gm === 'sequence' ? `${bots}${n === 6 ? `<label>Teams ${opt('seqTeams', [2, 3], s.seqTeams || 2, v => v === 2 ? '2 teams of 3' : '3 teams of 2')}</label>` : `<label>Format <b class="static-val">${({ 2: '1 vs 1', 3: 'Everyone for themselves (3 players)', 4: '2 teams of 2' })[n] || 'Needs 2, 3, 4 or 6 players'}</b></label>`}` : ''}
        ${gm === 'carrom' ? `${bots}<label>Computer skill ${opt('carLevel', [0, 1, 2], s.carLevel ?? 1, v => ['Easy', 'Medium', 'Hard'][v])}</label>` : ''}
        ${gm === 'airhockey' ? `${bots}<label>Computer skill ${opt('ahLevel', [0, 1, 2], s.ahLevel ?? 1, v => ['Easy', 'Medium', 'Hard'][v])}</label><label>Goals to win ${opt('ahGoals', [3, 5, 7, 10], s.ahGoals || 7)}</label>` : ''}
        ${gm === 'foosball' ? `${bots}<label>Computer skill ${opt('fbLevel', [0, 1, 2], s.fbLevel ?? 1, v => ['Easy', 'Medium', 'Hard'][v])}</label><label>Play to ${opt('fbTo', [3, 5, 7, 10], s.fbTo || 5, v => v + ' goals')}</label>` : ''}
        ${gm === 'lastcard' ? `${bots}<label>Computer skill ${opt('lcLevel', [0, 1, 2], s.lcLevel ?? 1, v => ['Easy', 'Medium', 'Hard'][v])}</label><label>Game length ${opt('lcTo', [0, 200, 500], s.lcTo || 0, v => v ? `First to ${v} points` : 'One round')}</label>
          ${[['lcStack', 'House rule: stack Draw cards'], ['lcUntil', 'House rule: draw until you can play']].map(([k, t]) => `<label class="check"><input type="checkbox" data-set="${k}" ${s[k] ? 'checked' : ''} ${isHost ? '' : 'disabled'}> ${t}</label>`).join('')}` : ''}
        ${gm === 'pool' ? `${bots}<label>Computer skill ${opt('poolLevel', [0, 1, 2], s.poolLevel ?? 1, v => ['Easy', 'Medium', 'Hard'][v])}</label>` : ''}
        ${gm === 'mafia' ? `${bots}<label>Mafia ${opt('mfMafia', [0, ...Array.from({ length: MAFIA.maxMafia(n) }, (_, i) => i + 1)], Math.min(s.mfMafia || 0, MAFIA.maxMafia(n)), v => v || `Suggested (${MAFIA.autoMafia(n, s.mfJest === true)})`)}</label><label>Night ${opt('mfNight', [20, 30, 45, 60], s.mfNight || 30, v => v + ' sec')}</label><label>Discussion ${opt('mfTalk', [60, 120, 180, 300], s.mfTalk || 120, v => v / 60 + ' min')}</label>${[['mfDet', 'Detective', s.mfDet !== false], ['mfDoc', 'Doctor', s.mfDoc !== false], ['mfJest', 'Jester (wins if voted out)', s.mfJest === true], ['mfReveal', 'Show a player’s role when they go', s.mfReveal !== false]].map(([k, t, on]) => `<label class="check"><input type="checkbox" data-set="${k}" ${on ? 'checked' : ''} ${isHost ? '' : 'disabled'}> ${t}</label>`).join('')}` : ''}
        ${gm === 'business' ? `<label>Starting money ${opt('bizCash', [10000, 15000, 20000, 30000], s.bizCash, v => '₹' + v.toLocaleString('en-IN'))}</label>
          <label>Game length ${opt('bizRounds', [0, 15, 25, 40], s.bizRounds, v => v ? v + ' rounds' : 'Until one is left')}</label>${bots}` : ''}
        ${gm === 'airhockey' || gm === 'foosball' || gm === 'mafia' ? '' : `<label>Turn timer ${opt('timer', [0, 15, 30, 60], s.timer, v => v ? v + ' sec' : 'Off')}</label>`}
      </div>
      ${board ? `<p class="hint small">${({ ludo: `${n === 4 ? (s.ludoTeams === true ? `Teams: ${[0, 1].map(i => `${esc(view.members[i].name)} & ${esc(view.members[i + 2].name)}`).join(' against ')}. Partners sit opposite each other and never capture each other. The first team to bring all 8 tokens home wins.` : 'One colour each. Pick 2 teams of 2 to play with a partner.') : n !== 2 ? 'One colour each. Teams needs 2 players (two colours each) or 4 (2 vs 2).' : s.ludoTeams === true ? `Teams: ${esc(view.members[0].name)} plays Red and Yellow, ${esc(view.members[1].name)} plays Green and Blue. Your two colours never capture each other. The first to bring all 8 tokens home wins.` : 'One colour each, red against yellow. Pick Teams to play two colours each.'} Roll a 6 to bring a token out.`, megaludo: `${s.megaTeams === true && MEGA.canTeam(n) ? `${n === 2 ? `Teams: ${esc(view.members[0].name)} plays Red and Yellow, ${esc(view.members[1].name)} plays Green and Blue.` : `Teams: ${view.members.slice(0, n / 2).map((m, i) => `${esc(m.name)} & ${esc(view.members[i + n / 2].name)}`).join(', ')}. Partners sit opposite each other.`} Partners never capture each other. The first side with all ${2 * (s.megaTokens || 4)} tokens home wins.` : `Up to 8 players, one colour each. The board has an arm for every player.${MEGA.canTeam(n) ? '' : ' Teams needs an even number of players.'}`} Roll a 6 to bring a token out. Big tables take a while, so fewer tokens each makes a quicker game.`, tambola: 'Everyone gets their own ticket(s) and the host calls the numbers. Claim a prize the moment you complete it. “Early Five” means the first five numbers you have marked.', rummy: 'Indian Rummy with 13 cards each. Your cards stay private on your phone. “Drop” means leaving a deal early for 20 points (40 if you have already drawn).', carrom: 'With 2 players it is one against one. With 4 it is two partnerships, and partners sit opposite each other.', airhockey: 'Real-time: with 2 players it is one against one. With 4 it is 2 against 2, and partners guard the left and right halves of their end.', sequence: 'Play a card, then put a chip on its space. Five chips in a row make a sequence. Teams sit alternately (players 1, 3, 5 against 2, 4, 6). Your cards stay private on your phone.', catan: 'Build roads and towns on the island and trade with friends. With 5 or 6 players the island is bigger, and everyone can build between turns. Your cards stay private on your phone.', business: 'Buy cities, collect rent and outlast the others.', lastcard: 'The Uno-style card game: match the colour, number or symbol and get rid of your cards first. Tap “Last card!” when you are down to one. Your cards stay private on your phone.', foosball: 'Table football in real time. With 2 players it is one against one. With 4 it is two pairs: players 1 and 2 mind goal and defence, their partners 3 and 4 the midfield and attack.', pool: 'With 2 players it is one against one. With 4 it is two pairs (players 1 and 3 against 2 and 4), taking turns to shoot.', mafia: 'Secret roles for 5 to 12 players. The phones are the narrator, so nobody has to sit out. The host plays too and sees no more than anyone else.' })[gm]} Everyone plays on their own phone. ${gm === 'airhockey' ? 'If someone drops out, a computer minds their mallet until they are back.' : gm === 'mafia' ? 'If someone’s phone drops, the game does not wait for them. If they leave, a computer takes over their secret role.' : gm === 'foosball' ? 'If someone drops out, the computer plays for them.' : 'If someone’s time runs out, a move is made for them.'}</p>`
        : isHost && ['poker', 'blackjack'].includes(gm) ? (N ? '<p class="hint small">Everyone starts with the same chips. Whoever wins the most in this game gets the most points.</p>' : '<p class="hint small">Changing starting chips resets everyone’s chips.</p>') : ''}`);
    const nightBad = N && !N.started ? N.games.find(g => nightBots(g, people, N.bots) === null) : null, nightWhy = !N || N.started ? '' : N.games.length < 2 ? 'Pick at least 2 games.' : nightBad ? `${GAME_LIMITS[nightBad].name} doesn’t work with ${people} ${people === 1 ? 'person' : 'people'}. Take it off the list.` : '';
    const bar = isHost && N
      ? `<button class="btn primary big" data-c="start" ${nightWhy ? 'disabled aria-describedby="lb-why"' : ''}>${N.started ? (N.games[N.i] ? `Play ${gname}` : 'Crown the winner') : `Start game night${N.games.length > 1 ? ` · ${N.games.length} games` : ''}`}</button>${nightWhy ? `<p id="lb-why" class="bar-why">${esc(nightWhy)}</p>` : ''}`
      : isHost
      ? `<button class="btn primary big" data-c="start" ${fit.ok ? '' : 'disabled aria-describedby="lb-why"'}>Start ${gname}</button>
         ${fit.ok ? '' : `<p id="lb-why" class="bar-why">${esc(fit.reason)}. ${n < GAME_LIMITS[gm].min ? 'Invite a friend or add a computer player.' : 'Remove a player or a computer player, or pick another game.'}</p>`}`
      : `<p class="waiting">Waiting for ${esc(hostName)} to start…</p>`;
    patch('#lb-buttons', bar);
    patch('#lb-leave', `<button class="btn ${isHost ? 'danger' : ''}" data-c="leave">${isHost ? 'Close room' : 'Leave room'}</button>`);
    patch('#mp-status', statusBanner());
    renderOver();   // the winner of the night is crowned here
  }

  /* ---------- Game night ---------- */
  const plays = N => N.played.filter(p => !p.skipped).length;
  function nightPlan(N, edit) {
    if (!N.games.length) return '';
    const s = view.settings;
    return `<ol class="night-plan" aria-label="Tonight’s games">${N.games.map((g, i) => {
      const inner = `<span class="np-no">${i + 1}</span><span aria-hidden="true">${GAME_UI[g][0]}</span><b>${GAME_UI[g][1]}</b>`;
      return `<li class="${edit && s.game === g ? 'on' : ''}">${edit ? `<button type="button" class="np-main" data-c="night" data-op="pick" data-g="${g}" aria-pressed="${s.game === g}">${inner}<small>${s.game === g ? 'Settings below' : 'Settings'}</small></button>
        <button type="button" class="np-b" data-c="night" data-op="up" data-g="${g}" ${i ? '' : 'disabled'} aria-label="Move ${GAME_UI[g][1]} earlier">↑</button><button type="button" class="np-b" data-c="night" data-op="toggle" data-g="${g}" aria-label="Take ${GAME_UI[g][1]} off the list">✕</button>` : `<span class="np-main">${inner}</span>`}</li>`;
    }).join('')}</ol>${edit ? '<p class="hint small">Computer players join or leave by themselves so each game has the right number. Only people can win the night.</p>' : ''}`;
  }
  function nightTableHTML(table, gain, title) {
    return `<div class="sb-mini night-t"><h4>${title}</h4><ol>${table.map(e => `<li class="${e.id === myId ? 'me' : ''}"><span class="sb-r">${e.pts > 0 ? ['', '🥇', '🥈', '🥉'][e.place] || e.place : '–'}</span><span class="sb-n">${esc(e.name)}</span>${gain?.[e.id] ? `<em>+${gain[e.id]}</em>` : ''}<b>${e.pts}<small> pts</small></b><small class="sb-w">${e.wins} win${e.wins === 1 ? '' : 's'}</small></li>`).join('')}</ol></div>`;
  }
  function champCard(last) {
    const n = last.names;
    return `<div class="night-champ"><span aria-hidden="true">👑</span><div><b>${n.length ? `${esc(n.join(' & '))} won the last game night` : 'Nobody scored in the last game night'}</b><small>${last.table.slice(0, 4).map(t => `${esc(t.name)} ${t.pts}`).join(' · ')}</small></div></div>`;
  }
  // the lobby in the middle of a game night: what has been played, the points and what is next
  function nightProgress(N, isHost) {
    return `<h3>Game night <small>(game ${Math.min(N.i + 1, N.games.length)} of ${N.games.length})</small></h3>
      <ol class="night-plan" aria-label="Tonight’s games">${N.games.map((g, i) => {
        const p = N.played[i], st = p ? (p.skipped ? 'Skipped' : p.draw ? 'Draw' : `🏆 ${esc(p.names.join(' & '))}`) : i === N.i ? 'Up next' : '';
        return `<li class="${i === N.i ? 'on' : p ? 'done' : ''}"><span class="np-main"><span class="np-no">${p && !p.skipped ? '✓' : i + 1}</span><span aria-hidden="true">${GAME_UI[g][0]}</span><b>${GAME_UI[g][1]}</b><small>${st}</small></span></li>`;
      }).join('')}</ol>${nightTableHTML(N.table, null, 'Tonight’s points')}
      ${isHost ? `<div class="row wrap night-act">${N.games[N.i] ? `<button class="btn small" data-c="night" data-op="skip">Skip ${GAME_UI[N.games[N.i]][1]}</button>` : ''}<button class="btn small" data-c="night" data-op="end">End game night</button></div>` : ''}`;
  }

  const updAvail = () => !!(window.CardUpdate && window.CardUpdate.available());
  const statusBanner = () => {
    let h = '';
    if (status === 'reconnecting') {
      const away = navigator.onLine === false ? 'Your phone is offline - reconnecting…' : Date.now() - reconStart < 8000 ? 'Getting you back into the game…' : 'Can’t reach the host - they may be in another app';
      h += `<div class="banner" role="status"><b>${away}</b><small>Connection lost - reconnecting… trying for ${RoomRetry.since(Date.now() - reconStart)}. Your seat is kept.</small></div>`;
    }
    if (view && view.recovering) {
      const secs = Math.max(0, Math.ceil((view.recovering.until - Date.now()) / 1000)), w = view.recovering.waiting || [];
      h += `<div class="banner" role="status"><b>The host's app reloaded — the game is paused</b><small>${w.length ? `Waiting for ${esc(w.join(', '))} to reconnect` : 'Everyone is back'} · carries on in ${secs}s at most. Nothing is lost${view.game && (view.game.kind === 'poker' || view.game.kind === 'blackjack') ? '; the hand in progress is cancelled and chips are returned' : ''}.</small></div>`;
    }
    if (role === 'host' && status === 'room' && !hintGone) {
      const bad = wakeState === 'unsupported' ? 'Your browser can’t keep the screen on for you.' : wakeState === 'failed' ? 'Your phone wouldn’t keep the screen on.' : '';
      if (bad || !hintSeen()) h += `<div class="banner hint-banner"><span><b>${bad ? bad + ' ' : ''}Keep this screen on.</b> If your phone sleeps, the game pauses for everyone.</span><button class="btn small" data-c="dismisshint">Got it</button></div>`;
    }
    return h + (updAvail() ? '<div class="banner upd"><button class="btn small primary" data-c="update">⬆ New version available — update now</button></div>' : '');
  };
  window.addEventListener('cr-update', () => { if (el && view && status === 'room') { render(); renderSheet(); } });

  // The header carries what used to take a row of its own above every game: the game's name under the room code and, with the
  // phone on its side, the reactions and voice buttons.
  const setTitle = info => {
    const t = document.getElementById('title'), h = status === 'room' && code ? `<span class="rm-w">Room </span>${esc(code)}${info ? `<small>${info}</small>` : ''}` : 'Play with friends';
    if (t._mp !== h || t.textContent !== t._txt) { t.innerHTML = h; t._mp = h; t._txt = t.textContent; }   // (another screen may have changed it)
  };
  const sideways = matchMedia('(orientation: landscape)');
  sideways.addEventListener?.('change', () => { if (el && view && status === 'room') render(); });
  function headTools(html) {
    const n = document.getElementById('room-tools'); if (!n) return;
    n.hidden = !html; n.onclick = onClick;
    if (n._html !== html) { n.innerHTML = html; n._html = html; }
  }
  const EMO_BTN = () => `<button class="btn small emo-btn" data-c="emotes" aria-label="Reactions" title="Reactions" aria-expanded="${emoOpen}"><span aria-hidden="true">😀</span></button>`;
  // The host's own pause button, next to the voice button (Mafia has one in its host controls). Everyone else sees the paused screen.
  function pauseBtn(g) {
    if (view.hostId !== myId || !PAUSE_LABEL[g.kind] || g.kind === 'mafia' || g.st?.over || view.over) return '';
    const t = g.paused ? 'Resume the game' : PAUSE_LABEL[g.kind];
    return `<button class="btn small pause-btn${g.paused ? ' on' : ''}" data-c="pause" aria-label="${t}" title="${t}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${g.paused ? 'M8 5.5v13l10.5-6.5z' : 'M8.5 6v12M15.5 6v12'}" fill="${g.paused ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
  }
  function renderPaused(g) {
    const on = !!g.held && !g.st?.over && !view.recovering, host = view.members.find(m => m.id === view.hostId)?.name || 'The host';
    for (const s of ['#g-main', '#g-actions']) el.querySelector(s).inert = on;
    patch('#g-pause', !on ? '' : `<div class="gp-card"><h2>Paused</h2><p>${view.hostId === myId ? 'Turns and clocks are waiting.' : `${esc(host)} paused the game. It carries on from here.`}</p>${view.hostId === myId ? '<button class="b b-raise big" data-c="pause">Resume the game</button>' : ''}</div>`);
  }
  let emoOpen = false, stripRO = null;
  function openEmotes(on) {
    emoOpen = on; el?.querySelector('.mp-game')?.classList.toggle('emo', on);
    document.querySelectorAll('.emo-btn').forEach(b => b.setAttribute('aria-expanded', on));
  }
  function renderGame() {
    const g = view.game;
    layout('game-' + (g.kind === 'megaludo' ? 'ludo' : g.kind),   // Mega Ludo shares Ludo's room layout
       `<div class="mp-game">
      <div id="g-top" class="g-top"></div>
      <div id="mp-status"></div>
      <div id="g-main"></div>
      <div id="g-actions" class="p-actions"></div>
      <div id="g-emotes" class="emote-bar"></div>
      <div id="g-pause"></div>
      <div id="g-over"></div>
    </div>`);
    const box = el.querySelector('.mp-game');
    if (!box._ro && typeof ResizeObserver !== 'undefined') {   // on a wide screen the turn strip sits above the side column: tell the games how tall it is
      const st = box.querySelector('#mp-status'); stripRO?.disconnect();
      box._ro = stripRO = new ResizeObserver(() => box.style.setProperty('--strip-h', `${st.offsetHeight ? st.offsetHeight + 8 : 0}px`)); stripRO.observe(st);
      emoOpen = false;
    }
    const extra = g.kind === 'poker' ? `♠ Poker · Hand ${g.handNo}${view.night?.started ? `/${view.night.hands}` : ''} · Blinds ${fmt(g.sb)}/${fmt(g.bb)}`
      : g.kind === 'blackjack' ? `♥ Blackjack${view.night?.started ? ` · Round ${Math.max(1, g.round)}/${view.night.hands}` : ''} · Min bet ${fmt(g.minBet)}`
        : g.kind === 'ludo' ? `🎲 Ludo${g.st.teams ? ' · Teams' : ''}` : g.kind === 'megaludo' ? `🪐 Mega Ludo${g.st.teams ? ' · Teams' : ''}` : g.kind === 'catan' ? '🏝️ Settlers' : g.kind === 'tambola' ? '🎱 Tambola' : g.kind === 'rummy' ? `🃏 Rummy${g.st.deals > 1 ? ` · Deal ${g.st.deal}/${g.st.deals}` : ''}` : g.kind === 'carrom' ? '🎯 Carrom' : g.kind === 'sequence' ? '🔵 Sequence' : g.kind === 'airhockey' ? '🏒 Air Hockey' : g.kind === 'foosball' ? '⚽ Foosball' : g.kind === 'lastcard' ? `🎴 Last Card${g.st.to ? ` · Round ${g.st.round}` : ''}` : g.kind === 'pool' ? '🎱 8-Ball Pool' : g.kind === 'mafia' ? '🕵️ Mafia' : `🏙️ Business${g.st.rounds ? ` · Round ${Math.min(g.st.round, g.st.rounds)}/${g.st.rounds}` : ''}`;
    const info = `${view.night?.started && !view.over ? `<b>Night ${view.night.i + 1}/${view.night.games.length}</b> · ` : ''}${extra}${g.paused ? ' · <b>Paused</b>' : ''}${g.me === -1 && g.st ? ' · watching' : ''}`, tools = pauseBtn(g) + EMO_BTN() + vcTopButtons();
    setTitle(info); headTools(sideways.matches ? tools : '');
    patch('#g-top', `<span>${info}</span>${sideways.matches ? '' : `<span class="g-top-r">${tools}</span>`}`);
    patch('#mp-status', statusBanner() + turnStripHTML(g) + watchNote(g));
    renderPaused(g);
    if (g.kind === 'poker') renderPoker(g);
    else if (g.kind === 'blackjack') renderBlackjack(g);
    else if (g.kind === 'ludo') renderLudo(g);
    else if (g.kind === 'megaludo') renderMegaLudo(g);
    else if (g.kind === 'catan') renderCatan(g);
    else if (g.kind === 'tambola') renderTambola(g);
    else if (g.kind === 'rummy') renderRummy(g);
    else if (g.kind === 'carrom') renderCarrom(g);
    else if (g.kind === 'sequence') renderSequence(g);
    else if (g.kind === 'airhockey') renderAirHockey(g);
    else if (g.kind === 'foosball') renderFoosball(g);
    else if (g.kind === 'lastcard') renderLastCard(g);
    else if (g.kind === 'pool') renderPool(g);
    else if (g.kind === 'mafia') renderMafia(g);
    else renderBusiness(g);
    patch('#g-emotes', EMOTES.map(e => `<button data-c="emote" data-e="${e}" aria-label="${EMOTE_LABELS[e] || 'Reaction'}"><span aria-hidden="true">${e}</span></button>`).join(''));
    renderOver();
  }

  /* ---------- turn strip, watcher banner, game-over sheet ---------- */
  // Who is on turn right now (null when nobody is, e.g. between hands or in Tambola).
  function turnInfo(g) {
    if (g.held && !g.st.over) return { info: 'Paused' };
    if (g.kind === 'mafia') return null;   // everyone acts at once: the game's own heading says what to do
    if (g.kind === 'poker') {
      const s = g.phase === 'play' && g.seats.find(x => x.turn);
      return s ? { id: s.id, name: member(s.id)?.name, bot: member(s.id)?.bot, mine: !!g.you, rem: g.turnRemaining } : null;
    }
    if (g.kind === 'blackjack') {
      if (g.phase === 'betting') return { info: g.canBet ? 'Place your bet' : 'Waiting for everyone to bet', rem: g.betRemaining, key: 'b' + g.round };
      if (g.phase === 'dealer') return { info: 'The dealer is playing' };
      const m = g.phase === 'play' && g.turn && member(g.turn.id);
      return m ? { id: m.id, name: m.name, bot: m.bot, mine: !!g.you, rem: g.turnRemaining } : null;
    }
    const st = g.st, p = st && !st.over && st.turn >= 0 ? st.players[st.turn] : null;
    if (st && st.over) return null;
    if (!p) return g.you ? { mine: true, rem: g.turnRemaining } : null;
    return { id: p.id, name: p.name, bot: p.kind === 'cpu', mine: !!g.you, rem: g.turnRemaining };
  }
  function turnStripHTML(g) {
    const t = turnInfo(g);
    if (!t) { delete deadlines.strip; return ''; }
    const d = deadline('strip', g.timerSeq + ':' + g.turnKey + (t.key || ''), t.rem ?? null, g.timerTotal);
    return UI.turnStrip({ ...t, timer: d });
  }
  const WATCH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
  function watchNote(g) {
    let txt = '';
    if (g.kind === 'poker') { const s = g.seats.find(x => x.id === myId), m = member(myId); if (g.phase === 'play' && s && !s.inHand && m && m.chips > 0) txt = 'You’ll be dealt in next hand.'; }
    else if (g.kind === 'blackjack') { const p = g.players.find(x => x.id === myId); if (p && !p.inRound && ['play', 'dealer'].includes(g.phase)) txt = 'You’ll be dealt in next round.'; }
    else if (g.me < 0) txt = 'You’re watching — you’ll join in the next game.';
    return txt ? `<div class="watch-banner" role="note"><span class="eye">${WATCH_ICON}</span>${txt}</div>` : '';
  }
  let goHidden = 0, goSeen = 0;
  function scoreCard(extra) { return UI.scoreMini(view.wins?.table, myName(), {}, extra || ''); }
  function renderOver() {
    const o = view.over;
    if (!o) { goHidden = 0; goSeen = 0; return patch('#g-over', ''); }
    const isHost = view.hostId === myId;
    const names = o.winners.map(w => w.name.replace(/🤖/g, '').trim());
    const mine = o.winners.some(w => w.id === myId), team = o.winners.length > 1;
    const title = o.draw ? 'It’s a draw' : mine ? (team ? 'Your team wins!' : 'You win!') : o.title || `${names.join(' & ')} ${names.length > 1 ? 'win' : 'wins'}!`;
    if (goSeen !== o.seq) { goSeen = o.seq; UI.announce(`Game over. ${title}`); }
    const N = view.night, night = N && N.started && o.night ? N : null;
    if (goHidden === o.seq) return patch('#g-over', o.final ? '' : '<button class="go-pill b b-raise" data-c="goopen">🏆 Results</button>');
    if (o.final) return patch('#g-over', `<div class="go-ov night-final" data-seq="${o.seq}"><button class="go-back" data-c="goclose" tabindex="-1" aria-hidden="true"></button>${UI.gameOver({
      title: mine && !team ? 'You win the night!' : o.title, sub: `Game night · ${o.detail}`, icon: '👑', standings: o.ranking.map(r => ({ ...r, me: r.id === myId })),
      score: N?.last ? `<div class="sb-mini night-t"><h4>The games</h4><ol>${N.last.played.map(p => `<li><span class="sb-r" aria-hidden="true">${GAME_UI[p.game]?.[0] || ''}</span><span class="sb-n">${GAME_UI[p.game]?.[1] || ''}</span><small>${p.skipped ? 'Skipped' : p.draw ? 'Draw' : esc(p.names.join(' & '))}</small></li>`).join('')}</ol></div>` : '',
      actions: '<button class="b b-raise big" data-c="goclose">Back to the lobby</button>' })}</div>`);
    const guests = view.members.filter(m => !m.bot && !m.host);
    const rd = guests.filter(m => o.ready.includes(m.id)).map(m => m.name);
    const status = guests.length ? (rd.length ? `${rd.map(esc).join(', ')} ready - ${rd.length} of ${guests.length}` : `Nobody is ready yet - 0 of ${guests.length}`) : '';
    const iReady = o.ready.includes(myId);
    const nextG = night && night.games[night.i];
    const actions = (night && isHost
      ? `<button class="b b-raise big" data-c="night" data-op="next">${nextG ? `Next game: ${GAME_UI[nextG][1]}` : 'Crown the winner'}</button>${nextG ? '<button class="b b-ghost" data-c="lobby2">Game night lobby</button>' : ''}`
      : night ? (iReady ? '<button class="b b-ghost big" disabled>Ready ✓ — waiting for the host</button>' : `<button class="b b-raise big" data-c="ready">${nextG ? `Ready for ${GAME_UI[nextG][1]}` : 'Ready for the final result'}</button>`)
      : isHost
      ? '<button class="b b-raise big" data-c="rematch">Play again</button><button class="b b-ghost" data-c="lobby2">Pick another game</button>'
      : iReady ? '<button class="b b-ghost big" disabled>Ready ✓ — waiting for the host</button>' : '<button class="b b-raise big" data-c="ready">Ready for another round</button>')
      + '<button class="b b-ghost small-b2" data-c="goclose">View the board</button>';
    patch('#g-over', `<div class="go-ov" data-seq="${o.seq}"><button class="go-back" data-c="goclose" tabindex="-1" aria-hidden="true"></button>${UI.gameOver({
      title, sub: `${night ? `Game ${night.i} of ${night.games.length} · ` : ''}${o.game}${o.detail && !o.draw ? ' · ' + o.detail : ''}`, draw: o.draw,
      standings: o.ranking.map(r => ({ ...r, me: r.id === myId, gain: night ? o.night.gain[r.id] : o.deltas[r.name] })),
      score: night ? nightTableHTML(night.table, o.night.gain, 'Game night so far') : scoreCard(), status, actions })}</div>`);
  }

  /* ---------- Ludo & Business ---------- */
  // The countdown now lives in the shared turn strip (visible to everyone), so the games' own lines no longer repeat it.
  function boardTimer() { return ''; }
  function renderLudo(g) {
    const main = el.querySelector('#g-main');
    if (!main.querySelector('.ludo-board')) { LudoView.mount(main); main._html = null; }
    LudoView.update(main, g.st, { me: g.me, face: rollFace[0], timer: boardTimer(g), results: LudoView.resultsHTML(g.st) });
    patch('#g-actions', '');
  }
  function renderMegaLudo(g) {
    const main = el.querySelector('#g-main');
    if (MegaView.ensure(main, g.st)) main._html = null;
    MegaView.update(main, g.st, { me: g.me, face: rollFace[0], timer: boardTimer(g), results: MegaView.resultsHTML(g.st) });
    patch('#g-actions', '');
  }
  function renderBusiness(g) {
    if (g.me < 0) { bizManage = false; bizTrade.t = null; }
    patch('#g-main', BizView.html(g.st, { me: g.me, info: bizInfo, manage: bizManage, profile: bizProfile, trade: bizTrade, rollingFace: rollFace, timer: boardTimer(g), footer: '' }));
    patch('#g-actions', '');
  }
  let catUi = {};
  function renderCatan(g) {
    if (!g.prompt || (g.prompt.phase !== 'main' && g.prompt.phase !== 'special')) catUi.mode = catUi.trade = catUi.pickRes = null;
    if (!g.prompt || g.prompt.phase !== 'discard') catUi.discard = null; else catUi.discard = catUi.discard || {};
    patch('#g-main', CatanView.html(g.st, { me: g.me, prompt: g.prompt, ...catUi, rollingFace: rollFace, timer: boardTimer(g), footer: '' }));
    patch('#g-actions', '');
  }
  /* ---------- Tambola, Rummy, Carrom ---------- */
  let tamVoice = false, tamPrev = 0, rumUi = { sel: new Set() }, carView = null;
  const backBtn = () => '';   // the shared game-over sheet (renderOver) carries rematch / ready / pick-another-game
  function renderTambola(g) {
    TamView.announce(g.st, tamVoice);
    const fresh = g.st.last !== tamPrev; tamPrev = g.st.last;
    patch('#g-main', TamView.html(g.st, { me: g.me, voice: tamVoice, fresh, footer: backBtn(g) }));
    patch('#g-actions', '');
  }
  function renderRummy(g) {
    const me = g.st.players[g.me];
    if (me) { const ids = new Set([...me.groups.flat(), ...me.loose].map(c => c.i)); [...rumUi.sel].forEach(i => { if (!ids.has(i)) rumUi.sel.delete(i); }); }
    patch('#g-main', RumView.html(g.st, { me: g.me, prompt: g.prompt, sel: rumUi.sel, timer: boardTimer(g), footer: backBtn(g) }));
    patch('#g-actions', '');
  }
  function renderCarrom(g) {
    const main = el.querySelector('#g-main');
    if (!carView || !main.querySelector('.car-root')) {
      carView?.destroy(); main.innerHTML = '<div class="car-root"></div>'; main._html = null;
      carView = CarromView.mount(main.firstChild, { canShoot: () => !!view?.game?.you, onShoot: shot => send({ t: 'act', a: { type: 'shoot', x: shot.x, a: shot.a, p: shot.p } }) });
    }
    carView.set(g.st, g.me);
    patch('#g-actions', `${g.you ? boardTimer(g) : ''}${backBtn(g)}`);
  }
  // Air Hockey: the host's phone draws the running game itself; a guest's phone predicts it (AirHockeyNet).
  let ahView = null, ahNet = null;
  function dropAirHockey() { ahView?.destroy(); ahView = null; ahNet = null; }
  function renderAirHockey(g) {
    const main = el.querySelector('#g-main'), game = role === 'host' && host?.engine?.kind === 'airhockey' ? host.engine.game : null;
    if (!ahView || !main.querySelector('.ah-root')) {
      dropAirHockey(); main.innerHTML = '<div class="ah-root"></div>'; main._html = null;
      ahView = AirHockeyView.mount(main.firstChild, { people: () => (view?.game?.me >= 0 ? [view.game.me] : []) });
    }
    if (game) { if (ahView.src?.game !== game) ahView.use(new AirHockeyLocal(game, g.me)); }
    else { if (!ahNet) ahNet = new AirHockeyNet(a => send({ t: 'act', a })); ahNet.set(g.st, g.me); ahView.use(ahNet); }
    patch('#g-actions', '');
    ahView.render();
  }
  // Foosball: the host draws the match it is running; a guest draws its own predicted copy, fed by the host's snapshots.
  let fbView = null, fbNet = null, fbGame = null, fbFrame = null;
  function renderFoosball(g) {
    const main = el.querySelector('#g-main'), match = role === 'host' && host?.engine?.kind === 'foosball' ? host.engine.game : null;
    if (match) { fbNet = null; if (fbGame !== match) { fbGame = match; fbFrame = FoosballView.local(match); } }
    else if (!fbNet || fbNet.gid !== g.st.gid || fbNet.me !== g.me) { fbGame = null; fbNet = new FoosNet(g.st, g.me, a => send({ t: 'act', a })); }
    if (!fbView || !main.querySelector('.fb-root')) {
      fbView?.destroy(); main.innerHTML = '<div class="fb-root"></div>'; main._html = null;
      fbView = FoosballView.mount(main.firstChild, {
        frame: now => { if (!fbNet) return fbFrame(now); const events = fbNet.ev; fbNet.ev = []; return { sim: fbNet.frame(now), phase: fbNet.ph, left: fbNet.left, paused: fbNet.paused, events }; },
        locals: () => (view?.game?.me >= 0 ? [view.game.me] : []),
        onInput: (pi, u, k) => fbNet ? fbNet.input(u, k, performance.now()) : fbGame?.input(pi, { u, k }),
      });
    }
    fbView.set(g.st, g.me);
    patch('#g-actions', '');
  }
  let lcView = null;
  function renderLastCard(g) {
    const main = el.querySelector('#g-main');
    if (!lcView || !main.querySelector('.lcg')) { lcView?.destroy(); main.innerHTML = '<div class="lc-root"></div>'; main._html = null; lcView = LastCardView.mount(main.firstChild, { act: a => send({ t: 'act', a }) }); }
    lcView.set(g.st, g.me, g.prompt);
    patch('#g-actions', '');
  }
  let poolView = null;
  function renderPool(g) {
    const main = el.querySelector('#g-main');
    if (!poolView || !main.querySelector('.pool-root')) {
      poolView?.destroy(); main.innerHTML = '<div class="pool-root"></div>'; main._html = null;
      poolView = PoolView.mount(main.firstChild, { canShoot: () => !!view?.game?.you, onShoot: s => send({ t: 'act', a: { type: 'shoot', ...s } }), onAim: s => send({ t: 'act', a: { type: 'aim', ...s } }) });
    }
    poolView.set(g.st, g.me);
    patch('#g-actions', '');
  }
  // Mafia: g.st is already filtered by the host for this player.
  let mfUi = { peek: false, sel: null };
  function renderMafia(g) {
    if (mfUi.seq !== g.st.seq) { mfUi.seq = g.st.seq; mfUi.sel = null; }
    const d = deadline('mafia', g.st.seq, g.paused || g.st.over || view.recovering ? null : g.st.left);
    Object.assign(mfUi, { host: view.hostId === myId, until: d ? d.until : null });
    MafiaView.paint(el.querySelector('#g-main'), g.st, mfUi);
    patch('#g-actions', '');
  }
  // Mafia is silent at night, and the dead don't talk: the microphone goes off by itself and comes back when it was us who turned it off.
  let mfMuted = false;
  const mfQuiet = () => { const g = view?.game, st = g && g.kind === 'mafia' ? g.st : null; return !!st && !st.over && (st.phase === 'night' || g.me < 0 || !st.mine.alive); };
  function mafiaVoice() {
    const s = voice?.status(); if (!s || s.phase !== 'on' || s.listen) { mfMuted = false; return; }
    if (mfQuiet()) { if (!s.muted) { voice.toggleMute(); mfMuted = true; } }
    else if (mfMuted) { mfMuted = false; if (s.muted) voice.toggleMute(); }
  }
  let seqUi = { sel: null };
  function renderSequence(g) {
    const me = g.st.players[g.me];
    if (seqUi.sel != null && !(me && me.hand.some(c => c.i === seqUi.sel))) seqUi.sel = null;
    patch('#g-main', SeqView.html(g.st, { me: g.me, prompt: g.prompt, sel: seqUi.sel, timer: boardTimer(g), footer: backBtn(g) }));
    patch('#g-actions', '');
  }
  function boardClick(b) {   // taps inside the Ludo / Business / Settlers / Tambola / Rummy board
    const g = view?.game; if (!g || !g.st) return false;
    if (g.kind === 'tambola') {
      if (b.dataset.tn) { send({ t: 'act', a: { type: 'mark', n: +b.dataset.tn } }); return true; }
      if (b.dataset.claim) { send({ t: 'act', a: { type: 'claim', prize: b.dataset.claim } }); return true; }
      const k = b.dataset.k;
      if (k === 'auto') { send({ t: 'act', a: { type: 'auto', on: !g.st.players[g.me]?.auto } }); return true; }
      if (k === 'voice') { tamVoice = !tamVoice; if (tamVoice && !TamView.enable(g.st)) { tamVoice = false; toast('Your browser can’t read numbers aloud. Watch the board for each new number.'); } render(); return true; }
      if (k === 'pause') { send({ t: 'pause', on: !g.paused }); return true; }
      return false;
    }
    if (g.kind === 'rummy') {
      const handled = rummyClick(b, g.st, g.me, g.prompt, rumUi, a => { send({ t: 'act', a }); return true; });
      if (handled) render();
      return handled;
    }
    if (g.kind === 'carrom' || g.kind === 'airhockey' || g.kind === 'foosball' || g.kind === 'lastcard' || g.kind === 'pool') return false;
    if (g.kind === 'mafia') { const ours = MafiaView.click(b, g.st, mfUi, a => send({ t: 'act', a }), a => send({ t: 'act', a })); if (ours) render(); return ours; }
    if (g.kind === 'sequence') {
      const handled = sequenceClick(b, g.st, g.me, g.prompt, seqUi, a => { send({ t: 'act', a }); return true; });
      if (handled) render();
      return handled;
    }
    if (g.kind === 'catan') {
      const handled = catanClick(b, g.st, g.me, g.prompt, catUi, a => { send({ t: 'act', a }); return true; });
      if (handled) render();
      return handled;
    }
    if (g.kind === 'ludo' || g.kind === 'megaludo') {
      if (b.classList.contains('ludo-die')) { send({ t: 'act', a: { type: 'roll' } }); return true; }
      if (g.kind === 'ludo' && b.classList.contains('token') && LUDO.sameSide(g.st, g.me, +b.dataset.p)) { send({ t: 'act', a: { type: 'pick', ti: +b.dataset.t, p: +b.dataset.p } }); return true; }
      if (g.kind === 'megaludo' && b.classList.contains('token') && g.you && +b.dataset.p === MEGA.mover(g.st, g.st.turn)) { send({ t: 'act', a: { type: 'pick', ti: +b.dataset.t, p: +b.dataset.p } }); return true; }
      if (b.classList.contains('token') && +b.dataset.p === g.me) { send({ t: 'act', a: { type: 'pick', ti: +b.dataset.t } }); return true; }
      return b.classList.contains('token');
    }
    if (b.dataset.pl !== undefined) { bizProfile = bizProfile === +b.dataset.pl ? null : +b.dataset.pl; bizInfo = null; bizManage = false; bizTrade.t = null; render(); return true; }
    const tr = BizView.tradeClick(bizTrade, b, g.st, g.me);
    if (tr.handled) {
      if (bizTrade.t) { bizInfo = null; bizManage = false; bizProfile = null; }
      if (tr.act) send({ t: 'act', a: tr.act });
      render(); return true;
    }
    if (b.dataset.m) { const [action, i] = b.dataset.m.split(':'); send({ t: 'act', a: { type: 'manage', action, i: +i } }); return true; }
    if (b.dataset.sq !== undefined) { bizInfo = +b.dataset.sq; bizManage = false; bizProfile = null; bizTrade.t = null; render(); return true; }
    const a = b.dataset.b;
    if (a === 'close') { bizInfo = null; bizManage = false; bizProfile = null; bizTrade.t = null; render(); return true; }
    if (a === 'manage') { bizManage = true; bizInfo = null; bizProfile = null; bizTrade.t = null; render(); return true; }
    if (['roll', 'buy', 'skip', 'end'].includes(a)) { bizInfo = null; bizManage = false; send({ t: 'act', a: { type: a } }); return true; }
    return false;
  }

  /* ---------- poker table ---------- */
  const emoteOf = id => { const e = emotes[id]; return e && e.until > Date.now() ? e.e : ''; };
  function renderPoker(g) {
    const turnD = deadline('turn', g.timerSeq + ':' + g.turnKey, g.turnRemaining, g.timerTotal);
    const nextD = deadline('next', 'n' + g.handNo, g.nextIn);
    const model = {
      hand: view.code + ':' + g.handNo, board: g.board, pot: g.pot, msg: g.msg,
      sub: nextD ? `<small>Next hand in ${secsLeft(nextD)}</small>` : '',
      seats: g.seats.map(s => {
        const m = member(s.id);
        const status = !m.online && !m.bot ? 'Offline'
          : s.handName && !s.folded ? s.handName
            : s.folded ? (s.note || 'Fold') : s.allIn ? 'All-in'
              : s.note || (!s.inHand && g.phase === 'play' ? (m.chips > 0 ? 'Next hand' : 'Broke') : '');
        return {
          id: s.id, name: m.name, chips: m.chips, bot: m.bot, me: s.id === myId, offline: !m.online && !m.bot,
          inHand: s.inHand, cards: s.cards, bet: s.bet, folded: s.folded, allIn: s.allIn, dealer: s.dealer, turn: s.turn,
          won: s.won, status, statusCls: s.handName && !s.folded ? 'hand' : '', emote: emoteOf(s.id),
          timer: s.turn ? turnD : null,
        };
      }),
    };
    patch('#g-main', UI.pokerTable(model));

    const y = g.you;
    let act;
    if (y) {
      raiseTo = Math.max(y.minTo, Math.min(y.maxTo, raiseTo || y.minTo));
      act = UI.pokerDock(y, raiseTo, `<div class="your-turn">Your move ${secsLeft(turnD)}</div>`);
    } else {
      const s = g.seats.find(x => x.id === myId), me = member(myId);
      const turnSeat = g.seats.find(x => x.turn);
      const txt = g.phase === 'play' && s?.inHand && !s.folded ? (turnSeat ? `Waiting for ${esc(member(turnSeat.id)?.name)} to act.` : 'Waiting for the next player to act.')
        : me && me.chips <= 0 ? 'You’re out of chips — ask the host for a top-up.'
          : g.phase === 'play' ? 'You’ll be dealt in next hand.' : g.phase === 'over' ? 'Next hand coming up…' : esc(g.msg);
      act = `<div class="dock quiet"><span>${txt}</span></div>`;
    }
    // keep the slider alive while the player is dragging it
    const rs = el.querySelector('#rs');
    if (!(rs && document.activeElement === rs && y)) patch('#g-actions', act);
  }

  /* ---------- blackjack table ---------- */
  function renderBlackjack(g) {
    const turnD = deadline('turn', g.timerSeq + ':' + g.turnKey, g.turnRemaining, g.timerTotal);
    const betD = deadline('bet', 'b' + g.round, g.betRemaining);
    const nextD = deadline('next', 'n' + g.round, g.nextIn);
    const me = member(myId);
    const model = {
      round: view.code + ':' + g.round, msg: g.msg,
      sub: betD ? `<small>Betting closes in ${secsLeft(betD)}</small>` : nextD ? `<small>Next round in ${secsLeft(nextD)}</small>` : '',
      dealer: g.dealer,
      spots: g.players.map(p => {
        const m = member(p.id);
        const isTurn = g.turn && g.turn.id === p.id && g.phase === 'play';
        const status = !m.online ? 'Offline' : g.phase === 'betting' ? (p.ready ? 'Ready ✓' : p.sitout ? 'Sitting out' : 'Betting…')
          : !p.hands.length ? 'Next round' : '';
        const pendingBet = p.id === myId && g.canBet ? bjBet : p.bet;
        return {
          id: p.id, name: m.name, chips: m.chips, me: p.id === myId, offline: !m.online, turn: isTurn,
          bet: pendingBet, status, emote: emoteOf(p.id), timer: isTurn ? turnD : null,
          hands: p.hands.map((h, i) => ({ ...h, active: isTurn && g.turn.hand === i && p.hands.length > 1 })),
        };
      }),
    };
    patch('#g-main', UI.bjTable(model));

    let act;
    if (g.you) act = UI.bjPlayDock(g.you, `<div class="your-turn">Your move ${secsLeft(turnD)}</div>`);
    else if (g.canBet) {
      bjBet = Math.min(bjBet, me.chips);
      act = UI.betTray(bjBet, me.chips, `
        <button class="b b-ghost" data-c="bjclear" ${bjBet ? '' : 'disabled'}>Clear</button>
        <button class="b b-ghost" data-c="bjsit">Sit out</button>
        <button class="b b-raise" data-c="bjbet" ${bjBet >= g.minBet ? '' : 'disabled'}>Bet ${fmt(bjBet)}</button>`,
        `<div class="your-turn">Place your bet ${secsLeft(betD)}</div>`);
    } else {
      const txt = g.phase === 'betting' && me.chips < g.minBet ? 'You’re out of chips — ask the host for a top-up.'
        : g.phase === 'betting' ? 'Waiting for everyone to bet…'
          : g.turn && g.phase === 'play' ? `${esc(member(g.turn.id)?.name)} is playing…`
            : g.phase === 'dealer' ? 'Dealer’s turn…' : g.phase === 'over' ? 'Next round coming up…' : esc(g.msg);
      act = `<div class="dock quiet"><span>${txt}</span></div>`;
    }
    patch('#g-actions', act);
  }

  /* ---------- voice chat (see voice.js) ---------- */
  // Opt-in: nothing touches the microphone until the player taps "Join voice" in the voice panel.
  let voice = null, vcSheet = null, vcTimer = null, vcQueued = false, vcLive = null;
  const MIC = muted => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 14.5a3 3 0 0 0 3-3V5.5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z"/><path d="M18.5 11.5a6.5 6.5 0 0 1-13 0M12 18v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>${muted ? '<path d="M4.5 4.5l15 15" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' : ''}</svg>`;
  const SPEAKER = off => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9z"/>${off ? '<path d="M16.5 9.5l5 5m0-5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' : '<path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'}</svg>`;
  const HANGUP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.96.96 0 0 1 0-1.36C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.72c.18.18.29.44.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28a11.3 11.3 0 0 0-2.67-1.85 1 1 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/></svg>';
  const HEADSET = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3" fill="none" stroke="currentColor" stroke-width="2"/><rect x="3" y="13" width="5" height="7.5" rx="2" fill="currentColor"/><rect x="16" y="13" width="5" height="7.5" rx="2" fill="currentColor"/></svg>';
  function vc() {
    if (!voice) voice = Voice.createClient({
      myId, send: m => send(m), onChange: vcChanged, announce: vcAnnounce,
      // The same STUN/TURN list as the room's data connections. Test mode stays on this device.
      adapter: Voice.browserAdapter({ iceServers: Net.local ? [] : Ice.config.iceServers }),
    });
    return voice;
  }
  if (Net.local) window.__voice = () => voice;   // test mode only: lets browser tests read the voice client
  function vcReset() { if (voice) { voice.leave(); voice = null; } vcSheet?.close(); vcLoop(); }
  function vcChanged() {
    if (vcQueued) return;
    vcQueued = true;
    queueMicrotask(() => { vcQueued = false; render(); renderVoice(); vcLoop(); });
  }
  function vcSay(text) {
    if (!vcLive || !vcLive.isConnected) {
      vcLive = document.createElement('div');
      vcLive.className = 'sr-only'; vcLive.setAttribute('role', 'status'); vcLive.setAttribute('aria-live', 'polite');
      document.body.appendChild(vcLive);
    }
    vcLive.textContent = '';
    setTimeout(() => { if (vcLive) vcLive.textContent = text; }, 60);
  }
  function vcAnnounce(kind, id) {
    const n = member(id)?.name || 'Someone';
    vcSay(`${n} ${kind === 'join' ? 'joined' : 'left'} voice chat`);
    if (voice?.phase === 'on') toast(`🎙 ${n} ${kind === 'join' ? 'joined' : 'left'} voice`);
  }
  const vcRoster = () => view?.voice || [];
  const vcEntry = id => vcRoster().find(e => e.id === id);
  function vcTag(id) {   // small "in voice" marker next to a name
    const e = vcEntry(id); if (!e) return '';
    const [ic, txt] = e.listen ? ['🎧', 'listening in voice chat'] : e.deaf ? ['🔕', 'in voice chat, sound off'] : e.muted ? ['🔇', 'in voice chat, muted'] : ['🎙', 'in voice chat'];
    return ` <span class="vc-tag${e.muted || e.listen ? ' quiet' : ''}" role="img" aria-label="${txt}" title="${txt}">${ic}</span>`;
  }
  function vcMicButton(st, big) {
    if (st.phase !== 'on' || st.listen) return '';
    return `<button class="vc-mic${big ? ' big' : ''}${st.muted ? ' muted' : ''}" data-c="vcmute" aria-pressed="${st.muted}" aria-label="Mute my microphone" title="${st.muted ? 'Unmute' : 'Mute'}">${MIC(st.muted)}${big ? `<span>${st.muted ? 'Muted' : 'Mic on'}</span>` : ''}</button>`;
  }
  function vcTopButtons() {
    const st = vc().status(), n = vcRoster().length;
    return `${vcMicButton(st)}<button class="btn small vc-open${st.phase === 'on' ? ' on' : ''}" data-c="voice" aria-haspopup="dialog" title="Voice chat" aria-label="Voice chat${n ? `, ${n} in voice` : ''}">${HEADSET}${n ? `<span>${n}</span>` : ''}</button>`;
  }
  function vcCard() {
    const st = vc().status(), n = vcRoster().length;
    const sub = st.phase === 'on' ? (st.listen ? 'You’re listening' : st.muted ? 'You’re muted' : 'You’re live') + ` · ${n} in voice`
      : n ? `${n} ${n === 1 ? 'person' : 'people'} in voice` : 'Talk while you play — optional';
    return `<div class="vc-card${st.phase === 'on' ? ' on' : ''}">
      <span class="vc-card-ic">${HEADSET}</span><div class="vc-card-t"><b>Voice chat</b><small>${sub}</small></div>
      ${st.phase === 'on' ? `${vcMicButton(st)}<button class="btn small" data-c="voice" aria-haspopup="dialog">People</button>`
        : `<button class="btn small primary" data-c="voice" aria-haspopup="dialog">Join voice</button>`}</div>`;
  }
  function openVoice() {
    if (!vcSheet) {
      vcSheet = document.createElement('dialog');
      vcSheet.className = 'mp-sheet vc-sheet';
      vcSheet.setAttribute('closedby', 'any');
      vcSheet.setAttribute('aria-labelledby', 'vc-h');
      document.body.appendChild(vcSheet);
      lightDismiss(vcSheet);
      vcSheet.addEventListener('click', e => { if (e.target !== vcSheet) onClick(e); });
      vcSheet.addEventListener('input', onInput);
    }
    vcSheet._html = null;
    vcSheet.showModal();
    renderVoice();
  }
  function renderVoice() {
    if (!vcSheet?.open || !view) return;
    const a = document.activeElement;
    if (a && a.type === 'range' && vcSheet.contains(a)) return;    // don't yank the slider from under a finger
    const st = vc().status(), roster = vcRoster(), on = st.phase === 'on';
    const err = st.error ? `<p class="vc-err" role="alert">${esc(Voice.MESSAGES[st.error] || Voice.MESSAGES.failed)}</p>` : '';
    const top = on ? `<div class="vc-ctl">
        ${st.listen ? '<p class="vc-note">🎧 You’re listening only — no microphone.</p>' : vcMicButton(st, true)}
        <button class="vc-tgl${st.deaf ? ' off' : ''}" data-c="vcdeaf" aria-pressed="${st.deaf}" aria-label="Turn off all voice sound">${SPEAKER(st.deaf)}<span>${st.deaf ? 'Sound off' : 'Sound on'}</span></button>
        <button class="vc-tgl leave" data-c="vcleave">${HANGUP}<span>Leave voice</span></button>
      </div>${err}${st.needsTap ? '<button class="btn primary vc-tap" data-c="vctap">🔊 Tap to turn on sound</button>' : ''}`
      : `<p class="vc-intro">Talk with everyone in this room while you play. Your microphone stays <b>off</b> until you tap <b>Join voice</b> — your browser will then ask for permission. Sound goes straight between the phones in this room and is never recorded.</p>
        ${err}
        ${st.phase === 'starting' ? '<p class="vc-note" role="status">Waiting for microphone permission…</p>' : st.error === 'unsupported' ? '' : roster.length >= Voice.MAX ? `<p class="vc-note">${esc(Voice.MESSAGES.full)}</p>` : `<div class="row wrap vc-join">
          ${st.error && Voice.canListenAfter(st.error) && st.error !== 'failed' ? '' : '<button class="btn primary" data-c="vcjoin">🎙 Join voice</button>'}
          <button class="btn${st.error && Voice.canListenAfter(st.error) ? ' primary' : ''}" data-c="vclisten">🎧 Listen only</button>
          ${st.error && Voice.canListenAfter(st.error) && st.error !== 'failed' ? '<button class="btn" data-c="vcjoin">Try mic again</button>' : ''}</div>`}`;
    const rows = roster.map(e => {
      const m = member(e.id), me = e.id === myId, p = st.peers[e.id];
      const state = e.listen ? 'Listening' : e.deaf ? 'Sound off' : e.muted ? 'Muted' : '';
      const link = !on || me || !p ? '' : p.state === 'failed' ? 'Can’t connect' : p.state !== 'connected' ? 'Connecting…' : p.diag === 'nonet' ? 'Connected, but no sound is arriving' : p.diag === 'blocked' ? 'Sound is blocked — tap “Tap to turn on sound”' : p.relay ? 'via relay' : '';
      const nm = esc(m?.name || 'Player');
      return `<li data-vid="${esc(e.id)}">${UI.avatar(m?.name || '?', e.id, false)}
        <span class="nm">${nm}${me ? ' <em>(you)</em>' : ''}<small>${[state, link].filter(Boolean).join(' · ')}</small></span>
        ${on && !me ? `<input type="range" min="0" max="100" step="5" value="${Math.round((p?.volume ?? 1) * 100)}" data-vcvol="${esc(e.id)}" aria-label="${nm} volume" ${p?.muted ? 'disabled' : ''}>
          <button class="vc-pm${p?.muted ? ' muted' : ''}" data-c="vcpeer" data-id="${esc(e.id)}" aria-pressed="${!!p?.muted}" aria-label="Mute ${nm} for me" title="${p?.muted ? 'Unmute' : 'Mute'} ${nm}">${p?.muted ? '🔇' : '🔈'}</button>` : ''}
      </li>`;
    }).join('');
    const html = `<div class="set vc-panel">
      <h2 id="vc-h">${HEADSET} Voice chat</h2>
      ${top}
      <h3>In voice <small>${roster.length}/${Voice.MAX}</small></h3>
      ${roster.length ? `<ul class="vc-list">${rows}</ul>` : '<p class="hint small">Nobody is in voice yet.</p>'}
      <p class="hint small">🎧 Two phones in the same room? Use headphones to avoid echo.</p>
      <div class="row end"><button class="btn primary" data-c="vcclose">Done</button></div></div>`;
    if (vcSheet._html === html) return;
    const key = a && vcSheet.contains(a) && a.dataset ? [a.dataset.c, a.dataset.id].join('|') : null;
    vcSheet.innerHTML = html; vcSheet._html = html;
    if (key) [...vcSheet.querySelectorAll('button')].find(b => [b.dataset.c, b.dataset.id].join('|') === key)?.focus();
  }
  // Speaking rings: sample the level meters ~10×/s and paint them straight onto [data-vid] elements (no re-render).
  function vcLoop() {
    const live = voice && voice.phase === 'on' && el;
    if (live && !vcTimer) vcTimer = setInterval(vcPaint, 50);
    if (!live && vcTimer) { clearInterval(vcTimer); vcTimer = null; document.querySelectorAll('.vc-speaking').forEach(n => n.classList.remove('vc-speaking')); }
  }
  function vcPaint() {
    if (!voice || voice.phase !== 'on') return vcLoop();
    const t = performance.now(), dt = Math.min(1000, t - (vcPaint.t || t - 50)); vcPaint.t = t;   // real elapsed time (timers are throttled in the background)
    const lv = voice.tick(dt);
    let any = false;
    document.querySelectorAll('[data-vid]').forEach(n => {
      const l = lv[n.dataset.vid], on = !!(l && l.speaking);
      n.classList.toggle('vc-speaking', on);
      if (on) { n.style.setProperty('--vl', Math.min(1, l.level * 12).toFixed(2)); if (n.dataset.vid !== myId) any = true; }
    });
    document.querySelector('#room-tools .vc-open, #g-top .vc-open')?.classList.toggle('vc-any', any);
  }

  /* ---------- room menu sheet ---------- */
  let sheet = null;
  const sheetOpen = () => sheet && sheet.open;
  // What the header's menu button offers during a game (app.js draws it): [action, label, small text, style]
  function menu() {
    const g = view?.game; if (!g || !el) return null;
    const isHost = view.hostId === myId, night = view.night?.started ? view.night : null;
    return [
      isHost && PAUSE_LABEL[g.kind] && !g.st?.over && ['pause', g.paused ? 'Resume the game' : PAUSE_LABEL[g.kind], g.paused ? '' : 'For everyone'],
      ['sheet', 'Room and players', 'Invite, voice chat, scoreboard' + (updAvail() ? ' · app update ready' : '')],
      isHost && night && !view.over && night.count > 0 && ['nightfinish', 'Finish this game now', 'Counts the points as they stand'],
      isHost && ['lobby', 'Back to lobby', night ? 'Game night carries on from there' : 'Ends this game, pick another'],
      ['leave', isHost ? 'Close room' : 'Leave room', '', 'danger'],
    ].filter(Boolean);
  }
  function openSheet() {
    if (!sheet) {
      sheet = document.createElement('dialog');
      sheet.className = 'mp-sheet';
      sheet.setAttribute('closedby', 'any');
      sheet.setAttribute('aria-label', 'Room menu');
      document.body.appendChild(sheet);
      lightDismiss(sheet);
      sheet.addEventListener('click', e => { if (e.target !== sheet) onClick(e); });
    }
    sheet._html = null;
    renderSheet();
    sheet.showModal();
  }
  function closeSheet() { if (sheet?.open) sheet.close(); }
  const GAME_ICON = { Poker: '♠', Blackjack: '♥', Ludo: '🎲', 'Mega Ludo': '🪐', Business: '🏙️', Settlers: '🏝️', Tambola: '🎱', Rummy: '🃏', Carrom: '🎯', Sequence: '🔵', 'Air Hockey': '🏒', Foosball: '⚽', 'Last Card': '🎴', '8-Ball Pool': '🎱', Mafia: '🕵️' };
  function ago(t) { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : Math.floor(s / 3600) + ' h ago'; }
  function winsHTML() {
    const w = view?.wins; if (!w || !w.log.length) return '<h3>Wins</h3><p class="hint small">No wins yet — the winner of each hand or game shows up here.</p>';
    return `<h3>Wins</h3>
      <div class="wins-board">${w.board.map((b, i) => `<span class="wins-chip${b.id === myId ? ' me' : ''}">${['🥇', '🥈', '🥉'][i] || ''} ${esc(b.name)} <b>${b.n}</b></span>`).join('')}</div>
      <ul class="wins-log">${w.log.map(l => `<li><span class="wl-g" aria-hidden="true">${GAME_ICON[l.game] || '🏆'}</span>
        <span class="wl-t"><b>${l.names.map(esc).join(' &amp; ')}</b> ${esc(l.detail || 'won')}<small>${esc(l.game)} · ${ago(l.at)}</small></span></li>`).join('')}</ul>`;
  }
  function renderSheet() {
    if (!sheet || !view) return;
    const isHost = view.hostId === myId, g = view.game;
    const chipGame = ['poker', 'blackjack'].includes(view.settings.game);
    const ranked = chipGame ? [...view.members].sort((a, b) => b.chips - a.chips) : view.members;
    const html = `<div class="set">
      <h2>Room ${esc(code)}</h2>
      ${updAvail() ? '<div class="row"><button class="btn primary" data-c="update">⬆ Update app to the new version</button></div><p class="hint small">' + (isHost ? 'As host, updating pauses the game for a moment — chips, wins and the game itself are kept and friends rejoin automatically.' : 'You’ll rejoin this room automatically in a few seconds.') + '</p>' : ''}
      <div class="row wrap"><button class="btn small" data-c="share">Share invite link</button>
        <button class="btn small" data-c="voice" aria-haspopup="dialog">🎙 Voice chat${view.voice?.length ? ` · ${view.voice.length}` : ''}</button></div>
      <h3>${chipGame ? 'Leaderboard' : 'Players'}</h3>
      <ol class="board-list">${ranked.map((m, i) => `<li class="${m.online ? '' : 'off'}">
        ${chipGame ? `<span class="rank">${['🥇', '🥈', '🥉'][i] || i + 1}</span>` : ''}
        <span class="nm">${esc(m.name)}${m.id === myId ? ' <em>(you)</em>' : ''}${vcTag(m.id)}${view.watching?.includes(m.id) ? ` <span class="eye" role="img" aria-label="watching this game" title="Watching — joins the next game">${WATCH_ICON}</span>` : ''}</span>
        ${chipGame ? `<b>${fmt(m.chips)}</b>` : ''}
        ${isHost ? `<div class="give">${(chipGame ? [-100, 100, 500, 1000] : []).map(n => `<button data-c="give" data-id="${esc(m.id)}" data-n="${n}">${n > 0 ? '+' : '−'}${Math.abs(n)}</button>`).join('')}
          ${!m.host ? `<button class="x" data-c="kick" data-id="${esc(m.id)}" aria-label="Remove">✕</button>` : ''}</div>` : ''}
      </li>`).join('')}</ol>
      ${isHost && chipGame ? '<p class="hint small">As host you can give or take chips — from friends and computer players.</p>' : ''}
      ${view.night?.started ? nightTableHTML(view.night.table, null, `Game night · ${plays(view.night)} of ${view.night.games.length} played`) : ''}
      ${scoreCard(isHost ? '<button class="btn small" data-c="resetboard">Reset scoreboard</button>' : '')}
      ${winsHTML()}
      <div class="row wrap end">
        <button class="btn primary" data-c="closesheet">Done</button>
      </div></div>`;
    if (sheet._html !== html) { sheet.innerHTML = html; sheet._html = html; }
  }

  /* ---------- toasts & countdowns ---------- */
  function renderToasts() {
    const t = el?.querySelector('#mp-toasts');
    if (t) t.innerHTML = toasts.map(x => `<div class="toast">${esc(x.text)}</div>`).join('');
  }
  // Poker and Blackjack stop between hands; every other game stops at once.
  const PAUSE_LABEL = { poker: 'Pause after this hand', blackjack: 'Pause after this round', tambola: 'Pause the game', airhockey: 'Pause the game', foosball: 'Pause the game', mafia: 'Pause the game', ...Object.fromEntries(['ludo', 'megaludo', 'business', 'catan', 'rummy', 'carrom', 'sequence', 'lastcard', 'pool'].map(k => [k, 'Pause the game'])) };

  /* ---------- QR scanner (join by camera) ---------- */
  // Pulls a room code out of a scanned invite link (…#join/CODE) or a bare code.
  function codeFromScan(text) {
    const m = /#join\/([A-Za-z0-9]{5})\b/.exec(text) || /^\s*([A-Za-z0-9]{5})\s*$/.exec(text);
    return m ? m[1].toUpperCase() : '';
  }
  let scanner = null;
  async function openScanner() {
    if (scanner) return;
    if (!readName()) return;                       // same name check as Join
    const ov = document.createElement('div');
    ov.className = 'scan-ov';
    ov.innerHTML = `<video playsinline muted></video><div class="scan-frame"></div>
      <p class="scan-msg">Point the camera at the room's QR code</p><button class="btn" data-x>Cancel</button>`;
    document.body.appendChild(ov);
    const video = ov.querySelector('video'), msg = ov.querySelector('.scan-msg');
    const s = scanner = { ov, stream: null, stop: false };
    const close = () => {
      s.stop = true; if (s.stream) s.stream.getTracks().forEach(t => t.stop());
      ov.remove(); if (scanner === s) scanner = null;
    };
    ov.querySelector('[data-x]').onclick = close;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('nocam');
      s.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (s.stop) return s.stream.getTracks().forEach(t => t.stop());
      video.srcObject = s.stream; await video.play();
    } catch (e) {
      msg.textContent = e && e.name === 'NotAllowedError' ? 'Camera permission denied. Allow camera access, or type the code instead.' : 'Camera not available. Type the room code instead.';
      return;
    }
    const det = window.BarcodeDetector ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (s.stop) return;
      let text = '';
      try {
        if (video.readyState >= 2 && video.videoWidth) {
          if (det) { const r = await det.detect(video); text = r[0] ? r[0].rawValue : ''; }
          else {
            const k = Math.min(1, 640 / video.videoWidth);
            cv.width = Math.round(video.videoWidth * k); cv.height = Math.round(video.videoHeight * k);
            cx.drawImage(video, 0, 0, cv.width, cv.height);
            const img = cx.getImageData(0, 0, cv.width, cv.height);
            const r = window.jsQR && jsQR(img.data, img.width, img.height); text = r ? r.data : '';
          }
        }
      } catch { /* keep scanning */ }
      if (s.stop) return;
      if (text) {
        const c = codeFromScan(text);
        if (c) { close(); const inp = el && el.querySelector('#mp-code'); if (inp) inp.value = c; return joinRoom(c); }
        msg.textContent = 'That QR code isn’t a room invite.';
      }
      setTimeout(tick, 150);
    };
    tick();
  }
  /* ---------- input ---------- */
  function onClick(e) {
    const b = CatanView.near(e) || e.target.closest('button') || e.target.closest('#g-main [data-v], #g-main [data-e], #g-main [data-h]');
    if (!b || b.disabled) return;
    const c = b.dataset.c, g = view?.game;
    if (c === 'pickgame') { pickOpen = true; render(); el.querySelector('#lb-games .gt.on')?.focus({ preventScroll: true }); el.querySelector('#lb-games')?.scrollIntoView({ block: 'nearest' }); return; }
    if (c === 'emotes') return openEmotes(!emoOpen);
    if (emoOpen) openEmotes(false);
    if (!c && boardClick(b)) return;
    if (c === 'lobby2') { send({ t: 'lobby' }); return; }
    if (c === 'rematch') { send({ t: 'rematch' }); return; }
    if (c === 'ready') { send({ t: 'ready' }); return; }
    if (c === 'goclose') { goHidden = view?.over?.seq || 0; renderOver(); return; }
    if (c === 'goopen') { goHidden = 0; renderOver(); return; }
    if (c === 'resetboard') { UI.ask('Reset the scoreboard? Everyone’s points and wins go back to zero.', 'Reset', true).then(ok => { if (ok) send({ t: 'resetboard' }); }); return; }
    if (c === 'night') {
      const go = () => send({ t: 'night', op: b.dataset.op, game: b.dataset.g });
      if (b.dataset.op === 'end') { UI.ask(plays(view.night) ? 'End the game night now and crown the winner?' : 'End the game night? No games have been finished yet.', 'End game night').then(ok => { if (ok) go(); }); return; }
      return go();
    }
    if (c === 'nightfinish') { UI.ask('Finish this game now? The hand being played is cancelled and the points count as they stand.', 'Finish game').then(ok => { if (ok) send({ t: 'night', op: 'finish' }); }); return; }
    switch (c) {
      case 'create': return createRoom();
      case 'update': return window.CardUpdate?.run();
      case 'scan': return openScanner();
      case 'join': { const raw = el.querySelector('#mp-code').value; return joinRoom(codeFromScan(raw) || raw.replace(/\s+/g, '')); }
      case 'rejoin': {
        const mem = RoomMemory.load(memStore); if (!mem) { render(); return; }
        if (!myName() && mem.name) idStore.setItem('cardroom.name', mem.name);
        return joinRoom(mem.code, true, true);
      }
      case 'forget': RoomMemory.clear(memStore); rejoinErr = ''; return render();
      case 'copy': return copyCode();
      case 'qr': return showQr();
      case 'dismisshint': hintGone = true; try { localStorage.setItem(AWAKE_HINT, '1'); } catch {} return refreshStatus();
      case 'cancel': return leave('');
      case 'leave': {
        const msg = role === 'host' ? 'Close the room for everyone? The game ends and nobody can rejoin.' : 'Leave this room? You can rejoin later with the room code.';
        UI.ask(msg, role === 'host' ? 'Close room' : 'Leave', true).then(ok => { if (ok) leave(''); });
        return;
      }
      case 'share': return share();
      case 'start': return send({ t: 'start' });
      case 'kick': {
        const m = member(b.dataset.id); if (!m) return;
        if (m.bot) return send({ t: 'kick', id: m.id });          // computer players go instantly (+ adds them back)
        UI.ask(`Remove ${m.name} from the room? They won’t be able to rejoin it.`, 'Remove', true).then(ok => { if (ok) send({ t: 'kick', id: m.id }); });
        return;
      }
      case 'bots': return send({ t: 'settings', patch: { bots: view.settings.bots + +b.dataset.d } });
      case 'sheet': return openSheet();
      case 'voice': closeSheet(); return openVoice();
      case 'vcjoin': case 'vclisten': {
        const join = vc().join({ listen: c === 'vclisten' });   // called inside the tap: unlocks audio on iOS
        renderVoice();
        join.then(ok => { if (ok) vcSay(c === 'vclisten' ? 'You joined voice chat to listen' : 'You joined voice chat. Your microphone is on.'); renderVoice(); });
        return;
      }
      case 'vcleave': voice?.leave(); vcSay('You left voice chat'); return;
      case 'vcmute': if (mfQuiet() && voice?.status().muted) return toast(view.game.st.phase === 'night' ? 'It’s night: microphones stay off until morning' : 'You’re out of this game, so your microphone stays off until it ends'); mfMuted = false; voice?.toggleMute(); vcSay(voice?.status().muted ? 'Microphone muted' : 'Microphone on'); return;
      case 'vcdeaf': voice?.toggleDeaf(); vcSay(voice?.status().deaf ? 'Sound off — you can’t hear others' : 'Sound on'); return;
      case 'vcpeer': { const id = b.dataset.id, st = voice?.status().peers[id]; if (st) voice.setPeerMuted(id, !st.muted); return; }
      case 'vctap': voice?.tapToPlay(); return;
      case 'vcclose': vcSheet?.close(); return;
      case 'closesheet': return closeSheet();
      case 'give': return send({ t: 'chips', id: b.dataset.id, amount: +b.dataset.n });
      case 'pause': return send({ t: 'pause', on: !g.paused });
      case 'lobby': closeSheet(); UI.ask(!view.night?.started || view.over ? 'End this game and return everyone to the lobby? Chips are kept.' : view.night.count > 0 ? 'Finish this game and return everyone to the lobby? Its points count as they stand.' : 'Stop this game and return everyone to the lobby? It won’t count, and you can play it again or skip it.', 'End game').then(ok => { if (ok) send({ t: 'lobby' }); }); return;
      case 'emote': return send({ t: 'emote', e: b.dataset.e });
      case 'pk': return send({ t: 'act', a: { type: b.dataset.a, to: raiseTo } });
      case 'rstep': {
        const y = g?.you; if (!y) return;
        raiseTo = Math.max(y.minTo, Math.min(y.maxTo, (raiseTo || y.minTo) + (+b.dataset.d) * (g.bb || 1)));
        const rs = el.querySelector('#rs'); if (rs) rs.value = raiseTo;
        const rv = el.querySelector('#rv'); if (rv) rv.textContent = fmt(raiseTo);
        return;
      }
      case 'q': {
        const y = g?.you; if (!y) return;
        const v = b.dataset.q === 'max' ? y.maxTo : Math.round((b.dataset.q === 'half' ? 0.5 : 1) * (y.pot + y.toCall) + y.currentBet);
        raiseTo = Math.max(y.minTo, Math.min(y.maxTo, v));
        const rs = el.querySelector('#rs'); if (rs) rs.value = raiseTo;
        const rv = el.querySelector('#rv'); if (rv) rv.textContent = fmt(raiseTo);
        return;
      }
      case 'bj': return send({ t: 'act', a: { type: b.dataset.a } });
      case 'chip': bjBet += +b.dataset.v; Sfx.chip(); return render();
      case 'bjclear': bjBet = 0; return render();
      case 'bjsit': return send({ t: 'act', a: { type: 'sitout' } });
      case 'bjbet': { const amt = bjBet; return send({ t: 'act', a: { type: 'bet', amount: amt } }); }
    }
    if (b.dataset.set === 'game') { pickOpen = false; send({ t: 'settings', patch: { game: b.dataset.v } }); render(); }
  }
  function onChange(e) {
    const t = e.target;
    if (t.dataset.night) return send({ t: 'night', op: t.dataset.night, n: +t.value });
    if (t.dataset.set) send({ t: 'settings', patch: { [t.dataset.set]: t.type === 'checkbox' ? t.checked : /^(true|false)$/.test(t.value) ? t.value === 'true' : +t.value } });
  }
  function onInput(e) {
    if (e.target.dataset.vcvol) { voice?.setPeerVolume(e.target.dataset.vcvol, +e.target.value / 100); return; }
    if (e.target.id === 'rs') { raiseTo = +e.target.value; const rv = el.querySelector('#rv'); if (rv) rv.textContent = fmt(raiseTo); }
    if (e.target.id === 'mp-code') e.target.value = e.target.value.toUpperCase();
  }
  function onKey(e) {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'mp-code') joinRoom(e.target.value);
  }

  /* ---------- mount ---------- */
  let mounting = 0;
  async function mount(container, opts = {}) {
    const n = ++mounting;
    if (!role) { container.innerHTML = '<div class="mp-center"><div class="spinner"></div></div>'; await identify(); if (n !== mounting) return; }
    el = container;
    el.dataset.kind = '';
    el.onclick = onClick; el.onchange = onChange; el.oninput = onInput; el.onkeydown = onKey;
    if (status === 'room' && view && view.game && view.game.you) turnAttention(true);   // coming back to the room on your turn
    if (!opts.code) invite = null;
    if (opts.code && !role) {   // opened from an invite link: "#join/CODE" or "#join/CODE/HostName"
      const [c, h] = String(opts.code).split('/');
      let hostName = ''; try { hostName = decodeURIComponent(h || '').slice(0, 16); } catch {}
      prefill = c.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); error = nameErr = joinErr = '';
      invite = prefill.length === 5 ? { code: prefill, host: hostName } : null;
    }
    if (!role) {
      const hs = keepRead(HOSTKEY);
      if (hs && hs.code && myName()) { render(); createRoom(hs); return; }
      const saved = keepRead(SESSION);
      if (saved && saved.code && myName()) {   // the app was closed or refreshed: keep trying for a while, the host's phone may be on its way back too
        role = 'guest'; code = saved.code; intentional = false; retryCount = 0; reconStart = Date.now(); retryFor = 90000;
        startReconnecting(); return;
      }
    }
    render();
  }
  function unmount() {
    mounting++; if (!role) Ident.release();
    turnAttention(false, true); wasMyTurn = false;
    document.querySelectorAll('.emote-pop').forEach(n => n.remove());
    if (scanner) { scanner.stop = true; scanner.stream?.getTracks().forEach(t => t.stop()); scanner.ov.remove(); scanner = null; }
    carView?.destroy(); carView = null; dropAirHockey(); CatanView.reset();
    fbView?.destroy(); fbView = fbNet = fbGame = null;
    if (voice && voice.phase !== 'off') voice.leave();   // never keep the microphone open behind another screen
    vcSheet?.close(); vcLoop(); headTools(''); RoomMsgs.sync(null);
    if (el) { el.onclick = el.onchange = el.oninput = el.onkeydown = null; el.dataset.kind = ''; }
    el = null;
  }
  // for the app's update flow: what to warn about, and a heads-up to friends before a host reloads
  const updateNote = () => role === 'host' ? 'You’re hosting: updating reloads the app. The game is paused for a moment and carries on once friends rejoin automatically (a Poker or Blackjack hand in progress is cancelled and chips returned). Update now?'
    : 'Updating reloads the app. You’ll rejoin this room automatically in a few seconds. Update now?';
  async function prepareUpdate() { if (role === 'host' && host) { host.toast('Host is updating the app — hang tight, you’ll reconnect automatically'); await new Promise(r => setTimeout(r, 500)); } }
  return { updateNote, prepareUpdate, mount, unmount, menu, click: e => onClick(e), over: () => !!view?.game?.st?.over, inRoom: () => !!role && status !== 'home', code: () => code,
    gameLog: () => (status === 'room' && view && view.phase !== 'lobby' && view.game) ? (view.game.log || (view.game.st && view.game.st.log) || []) : null,
    buyins: () => {   // who has put in what, for Poker / Blackjack rooms
      if (status !== 'room' || !view || !['poker', 'blackjack'].includes(view.game ? view.game.kind : view.settings && view.settings.game)) return null;
      const g = view.game, live = g && (g.seats || g.players) || [];   // chips already pushed into the pot / onto a bet still belong to the player
      const staked = id => (live.find(x => x.id === id) || {}).staked || 0;
      return { rows: view.members.map(m => ({ id: m.id, name: m.name, bought: m.buyIn ?? m.chips, chips: m.chips + staked(m.id), me: m.id === myId, bot: !!m.bot })),
        give: view.hostId === myId ? (id, amount) => send({ t: 'chips', id, amount }) : null };   // the host hands out and takes back chips
    },
    gameKind: () => (view && (view.game ? view.game.kind : view.settings && view.settings.game)) || null };
})();
