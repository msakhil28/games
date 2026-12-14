// Game log: a running history of what happened in the current game, newest first.
// Engines keep it in their own state (usually st.log), so it is saved with a game and is sent to every phone
// in an online room. The header's log button reads it through the source function app.js passes to init().
const GameLog = (() => {
  const CAP = 80;
  const RANK = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

  // add to a state object's log (creating it for games saved before logs existed)
  function add(st, text) {
    if (!st || !text) return;
    const l = Array.isArray(st.log) ? st.log : (st.log = []);
    l.unshift(String(text));
    if (l.length > CAP) l.length = CAP;
  }
  // "A♠" / "10♥" / "Joker"
  const card = c => !c ? '?' : c.r === 0 ? 'Joker' : `${RANK[c.r] || c.r}${c.s}`;
  const cards = cs => (cs || []).map(card).join(' ');

  /* ---------- header button + dropdown ---------- */
  let btn = null, panel = null, source = () => null, seen = '', timer = null, lastHTML = '';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const read = () => { try { const l = source(); return Array.isArray(l) ? l : null; } catch { return null; } };
  const key = l => l && l.length ? l.length + '|' + l[0] : '';
  const isOpen = () => panel && !panel.hidden;

  function init(button, src) {
    btn = button; source = src;
    document.addEventListener('cr-panel', e => { if (e.detail !== 'log') close(); });
    panel = document.createElement('div');
    panel.id = 'log-panel'; panel.className = 'log-panel'; panel.hidden = true;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Game log');
    document.body.appendChild(panel);
    btn.addEventListener('click', e => { e.stopPropagation(); isOpen() ? close() : open(); });
    panel.addEventListener('click', e => { if (e.target.closest('[data-log-close]')) close(true); });
    document.addEventListener('pointerdown', e => { if (isOpen() && !panel.contains(e.target) && !btn.contains(e.target)) close(); }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) close(true); });
    addEventListener('resize', () => { if (isOpen()) place(); });
    addEventListener('hashchange', () => { close(); setTimeout(tick, 0); });
    timer = setInterval(tick, 400);
  }
  function render() {
    const l = read();
    const html = `<div class="log-head"><h2>Game log</h2><button type="button" class="icon-btn log-x" data-log-close aria-label="Close game log">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button></div>
      ${l && l.length ? `<ol class="log-list" role="log" aria-live="off">${l.map((t, i) => `<li${i === 0 ? ' class="new"' : ''}>${esc(t)}</li>`).join('')}</ol>`
        : '<p class="log-none">Nothing has happened yet. Moves show up here as the game goes on.</p>'}`;
    if (html === lastHTML) return;
    const list = panel.querySelector('.log-list'), top = list ? list.scrollTop : 0;
    panel.innerHTML = html; lastHTML = html;
    const nl = panel.querySelector('.log-list'); if (nl && top) nl.scrollTop = top;
  }
  // drop down just under the header, lined up with the button on wide screens
  function place() {
    const bar = btn.closest('header') || btn, r = bar.getBoundingClientRect(), b = btn.getBoundingClientRect();
    panel.style.top = Math.round(r.bottom + 6) + 'px';
    panel.style.setProperty('--log-right', Math.max(8, Math.round(innerWidth - b.right - 8)) + 'px');
  }
  function open() {
    if (btn.hidden) return;
    document.dispatchEvent(new CustomEvent('cr-panel', { detail: 'log' }));   // the buy-ins dropdown closes itself
    place(); lastHTML = ''; render(); panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    seen = key(read()); btn.classList.remove('unread');
    panel.querySelector('.log-x')?.focus({ preventScroll: true });
  }
  function close(refocus) {
    if (!panel || panel.hidden) return;
    panel.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (refocus) btn.focus({ preventScroll: true });
  }
  // The button shows only while a game is on (its source gives a list), stays live while open,
  // and is marked when something new happens while it is closed.
  function tick() {
    if (!btn) return;
    const l = read(), k = key(l);
    if (btn.hidden !== !l) {
      btn.hidden = !l; seen = k; btn.classList.remove('unread');
      if (!l) close();
    }
    if (!l) return;
    if (isOpen()) { render(); seen = k; return; }
    btn.classList.toggle('unread', !!k && k !== seen);
  }
  return { add, card, cards, init, refresh: tick, CAP };
})();

// Buy-ins: a header button + dropdown beside the game log. For a Poker / Blackjack room it lists what everyone has put in this
// session, what they hold now, and who is up or down. The source function gives { rows: [{ id, name, bought, chips, me, bot }] } or null.
const BuyIns = (() => {
  let btn = null, panel = null, source = () => null, lastHTML = '';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '$' + Math.round(n).toLocaleString('en-US');
  const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n));
  const read = () => { try { const d = source(); return d && Array.isArray(d.rows) ? d : null; } catch { return null; } };
  const isOpen = () => panel && !panel.hidden;
  function html(d) {
    const rows = d.rows.map(r => ({ ...r, net: r.chips - r.bought })).sort((a, b) => b.chips - a.chips || a.name.localeCompare(b.name));
    const tot = rows.reduce((t, r) => ({ bought: t.bought + r.bought, chips: t.chips + r.chips }), { bought: 0, chips: 0 });
    const cls = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
    return `<div class="log-head"><h2>Buy-ins &amp; standings</h2><button type="button" class="icon-btn log-x" data-bi-close aria-label="Close buy-ins">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button></div>
      <div class="bi-wrap"><table class="bi-table"><thead><tr><th scope="col">Player</th><th scope="col">Bought in</th><th scope="col">Chips now</th><th scope="col">Up / down</th></tr></thead><tbody>
      ${rows.map(r => `<tr${r.me ? ' class="me"' : ''}><th scope="row">${esc(r.name)}${r.me ? ' <em>(you)</em>' : ''}</th><td>${money(r.bought)}</td><td>${money(r.chips)}</td><td class="${cls(r.net)}">${signed(r.net)}</td></tr>`).join('')}
      </tbody><tfoot><tr><th scope="row">Table</th><td>${money(tot.bought)}</td><td>${money(tot.chips)}</td><td class="${cls(tot.chips - tot.bought)}">${signed(tot.chips - tot.bought)}</td></tr></tfoot></table>
      <p class="bi-note">Buy-ins count the starting chips, host top-ups and computer re-buys in this room. “Chips now” includes chips in the pot or on a bet. “Up / down” is that minus what each player has put in.</p></div>`;
  }
  function render() {
    const d = read(); if (!d) return;
    const h = html(d); if (h === lastHTML) return;
    const sc = panel.querySelector('.bi-wrap'), top = sc ? sc.scrollTop : 0;
    panel.innerHTML = h; lastHTML = h;
    const nw = panel.querySelector('.bi-wrap'); if (nw && top) nw.scrollTop = top;
  }
  function place() {
    const bar = btn.closest('header') || btn, r = bar.getBoundingClientRect(), b = btn.getBoundingClientRect();
    panel.style.top = Math.round(r.bottom + 6) + 'px';
    panel.style.setProperty('--log-right', Math.max(8, Math.round(innerWidth - b.right - 8)) + 'px');
  }
  function open() { if (btn.hidden) return; document.dispatchEvent(new CustomEvent('cr-panel', { detail: 'buyins' })); place(); lastHTML = ''; render(); panel.hidden = false; btn.setAttribute('aria-expanded', 'true'); panel.querySelector('.log-x')?.focus({ preventScroll: true }); }
  function close(refocus) { if (!panel || panel.hidden) return; panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (refocus) btn.focus({ preventScroll: true }); }
  function tick() {
    if (!btn) return;
    const d = read();
    if (btn.hidden !== !d) { btn.hidden = !d; if (!d) close(); }
    if (d && isOpen()) render();
  }
  function init(button, src) {
    btn = button; source = src;
    document.addEventListener('cr-panel', e => { if (e.detail !== 'buyins') close(); });
    panel = document.createElement('div');
    panel.id = 'buyins-panel'; panel.className = 'log-panel buyins-panel'; panel.hidden = true;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Buy-ins and standings');
    document.body.appendChild(panel);
    btn.addEventListener('click', e => { e.stopPropagation(); isOpen() ? close() : open(); });
    panel.addEventListener('click', e => { if (e.target.closest('[data-bi-close]')) close(true); });
    document.addEventListener('pointerdown', e => { if (isOpen() && !panel.contains(e.target) && !btn.contains(e.target)) close(); }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) close(true); });
    addEventListener('resize', () => { if (isOpen()) place(); });
    addEventListener('hashchange', () => { close(); setTimeout(tick, 0); });
    setInterval(tick, 400);
  }
  return { init, refresh: tick };
})();
