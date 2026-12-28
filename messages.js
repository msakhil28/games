// Room messages: the 💬 button in the header, the panel it opens and the short preview of a new message.
// The host's phone checks every message, keeps the last few and passes them on (see "messages" in mp-host.js); mp.js feeds this file.
// Nothing here goes anywhere but to the phones in the room.
const RoomMsgs = (() => {
  const LEAST = 240;   // px: with the keyboard up and less room than this under the header, the panel may cover the header
  let btn = null, peek = null, panel = null, live = null, hooks = {};
  let list = [], seen = 0, state = null, pending = null, note = '', peekT = null, pendT = null, saidT = null, said = [], lastKey = '', serial = 0;
  const $ = s => panel.querySelector(s), esc = s => UI.esc(s);
  const isOpen = () => !!panel && !panel.hidden;
  const last = () => (list.length ? list[list.length - 1].id : 0);
  const unread = () => list.filter(m => m.id > seen && m.from !== state?.me).length;
  const atEnd = () => { const l = $('.msg-list'); return l.scrollHeight - l.scrollTop - l.clientHeight < 60; }, toEnd = () => { const l = $('.msg-list'); l.scrollTop = l.scrollHeight; };
  const clock = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  // hooks: { send(text, k), opened(), seen(id) }
  function init(h) {
    hooks = h; if (btn) return;
    btn = document.getElementById('msgs'); peek = document.getElementById('msg-peek');
    panel = document.createElement('div');
    panel.id = 'msg-panel'; panel.className = 'log-panel msg-panel'; panel.hidden = true; panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-labelledby', 'msg-h');
    panel.innerHTML = `<div class="log-head"><div><h2 id="msg-h">Messages</h2><small>Everyone in this room can read them, including people who join later.</small></div>
        <button type="button" class="icon-btn log-x" data-msg-close aria-label="Close messages"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button></div>
      <ol class="msg-list" tabindex="0" aria-label="Recent messages"></ol>
      <p class="msg-old" hidden></p><p class="msg-note" role="status"></p>
      <form class="msg-form"><input type="text" maxlength="200" enterkeyhint="send" autocomplete="off" placeholder="Write a message" aria-label="Write a message">
        <button type="submit" class="btn primary" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h14M12 5.5l6.5 6.5-6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button></form>`;
    document.body.appendChild(panel);
    // one place where messages are read aloud, open or closed; apart from the game's own announcements so neither cuts off the other
    live = document.createElement('div'); live.className = 'sr-only'; live.setAttribute('aria-live', 'polite'); document.body.appendChild(live);
    btn.addEventListener('click', () => (isOpen() ? close(true) : open()));
    peek.addEventListener('click', open);
    $('[data-msg-close]').addEventListener('click', () => close(true));
    $('form').addEventListener('submit', e => { e.preventDefault(); submit(); });
    $('form button').addEventListener('pointerdown', e => e.preventDefault());   // the field keeps the focus, so the phone's keyboard stays up between messages
    $('input').addEventListener('input', () => { if (note) say(''); });
    panel.addEventListener('keydown', e => { if (e.key !== 'Escape') e.stopPropagation(); });   // typing must not move a cue, a mallet or a rod
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen() && !document.querySelector('dialog[open]')) close(true); });
    // a tap beside the panel closes it. On the game that is all it does: putting messages away must not roll the dice or play a card
    let eat = 0;
    document.addEventListener('pointerdown', e => {
      eat = 0; if (!isOpen() || panel.contains(e.target) || btn.contains(e.target)) return;
      close(); if (e.target.closest?.('#view')) { eat = Date.now() + 700; e.stopPropagation(); }
    }, true);
    document.addEventListener('click', e => { if (Date.now() < eat && e.target.closest?.('#view')) { e.stopPropagation(); e.preventDefault(); } eat = 0; }, true);
    document.addEventListener('cr-panel', e => { if (e.detail !== 'msgs') close(); });   // the game log and buy-ins open in the same spot
    const again = () => { if (isOpen()) place(); };
    addEventListener('resize', again); window.visualViewport?.addEventListener('resize', again); window.visualViewport?.addEventListener('scroll', again);
  }

  /* ---------- what mp.js tells us ---------- */
  // s: null (no room on screen, or a host whose app has no messages yet) or { me, quiet: why this player can't write now, away: reconnecting, old: names without messages }
  function sync(s) {
    const key = s ? [s.me, s.quiet, s.away, s.old].join('|') : ''; if (key === lastKey) return;
    lastKey = key; if (!btn) return;
    state = s; btn.hidden = !s;
    if (!s) { close(); hidePeek(); return; }
    paint(); if (isOpen()) paintForm();
  }
  // the whole list, on joining and after every reconnect. seenId: the newest message this phone has shown before (null: just joined, nothing counts as new)
  function load(l, seenId) {
    list = l.slice(); seen = isOpen() ? last() : Math.min(seenId ?? last(), last()); hooks.seen?.(seen);
    paint(); if (isOpen()) paintList(true);
  }
  function add(m, k) {
    if (m.id <= last()) return;
    list.push(m); if (list.length > 60) list.shift();
    const mine = m.from === state?.me;
    if (mine && pending && pending.k === k) {   // it is out: clear the field, but keep what was typed since
      clearTimeout(pendT); const f = $('input'); if (f.value.startsWith(pending.text)) f.value = f.value.slice(pending.text.length); pending = null; say('');
    }
    if (isOpen()) { paintList(mine || atEnd()); read(); }
    else if (!mine && state) showPeek(m);
    if (!mine && state) aloud(`Message from ${m.name}: ${m.text}`);
    paint();
  }
  function refuse(why, k) {   // the host didn't take it: the text stays in the field
    if (!pending || pending.k !== k) return;
    clearTimeout(pendT); pending = null;
    say(why === 'fast' ? 'That was quick! Wait a moment, then send it again.' : why === 'hushed' ? 'You can’t send messages right now, so nobody saw this.' : 'There is nothing to send yet.');
  }
  function reset() { list = []; seen = 0; pending = null; clearTimeout(pendT); note = ''; if (panel) { $('input').value = ''; $('.msg-list').innerHTML = ''; } sync(null); }

  /* ---------- drawing ---------- */
  function paint() {
    if (!btn) return;
    const n = isOpen() ? 0 : unread(), b = btn.querySelector('b');
    b.textContent = n > 9 ? '9+' : n || ''; btn.classList.toggle('unread', n > 0);
    btn.setAttribute('aria-label', n ? `Messages, ${n} new` : 'Messages');
  }
  function paintList(end) {
    const l = $('.msg-list'), top = l.scrollTop;
    l.innerHTML = list.length ? list.map((m, i) => {
      const mine = m.from === state?.me, same = i && list[i - 1].from === m.from && m.at - list[i - 1].at < 120000;
      return `<li class="${mine ? 'mine' : ''}${same ? ' same' : ''}">${same ? `<span class="sr-only">${mine ? 'You' : esc(m.name)}: </span>` : `<small><b>${mine ? 'You' : esc(m.name)}</b> ${esc(clock(m.at))}</small>`}<p dir="auto">${esc(m.text)}</p></li>`;
    }).join('') : '<li class="none">No messages yet. Say hello!</li>';
    l.scrollTop = end ? l.scrollHeight : top;
  }
  function say(t) { note = t; if (panel) paintForm(); }
  function paintForm() {
    const q = state?.quiet || '', f = $('form'), end = atEnd(), had = f.contains(document.activeElement);
    f.hidden = !!q; if (q && had) panel.focus({ preventScroll: true });
    const t = q || note || (state?.away ? 'Reconnecting… you can send again in a moment.' : ''), p = $('.msg-note');
    if (p.textContent !== t) p.textContent = t; p.classList.toggle('quiet', !!q);
    const o = $('.msg-old'), old = state?.old || ''; o.hidden = !old; o.textContent = old ? `${old} can’t see messages until they update the app.` : '';
    if (end) toEnd();   // a line more or less under the list must not hide the newest message
  }
  function submit() {
    const f = $('input'), text = f.value.trim(); f.focus({ preventScroll: true });
    if (!text || pending || state?.quiet) return;
    if (state?.away) return say('');
    pending = { text: f.value, k: ++serial }; say('');
    pendT = setTimeout(() => { if (!pending) return; pending = null; say('Not sent. Check your connection, then try again.'); }, 5000);
    hooks.send(text, pending.k);
  }
  function aloud(t) {   // several at once are read as one
    said.push(t); clearTimeout(saidT); live.textContent = '';
    saidT = setTimeout(() => { live.textContent = said.join('. '); said = []; }, 80);
  }
  // The preview takes the place of the room code and game name for a few seconds: it never covers the board, the turn strip or a button.
  function showPeek(m) {
    clearTimeout(peekT); peek.innerHTML = `<b>${esc(m.name)}</b> <span dir="auto">${esc(m.text)}</span>`; peek.hidden = false;
    if (peek.offsetWidth < 60) return hidePeek();   // Poker on the narrowest phones: no room for words, the number on the button has to do
    peekT = setTimeout(hidePeek, 6000);
  }
  function hidePeek() { clearTimeout(peekT); if (peek) peek.hidden = true; }

  /* ---------- opening and closing ---------- */
  function read() { if (last() > seen) { seen = last(); hooks.seen?.(seen); } }
  function open() {
    if (!btn || btn.hidden) return;
    document.dispatchEvent(new CustomEvent('cr-panel', { detail: 'msgs' })); hooks.opened?.(); hidePeek();
    note = ''; panel.hidden = false; btn.setAttribute('aria-expanded', 'true');
    read(); paint(); paintForm(); place(); paintList(true);
    // with a real keyboard go straight to the field; on a phone that would bring up its keyboard before anything has been read
    (matchMedia('(hover: hover) and (pointer: fine)').matches && !state.quiet ? $('input') : panel).focus({ preventScroll: true });
  }
  function close(refocus) {
    if (!isOpen()) return;
    if (panel.contains(document.activeElement)) document.activeElement.blur();   // puts the phone's keyboard away
    panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); paint();
    if (refocus && !btn.hidden) btn.focus({ preventScroll: true });
  }
  // Under the header, inside the part of the screen the phone's keyboard leaves free.
  function place() {
    dropUnder(btn, panel);
    const v = window.visualViewport, from = v ? v.offsetTop : 0, h = v ? v.height : innerHeight, end = atEnd();
    let top = Math.max(btn.closest('header').getBoundingClientRect().bottom + 6, from + 6);
    if (from + h - top - 8 < LEAST) top = from + 6;
    panel.classList.toggle('tight', from + h - top - 8 < LEAST);
    panel.style.top = Math.round(top) + 'px'; panel.style.maxHeight = Math.min(560, Math.round(from + h - top - 8)) + 'px';
    if (end) toEnd();
  }
  return { init, sync, load, add, refuse, reset, close };
})();
