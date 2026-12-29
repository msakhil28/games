const $ = s => document.querySelector(s);

// Real screen height. Installed iOS apps keep a stale 100% height after rotating (the black strip),
// so measure it ourselves and re-measure on every resize / rotation.
(() => {
  const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  // Height of a CSS unit, measured with a throwaway element (0 if unsupported).
  const cssH = v => {
    try {
      if (!CSS.supports('height', v) || !document.body) return 0;
      const d = document.createElement('div'); d.style.cssText = 'position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;height:' + v;
      document.body.appendChild(d); const h = d.offsetHeight; d.remove(); return h;
    } catch { return 0; }
  };
  const sources = () => ({ inner: innerHeight, vv: Math.round(window.visualViewport?.height || 0), outer: outerHeight, lvh: cssH('100lvh'), vh: cssH('100vh'), fill: cssH('-webkit-fill-available') });
  // A home-screen app can launch with a stale short height (no resize event follows). Take the tallest sane reading there.
  // The stale-height bug is an iOS/iPadOS home-screen one. Elsewhere (a desktop PWA window with a title bar, Android) outerHeight is
  // taller than the page, so trusting it would leave the page taller than the window: only iOS gets the extra sources.
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const measure = () => {
    let h = Math.max(innerHeight, window.visualViewport?.height || 0);
    if (standalone() && ios) { const x = sources(); const t = Math.max(x.outer, x.lvh, x.vh); if (t > h && t - h < t * 0.4) h = t; }
    return h;
  };
  const setH = () => { const h = measure(); if (h > 0) document.documentElement.style.setProperty('--app-h', h + 'px'); };   // never 0: a bad early read must not collapse the boards
  setH();
  // The browser's own viewport can also be stuck short; rotating fixes it because it forces a recalculation.
  // We can't detect the stale state, so at every standalone launch try to force one, alternating two methods.
  let kicks = 0, kicking = false;
  const VP = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';   // the real value, captured once: a kick can never leave a changed copy behind
  const restoreMeta = () => {
    let cur = document.querySelector('meta[name="viewport"]');
    if (!cur) { cur = document.createElement('meta'); cur.name = 'viewport'; document.head.appendChild(cur); }
    cur.setAttribute('content', VP);
  };
  const kick = () => {
    if (!standalone() || !ios || kicks >= 6 || kicking || !VP) return;
    const m = document.querySelector('meta[name="viewport"]'); if (!m) return;
    kicking = true;
    const how = kicks % 2 ? 'replace' : 'tweak'; kicks++;
    const done = () => { restoreMeta(); kicking = false; scrollTo(0, 0); setH(); };
    if (how === 'tweak') { m.setAttribute('content', VP + ', minimum-scale=1'); requestAnimationFrame(done); }
    else { m.remove(); requestAnimationFrame(done); }
    setTimeout(() => { if (kicking) done(); else setH(); }, 600);   // even if the frame callback never runs (page hidden) the tag is put back
  };
  [100, 500, 1200, 2500, 4000, 6000].forEach(t => setTimeout(kick, t));
  addEventListener('touchstart', () => { if (kicks < 6 && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) kick(); setH(); }, { passive: true });   // not while typing: scrolling to the top would hide the field
  // Keep re-measuring for the first few seconds and on the first touch, since no event fires for the stale launch height.
  const early = setInterval(setH, 250); setTimeout(() => clearInterval(early), 5000);
  addEventListener('touchstart', setH, { passive: true });
  // A home-screen app can report a short height for a moment at cold start, with no resize event after it.
  // Re-measure a few times after launch, and whenever the page comes back or gains focus.
  [100, 300, 700, 1500, 3000].forEach(t => setTimeout(setH, t));
  addEventListener('load', setH); addEventListener('pageshow', setH); addEventListener('focus', setH);
  window.visualViewport?.addEventListener('resize', setH);
  addEventListener('resize', setH);
  addEventListener('orientationchange', () => [50, 200, 500, 900].forEach(t => setTimeout(setH, t)));
  window.screen.orientation?.addEventListener?.('change', () => [50, 200, 500].forEach(t => setTimeout(setH, t)));
  document.addEventListener('visibilitychange', setH);

  // The page itself never scrolls (only #view does), but an iPhone pushes it up to make room for its keyboard and sometimes leaves it there
  // afterwards: header gone, bottom half empty. So put it back whenever nobody is typing. While typing it has to stay, or the field would be hidden.
  const typing = () => { const a = document.activeElement; return !!a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(checkbox|radio|range|button|submit)$/.test(a.type))); };
  const settle = keyboardGone => { if ((typing() && keyboardGone !== true) || window.visualViewport?.scale > 1.01) return; scrollTo(0, 0); document.body.scrollTop = 0; };   // zoomed in: leave it where the player moved it
  const soon = () => [50, 300, 700].forEach(t => setTimeout(settle, t));   // the keyboard takes a moment to slide away
  const shifted = () => scrollY > 0 || document.body.scrollTop > 0;
  for (const ev of ['focusout', 'change', 'touchend']) document.addEventListener(ev, () => { if (ev !== 'touchend' || shifted()) soon(); }, { passive: true });
  addEventListener('scroll', () => { if (shifted()) setTimeout(settle, 50); }, { passive: true });
  addEventListener('pageshow', soon); document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(); });
  let seen = window.visualViewport?.height || 0;
  window.visualViewport?.addEventListener('resize', () => {   // the keyboard was put away with the field still selected
    const h = window.visualViewport.height, grew = h > seen + 100; seen = h;
    if (grew && h >= innerHeight - 60) settle(true);
  });
})();
// Appearance: 'auto' follows the phone, or force light / dark. Applied early by a script in index.html too.
const THEME_KEY = 'cardroom.theme';
const getTheme = () => { try { const t = localStorage.getItem(THEME_KEY); return t === 'light' || t === 'dark' ? t : 'auto'; } catch { return 'auto'; } };
function applyTheme(t) {
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
  try { if (t === 'auto') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, t); } catch {}
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#16120E' : '#FBF4E6');
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme(getTheme()));
applyTheme(getTheme());
const view = $('#view'), title = $('#title'), back = $('#back'), dlg = $('#settings');
let screen = null;
const arcadeGames = {poker:'Poker',blackjack:'Blackjack',ludo:'Ludo',megaludo:'Mega Ludo',business:'Business',catan:'Settlers',tambola:'Tambola',rummy:'Indian Rummy',carrom:'Carrom',sequence:'Sequence',airhockey:'Air Hockey',foosball:'Foosball',lastcard:'Last Card',pool:'8-Ball Pool',mafia:'Mafia'};
function arcadeDecorate() {
 for(const tile of view.querySelectorAll('.tiles a.tile')){
  const id=tile.getAttribute('href').slice(1);if(!Object.prototype.hasOwnProperty.call(arcadeGames,id))continue;
  const wrap=document.createElement('div');wrap.className='arcade-game-card';tile.before(wrap);wrap.append(tile);
 }
}


function route() {
  let name = location.hash.slice(1), joinCode = '';
  const qc = new URLSearchParams(location.search).get('code');   // an invite can also be "?code=ABCDE"
  if (!name && qc) { const u = new URL(location.href); u.searchParams.delete('code'); history.replaceState(null, '', u.pathname + u.search); name = 'join/' + qc; }
  if (name.startsWith('join/')) { joinCode = name.slice(5); name = 'mp'; history.replaceState(null, '', '#mp'); }
  if (screen === 'poker') Poker.unmount();
  if (screen === 'blackjack') Blackjack.unmount();
  if (screen === 'mp') MP.unmount();
  if (screen === 'ludo') Ludo.unmount();
  if (screen === 'megaludo') MegaLudo.unmount();
  if (screen === 'business') Business.unmount();
  if (screen === 'catan') Catan.unmount();
  if (screen === 'tambola') Tambola.unmount();
  if (screen === 'rummy') Rummy.unmount();
  if (screen === 'carrom') Carrom.unmount();
  if (screen === 'sequence') Sequence.unmount();
  if (screen === 'airhockey') AirHockey.unmount();
  if (screen === 'foosball') Foosball.unmount();
  if (screen === 'lastcard') LastCard.unmount();
  if (screen === 'pool') Pool.unmount();
  if (screen === 'mafia') Mafia.unmount();
  screen = ['poker', 'blackjack', 'mp', 'ludo', 'megaludo', 'business', 'catan', 'tambola', 'rummy', 'carrom', 'sequence', 'airhockey', 'foosball', 'lastcard', 'pool', 'mafia'].includes(name) ? name : 'menu';
  view.onscroll = null;
  view.scrollTop = 0;
  back.hidden = screen === 'menu';
  $('#help').hidden = screen === 'menu';
  $('#money').hidden = !hasMoney();
  if (screen === 'menu') {
    title.textContent = 'Card Room';
    view.className = 'menu';
    view.innerHTML = `
      <section class="launcher-welcome"><div><p class="arcade-kicker">YOUR GAME ROOM</p><h2>Pick a game.</h2></div></section>
      <h2 class="arcade-heading" id="library-heading">Game library</h2><nav class="tiles" aria-labelledby="library-heading">
        ${MP.inRoom()
          ? `<a class="tile t-live" href="#mp"><div class="art"><span class="live-dot"></span></div><div class="txt"><b>Back to room ${MP.code()}</b><small>Your friends are waiting</small></div><span class="go">›</span></a>`
          : `<a class="tile t-friends" href="#mp"><div class="art">${UI.chipStack(600, 'art')}</div><div class="txt"><b>Play with friends</b><small>Private table · join from any phone</small></div><span class="go">›</span></a>`}
        <a class="tile t-poker" href="#poker">
          <div class="art">${UI.card({ r: 14, s: '♠' }, null, 'sm')}${UI.card({ r: 14, s: '♥' }, null, 'sm')}</div>
          <div class="txt"><b>Poker</b><small>Texas Hold’em · up to 6 computer players</small></div><span class="go">›</span></a>
        <a class="tile t-bj" href="#blackjack">
          <div class="art">${UI.card({ r: 14, s: '♣' }, null, 'sm')}${UI.card({ r: 13, s: '♦' }, null, 'sm')}</div>
          <div class="txt"><b>Blackjack</b><small>Beat the dealer · pays 3 to 2</small></div><span class="go">›</span></a>
        <a class="tile t-ludo" href="#ludo">
          <div class="art"><span class="token t-red static"></span><span class="token t-green static"></span><span class="token t-yellow static"></span><span class="token t-blue static"></span></div>
          <div class="txt"><b>Ludo</b><small>Indian rules · online with friends or vs computer</small></div><span class="go">›</span></a>
        <a class="tile t-megaludo" href="#megaludo">
          <div class="art"><span class="token t-orange static"></span><span class="token t-purple static"></span><span class="token t-teal static"></span><span class="token t-pink static"></span></div>
          <div class="txt"><b>Mega Ludo</b><small>Up to 8 players · one arm each · online or vs computer</small></div><span class="go">›</span></a>
        <a class="tile t-biz" href="#business">
          <div class="art"><span class="biz-art">🏙️</span></div>
          <div class="txt"><b>Business</b><small>Indian property game · online or vs computer</small></div><span class="go">›</span></a>
        <a class="tile t-catan" href="#catan">
          <div class="art"><span class="biz-art">🏝️</span></div>
          <div class="txt"><b>Settlers</b><small>Catan-style island trading · online or vs computer</small></div><span class="go">›</span></a>
        <a class="tile t-tambola" href="#tambola">
          <div class="art"><span class="biz-art">🎱</span></div>
          <div class="txt"><b>Tambola</b><small>Housie · tickets, numbers and full house</small></div><span class="go">›</span></a>
        <a class="tile t-rummy" href="#rummy">
          <div class="art">${UI.card({ r: 14, s: '♠' }, null, 'sm')}${UI.card({ r: 13, s: '♠' }, null, 'sm')}</div>
          <div class="txt"><b>Indian Rummy</b><small>13 cards · sequences, sets and jokers</small></div><span class="go">›</span></a>
        <a class="tile t-carrom" href="#carrom">
          <div class="art"><span class="biz-art">🎯</span></div>
          <div class="txt"><b>Carrom</b><small>Flick the striker · vs computer or online</small></div><span class="go">›</span></a>
        <a class="tile t-sequence" href="#sequence">
          <div class="art"><span class="sq-art"><i class="sq-chip t0"></i><i class="sq-chip t1"></i><i class="sq-chip t2"></i></span></div>
          <div class="txt"><b>Sequence</b><small>Cards &amp; chips · five in a row, solo or in teams</small></div><span class="go">›</span></a>
        <a class="tile t-airhockey" href="#airhockey">
          <div class="art"><span class="ah-art"><i class="ah-m s0"></i><i class="ah-puck"></i><i class="ah-m s1"></i></span></div>
          <div class="txt"><b>Air Hockey</b><small>Real-time · vs computer, one screen or online</small></div><span class="go">›</span></a>
        <a class="tile t-foosball" href="#foosball">
          <div class="art"><span class="biz-art">⚽</span></div>
          <div class="txt"><b>Foosball</b><small>Table football · one phone, vs computer or online</small></div><span class="go">›</span></a>
        <a class="tile t-lastcard" href="#lastcard">
          <div class="art">${LastCardView.art}</div>
          <div class="txt"><b>Last Card</b><small>Uno-style · match colours, vs computer or online</small></div><span class="go">›</span></a>
        <a class="tile t-pool" href="#pool">
          <div class="art"><span class="pool-art"></span></div>
          <div class="txt"><b>8-Ball Pool</b><small>Aim, spin and pot · one phone, vs computer or online</small></div><span class="go">›</span></a>
        <a class="tile t-mafia" href="#mafia">
          <div class="art"><span class="biz-art">🕵️</span></div>
          <div class="txt"><b>Mafia</b><small>Secret roles · 5–12 players, online or one phone</small></div><span class="go">›</span></a>
      </nav>
      <nav class="arcade-dock" aria-label="Arcade shortcuts"><button type="button" id="arcade-home" aria-current="true"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10h-6v-7H9v7H3z"/></svg><span>Home</span></button><a href="#mp"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M2 20v-2a7 7 0 0 1 14 0v2M17 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 5"/></svg><span>Friends</span></a><button type="button" id="open-settings"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M10 2h4l.6 3.1 1.9 1.1 3-1 2 3.5-2.4 2.1v2.4l2.4 2.1-2 3.5-3-1-1.9 1.1L14 22h-4l-.6-3.1-1.9-1.1-3 1-2-3.5 2.4-2.1v-2.4L2.5 8.7l2-3.5 3 1 1.9-1.1z"/></svg><span>Settings</span></button></nav>
      <p class="hint" id="install-hint"></p>`;
    arcadeDecorate();
    const selectDock = id => view.querySelectorAll('.arcade-dock button').forEach(b => { if (b.id === id) b.setAttribute('aria-current','true'); else b.removeAttribute('aria-current'); });
    const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const switchMenuTab = id => selectDock(id);
    $('#open-settings').onclick = openSettings;
    $('#arcade-home').onclick = () => { switchMenuTab('arcade-home'); view.scrollTo({top:0,behavior:motion()}); };

    showInstallHint();
  } else if (screen === 'tambola') {
    title.textContent = 'Tambola';
    view.className = 'tam-view';
    Tambola.mount(view);
  } else if (screen === 'rummy') {
    title.textContent = 'Rummy';
    view.className = 'rum-view';
    Rummy.mount(view);
  } else if (screen === 'sequence') {
    title.textContent = 'Sequence';
    view.className = 'seq-view';
    Sequence.mount(view);
  } else if (screen === 'airhockey') {
    title.textContent = 'Air Hockey';
    view.className = 'ah-view';
    AirHockey.mount(view);
  } else if (screen === 'foosball') {
    title.textContent = 'Foosball';
    view.className = 'fb-view';
    Foosball.mount(view);
  } else if (screen === 'lastcard') {
    title.textContent = 'Last Card';
    view.className = 'lc-view';
    LastCard.mount(view);
  } else if (screen === 'pool') {
    title.textContent = '8-Ball Pool';
    view.className = 'pool-view';
    Pool.mount(view);
  } else if (screen === 'mafia') {
    title.textContent = 'Mafia';
    view.className = 'mf-view';
    Mafia.mount(view);
  } else if (screen === 'carrom') {
    title.textContent = 'Carrom';
    view.className = 'car-view';
    Carrom.mount(view);
  } else if (screen === 'catan') {
    title.textContent = 'Settlers';
    view.className = 'catan-view';
    Catan.mount(view);
  } else if (screen === 'business') {
    title.textContent = 'Business';
    view.className = 'biz-view';
    Business.mount(view);
  } else if (screen === 'megaludo') {
    title.textContent = 'Mega Ludo';
    view.className = 'ludo-view';
    MegaLudo.mount(view);
  } else if (screen === 'ludo') {
    title.textContent = 'Ludo';
    view.className = 'ludo-view';
    Ludo.mount(view);
  } else if (screen === 'mp') {
    view.className = 'mp';
    MP.mount(view, { code: joinCode });
  } else {
    title.textContent = screen === 'poker' ? 'Poker' : 'Blackjack';
    view.className = screen;
    (screen === 'poker' ? Poker : Blackjack).mount(view);
  }
}

/* ---------- settings ---------- */
// One sheet, two uses: ⚙ opens the app settings; the amount in the header (Poker and Blackjack played alone, the only games
// that use it) opens the money sheet. Rooms have their own chips, and the other games choose their options on their setup screens.
const hasMoney = () => ['poker', 'blackjack'].includes(screen);
let moneySheet = false;
function settingsHTML() {
  const s = Store.s, fmt = Store.fmt, hasBots = screen === 'poker';   // computer players with chips are Poker-only
  const group = (id, value, placeholder, btn, data, primary) => `<div class="cs-group">
      <span class="cs-cur">$</span><input id="${id}" type="number" inputmode="numeric" min="0" ${value !== '' ? `value="${value}"` : ''} placeholder="${placeholder}">
      <button type="button" class="cs-go${primary ? ' primary' : ''}" ${data}>${btn}</button></div>`;
  const money = `<section class="cs-card">
        <div class="cs-balance"><i class="chip c1000"></i><div><small>Your balance</small><b id="cs-bal">${fmt(s.bank)}</b></div></div>
        <div class="cs-quick">${[100, 500, 1000, 5000].map(n => `<button type="button" data-add="${n}"><i class="chip c${n === 5000 ? 1000 : n}"></i>+${n >= 1000 ? n / 1000 + 'K' : n}</button>`).join('')}</div>
        <label class="cs-field"><span>Add amount</span>${group('custom-add', '', 'e.g. 2500', 'Add', 'data-add="custom"', true)}</label>
        <label class="cs-field"><span>Set balance to</span>${group('set-bank', '', 'exact amount', 'Set', 'data-setbank')}</label>
      </section>`;
  const bots = `<section class="cs-card">
        <div class="cs-title"><div><h3>Computer players</h3><small>How many sit at your table, and their chips</small></div>
          <span class="cs-step"><button type="button" data-botcount="-1" ${s.botCount <= 1 ? 'disabled' : ''} aria-label="Fewer">−</button><b>${s.botCount}</b><button type="button" data-botcount="1" ${s.botCount >= 6 ? 'disabled' : ''} aria-label="More">+</button></span></div>
        <ul class="cs-bots">${Store.activeBots().map((b, i) => `<li>${UI.avatar(b.name, b.name + 's' + (i + 1), true)}<span class="cs-name">${b.name}<small>${fmt(b.stack)}</small></span>
          ${group('bot' + i, b.stack, '0', 'Set', `data-bot="${i}"`)}</li>`).join('')}</ul>
        <label class="cs-field"><span>Give every computer player</span>${group('all-bots', '', 'chips each', 'Apply', 'data-allbots')}</label>
        <label class="cs-field"><span>Re-buy when broke</span>${group('buyin', s.botBuyIn, '1000', 'Save', 'data-buyin')}</label>
      </section>`;
  const reset = `<section class="cs-card cs-danger">
        <div><b>${hasBots ? 'Reset money &amp; computer players' : 'Reset money'}</b><small>${hasBots ? 'Balance and computer players back to defaults' : 'Balance back to the default'}</small></div>
        <button type="button" class="cs-reset" data-reset>Reset</button>
      </section>`;

  // APP section: applies everywhere, whichever game is open.
  const on = Sfx.enabled();
  const th = getTheme();
  const app = `<section class="cs-card">
        <div class="cs-title"><div><h3>Appearance</h3><small>Menus and lobby. Game tables stay dark.</small></div></div>
        <div class="seg" role="radiogroup" aria-label="Appearance">${[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<button type="button" role="radio" aria-checked="${th === v}" data-theme-set="${v}">${l}</button>`).join('')}</div>
      </section>
      <section class="cs-card cs-row">
        <div><b>Sound effects</b><small>${on ? 'On' : 'Off'}</small></div>
        <button type="button" class="cs-switch${on ? ' on' : ''}" role="switch" aria-checked="${on}" data-sound aria-label="Sound effects"><i></i></button>
      </section>
      <section class="cs-card">
        <label class="cs-field"><span>Your name · used when playing online</span>
          <div class="cs-group cs-name-in"><input id="player-name" maxlength="16" autocomplete="nickname" value="${esc(getName())}" placeholder="e.g. Sam"><button type="button" class="cs-go" data-savename>Save</button></div></label>
        ${nameMsg ? `<small class="cs-note">${esc(nameMsg)}</small>` : ''}
      </section>
      <section class="cs-card cs-update">
        <div><b>${updateAvailable ? 'New version available' : 'App version'}</b>
          <small>${updateAvailable ? 'Tap Update to get the latest version.' : updateMsg || `Version ${esc(shortVer(runningVer))}`}</small></div>
        <button type="button" class="cs-upd-btn${updateAvailable ? ' primary' : ''}" data-update ${updateBusy ? 'disabled' : ''}>${updateBusy ? 'Checking…' : updateAvailable ? 'Update' : 'Check'}</button>
      </section>`;

  return `<div class="cashier">
    <header class="cs-head">
      <div><small>${moneySheet ? title.textContent : 'Card Room'}</small><h2>${moneySheet ? 'Your money' : 'Settings'}</h2></div>
      <button type="button" class="cs-close" data-close aria-label="Close">✕</button>
    </header>
    <div class="cs-body">
      ${moneySheet ? money + (hasBots ? bots : '') + reset : app}
    </div>
    <footer class="cs-foot"><button type="button" class="b b-raise big" data-close>Done</button></footer>
  </div>`;
}
// Player name lives where multiplayer reads it (a second tab keeps its own, see Ident in net.js).
const nameStore = () => (typeof Ident !== 'undefined' ? Ident.store : localStorage);
const getName = () => (nameStore().getItem('cardroom.name') || '').trim();
let nameMsg = '';
function openSettings(money = false) { moneySheet = money === true; dlg.setAttribute('aria-label', moneySheet ? 'Your money' : 'Settings'); dlg.classList.toggle('money', moneySheet); nameMsg = ''; dlg.innerHTML = settingsHTML(); if (!dlg.open) { dlg.showModal(); const current = view.querySelector('.arcade-dock [aria-current]'); const settings = $('#open-settings'); if (settings) { current?.removeAttribute('aria-current'); settings.setAttribute('aria-current','true'); dlg.addEventListener('close', () => { settings.removeAttribute('aria-current'); if (current?.isConnected) current.setAttribute('aria-current','true'); }, {once:true}); } } }
const num = id => { const v = +document.getElementById(id).value; return Number.isFinite(v) ? Math.min(Store.MAX, Math.max(0, Math.round(v))) : 0; };   // capped: a huge number must never reach the bank
dlg.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if ('close' in d) return dlg.close();
  if ('add' in d) { const n = d.add === 'custom' ? num('custom-add') : +d.add; if (n) { Store.addMoney(n); Sfx.chips(); bump = true; } }
  else if ('setbank' in d) { if (document.getElementById('set-bank').value !== '') Store.addMoney(num('set-bank') - Store.s.bank); }
  else if ('bot' in d) Store.setBotStack(+d.bot, num('bot' + d.bot));
  else if ('botcount' in d) Store.setBotCount(Store.s.botCount + +d.botcount);
  else if ('allbots' in d) { if (document.getElementById('all-bots').value !== '') { const n = num('all-bots'); Store.activeBots().forEach((_, i) => Store.setBotStack(i, n)); } }
  else if ('buyin' in d) { Store.s.botBuyIn = Math.max(10, num('buyin')); Store.changed(); }
  else if ('update' in d) { onUpdateClick(); return; }
  else if ('themeSet' in d) { applyTheme(d.themeSet); }
  else if ('sound' in d) { Sfx.toggle(); paintSound(); }
  else if ('savename' in d) {
    const v = document.getElementById('player-name').value.trim().slice(0, 16);
    if (!v) nameMsg = 'Enter a name first.';
    else { nameStore().setItem('cardroom.name', v); nameMsg = 'Saved ✓ — it applies the next time you join or create a room.'; }
  }
  else if ('reset' in d) { UI.ask(screen === 'poker' ? 'Reset your money and all computer players to defaults?' : 'Reset your money to the default?', 'Reset', true).then(ok => { if (ok) { Store.reset(); if (dlg.open) dlg.innerHTML = settingsHTML(); } }); return; }
  else return;
  if (dlg.open) { const y = dlg.querySelector('.cs-body')?.scrollTop || 0; dlg.innerHTML = settingsHTML(); dlg.querySelector('.cs-body').scrollTop = y; if (bump) dlg.querySelector('#cs-bal').classList.add('bump'); bump = false; }
});
let bump = false;
// Enter in a field presses its button
dlg.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.cs-group input')) { e.preventDefault(); e.target.parentElement.querySelector('button').click(); } });

/* ---------- light-dismiss fallback for browsers without <dialog closedby> ---------- */
function lightDismiss(d) {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  d.addEventListener('click', e => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    const inside = r.top <= e.clientY && e.clientY <= r.bottom && r.left <= e.clientX && e.clientX <= r.right;
    if (!inside) d.close();
  });
}
lightDismiss(dlg);

/* ---------- sound toggle ---------- */
const soundBtn = $('#sound');
const SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9z"/>';
function paintSound() {
  soundBtn.innerHTML = SPK + (Sfx.enabled()
    ? '<path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
    : '<path d="M16.5 9.5l5 5m0-5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>');
  soundBtn.setAttribute('aria-pressed', String(Sfx.enabled()));
  soundBtn.setAttribute('aria-label', 'Sound effects');
  soundBtn.title = Sfx.enabled() ? 'Sound on' : 'Sound off';
}
/* ---------- game menu: one header button for pause, setup / quit and, online, the room ---------- */
const gameBtn = $('#game-menu'), gameDlg = document.createElement('dialog');
gameDlg.id = 'game-menu-dlg'; gameDlg.className = 'ask'; gameDlg.setAttribute('closedby', 'any'); document.body.appendChild(gameDlg); lightDismiss(gameDlg);
// These wait while any dialog is open (their hold()), Tambola through pause(): opening the menu is the pause button.
const PAUSES = ['airhockey', 'foosball', 'mafia', 'tambola'];
const soloGame = () => (typeof BOARD_GAMES === 'undefined' ? null : BOARD_GAMES[screen]);
function menuItems() {
  if (screen === 'mp') return MP.menu();
  const G = soloGame(); if (!G?.game) return null;
  return [['quit', G.game.st.over ? 'Change setup' : 'Setup / quit', G.game.st.over ? '' : 'Your game is saved']];
}
function drawGameMenu() {
  const items = menuItems(); if (!items) return false;
  const paused = canPause(), on = Sfx.enabled(), b = (attr, label, small, cls = 'b-ghost') => `<button type="button" class="b ${cls}" ${attr}>${label}${small ? `<small>${small}</small>` : ''}</button>`;
  gameDlg.setAttribute('aria-label', paused ? 'Game paused' : 'Game menu');
  gameDlg.innerHTML = `<div class="set"><h2>${paused ? 'Paused' : 'Menu'}</h2><div class="gm-list">${b('data-gm="close"', paused ? 'Resume' : (screen === 'mp' ? MP.over() : soloGame().game.st.over) ? 'Close' : 'Keep playing', '', 'b-raise')}
    ${items.map(([c, l, s, k]) => b(`data-gm="act" data-c="${c}"`, l, s, k === 'danger' ? 'b-fold' : undefined)).join('')}
    ${b('data-gm="sound"', on ? 'Sound: on' : 'Sound: off', '', 'b-ghost gm-sound')}
    ${b('data-gm="settings"', 'Settings', '', 'b-ghost gm-settings')}</div></div>`;
  return true;
}
const canPause = () => PAUSES.includes(screen) && !!soloGame()?.game && !soloGame().game.st.over;
gameBtn.onclick = () => { if (!drawGameMenu()) return; soloGame()?.pause?.(true); gameDlg.showModal(); };
gameDlg.addEventListener('close', () => soloGame()?.pause?.(false));
gameDlg.addEventListener('click', e => {
  const b = e.target.closest('[data-gm]'); if (!b) return;
  const k = b.dataset.gm;
  if (k === 'sound') { Sfx.toggle(); paintSound(); drawGameMenu(); gameDlg.querySelector('.gm-sound')?.focus(); return; }
  gameDlg.close();
  if (k === 'settings') return openSettings();
  if (k === 'act') { if (screen === 'mp') MP.click(e); else soloGame()?.leave(); }
});
let gmDue = false, gmIcon = '';
function syncGameMenu() {
  gmDue = false;
  const show = !!menuItems(), icon = canPause() ? 'pause' : 'menu';
  if (gameBtn.hidden === show) { gameBtn.hidden = !show; document.body.classList.toggle('has-game-menu', show); }
  if (!show && gameDlg.open) gameDlg.close();
  if (icon === gmIcon) return; gmIcon = icon;
  gameBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon === 'pause' ? 'M8.5 6v12M15.5 6v12' : 'M5 7h14M5 12h14M5 17h14'}" fill="none" stroke="currentColor" stroke-width="${icon === 'pause' ? 3.4 : 2.4}" stroke-linecap="round"/></svg>`;
  gameBtn.title = icon === 'pause' ? 'Pause' : 'Menu'; gameBtn.setAttribute('aria-label', icon === 'pause' ? 'Pause, setup and quit' : 'Game menu');
}
new MutationObserver(() => { if (!gmDue) { gmDue = true; setTimeout(syncGameMenu, 0); } }).observe(view, { childList: true, subtree: true });
soundBtn.onclick = () => { Sfx.toggle(); paintSound(); };
paintSound();

/* ---------- app updates ---------- */
// The deploy stamps sw.js with a fresh VERSION. Compare what this page loaded with what the server has now;
// installed (home-screen) apps can stay open for days, so we re-check on focus and every 15 minutes.
let runningVer = '', updateAvailable = false, updateBusy = false, updateMsg = '';
const esc = UI.esc;
const shortVer = v => (v || '').replace(/^cardroom-/, '') || 'dev';
async function fetchVer() {
  try {
    const r = await fetch('sw.js?v=' + Date.now(), { cache: 'no-store' });
    const m = r.ok && /const VERSION = '([^']*)'/.exec(await r.text());
    return m ? m[1] : '';
  } catch { return ''; }   // offline: say nothing
}
function paintUpdate() {
  window.dispatchEvent(new Event('cr-update'));
  $('#gear').classList.toggle('has-update', updateAvailable);
  $('#gear').setAttribute('aria-label', updateAvailable ? 'Settings — update available' : 'Settings');
  if (dlg.open) { const y = dlg.querySelector('.cs-body')?.scrollTop || 0; dlg.innerHTML = settingsHTML(); const b = dlg.querySelector('.cs-body'); if (b) b.scrollTop = y; }
}
async function checkUpdate() {
  const v = await fetchVer();
  if (!v) return false;
  if (!runningVer) runningVer = v;
  if (v !== runningVer && !updateAvailable) { updateAvailable = true; paintUpdate(); }
  return true;
}
async function onUpdateClick() {
  if (updateBusy) return;
  if (!updateAvailable) {
    updateBusy = true; updateMsg = ''; paintUpdate();
    const ok = await checkUpdate();
    updateBusy = false;
    if (!updateAvailable) updateMsg = ok ? 'You’re on the latest version ✓' : 'Couldn’t check — are you online?';
    return paintUpdate();
  }
  if (MP.inRoom() && !await UI.ask(MP.updateNote(), 'Update')) return;
  updateBusy = true; paintUpdate();
  if (MP.inRoom()) await MP.prepareUpdate();
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update().catch(() => {});
    for (const k of await caches.keys()) await caches.delete(k);   // drop the offline copy so nothing stale is served
  } catch {}
  location.reload();
}
window.CardUpdate = { available: () => updateAvailable, run: () => onUpdateClick() };
fetchVer().then(v => { runningVer = v; checkUpdate(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
setInterval(checkUpdate, 15 * 60 * 1000);

/* ---------- misc ---------- */
const showBank = () => { const n = +Store.s.bank || 0; $('#bank').textContent = n >= 1e6 ? new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString('en-US'); };   // millions and up are abbreviated so the header never overflows
Store.onBank(showBank);
showBank();
$('#gear').onclick = openSettings;
$('#money').onclick = () => openSettings(true);
back.onclick = () => { location.hash = ''; };
window.addEventListener('hashchange', route);

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; showInstallHint(); });
function showInstallHint() {
  const h = $('#install-hint'); if (!h) return;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) { h.textContent = ''; return; }
  if (deferredInstall) {
    h.innerHTML = '<button class="btn primary" id="install">Install app</button>';
    $('#install').onclick = async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; showInstallHint(); };
  } else if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
    h.textContent = 'To install: tap Share, then “Add to Home Screen”.';
  } else {
    h.textContent = 'To install: use your browser menu → “Install app” / “Add to Home screen”.';
  }
}

if ('serviceWorker' in navigator) {
  // When a new version takes over (after a deploy), reload once so the new files show up immediately.
  // Skip it on the very first install, and never while a multiplayer room is active.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    if (MP.inRoom()) { updateAvailable = true; paintUpdate(); return; }   // don't kick people out mid-game; the red dot lets them update later
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then(reg => {
      reg.update().catch(() => {});
      // Check for updates whenever the app comes back to the foreground (installed apps stay open for days).
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    })
    .catch(() => {});
}
route();

/* ---------- How to play ---------- */
const li = arr => `<ul class="how">${arr.map(t => `<li>${t}</li>`).join('')}</ul>`;
const hands5 = (cs) => `<span class="hand5">${cs.map(([r, s]) => UI.card({ r, s }, null, 'sm')).join('')}</span>`;
const pokerRanks = () => [
  ['Royal flush', 'A–K–Q–J–10, all the same suit', [[14, '♠'], [13, '♠'], [12, '♠'], [11, '♠'], [10, '♠']]],
  ['Straight flush', 'Five in a row, all the same suit', [[9, '♥'], [8, '♥'], [7, '♥'], [6, '♥'], [5, '♥']]],
  ['Four of a kind', 'Four cards of the same rank', [[13, '♠'], [13, '♥'], [13, '♦'], [13, '♣'], [2, '♠']]],
  ['Full house', 'Three of a kind + a pair', [[12, '♠'], [12, '♥'], [12, '♦'], [7, '♣'], [7, '♠']]],
  ['Flush', 'Any five cards of one suit', [[14, '♦'], [10, '♦'], [8, '♦'], [5, '♦'], [3, '♦']]],
  ['Straight', 'Five in a row, mixed suits (A can be high or low)', [[10, '♣'], [9, '♥'], [8, '♠'], [7, '♦'], [6, '♣']]],
  ['Three of a kind', 'Three cards of the same rank', [[9, '♠'], [9, '♥'], [9, '♦'], [13, '♣'], [4, '♠']]],
  ['Two pair', 'Two different pairs', [[11, '♠'], [11, '♥'], [5, '♦'], [5, '♣'], [14, '♠']]],
  ['Pair', 'Two cards of the same rank', [[10, '♠'], [10, '♦'], [14, '♥'], [8, '♣'], [3, '♠']]],
  ['High card', 'None of the above — highest card plays', [[14, '♠'], [11, '♥'], [8, '♦'], [6, '♣'], [3, '♠']]]
].map(([n, d, c], i) => `<div class="rk"><b class="n">${i + 1}</b><div class="t"><b>${n}</b><small>${d}</small></div>${hands5(c)}</div>`).join('');
const RULES = {
  poker: ['Poker', () => `${li([
    'You get <b>2 private cards</b>. Five shared cards are dealt in stages: <b>flop</b> (3), <b>turn</b> (1), <b>river</b> (1).',
    'Each round you can <b>fold</b>, <b>check</b>/<b>call</b> or <b>bet/raise</b>. All-in puts every chip in.',
    'Your hand is the <b>best 5 cards out of your 2 + the 5 shared</b>. Best hand at showdown — or the last player left — wins the pot.',
    '<b>Blinds</b> are small forced bets the two players after the dealer put in before cards are dealt. They give everyone something to play for.',
    'Ties split the pot. Suits never break ties.'])}
    <h4>Hand ranking — best to worst</h4><div class="ranks">${pokerRanks()}</div>`],
  blackjack: ['Blackjack', () => li([
    'Beat the dealer by getting closer to <b>21</b> without going over (bust).',
    'Cards: 2–10 face value · J, Q, K = 10 · Ace = 1 or 11.',
    '<b>Hit</b> takes a card, <b>Stand</b> stops, <b>Double</b> doubles your bet for exactly one more card.',
    'A two-card 21 is <b>Blackjack</b> and pays <b>3 to 2</b>. A win pays 1 to 1; a tie returns your bet.',
    'The dealer must draw to 16 and stands on 17.',
    'Side bet <b>Perfect Pairs</b>, on your first two cards: any pair pays <b>5 to 1</b>, a pair of the same colour <b>12 to 1</b>, two identical cards <b>25 to 1</b>.',
    'Side bet <b>21+3</b>, on your two cards and the dealer’s open card: flush <b>5 to 1</b>, straight <b>10 to 1</b>, three of a kind <b>30 to 1</b>, straight flush <b>40 to 1</b>, three of a kind in one suit <b>100 to 1</b>.'])],
  ludo: ['Ludo', () => li([
    'Roll a <b>6</b> to bring a token out of your yard onto the start square.',
    'Move a token by the number rolled. A <b>6</b> gives you another roll.',
    'Landing on another player’s token <b>captures</b> it and sends it back to their yard — except on a <b>safe star</b> square.',
    'You need the exact number to reach the home triangle.',
    'First player to bring <b>all four tokens home</b> wins.',
    '<b>Teams</b> is <b>Red and Yellow</b> against <b>Green and Blue</b>: two players with two colours each, or four players, 2 against 2. The colours still take turns clockwise. Colours on the same side never capture each other and may share a square.',
    'In Teams, when a colour is all home its turns move the other colour of its side. The first side to bring <b>all 8 tokens home</b> wins.',
    '<b>Pass &amp; play</b>: 2 to 4 people can share one phone. The game says whose turn it is.'])],
  megaludo: ['Mega Ludo', () => li([
    'Ludo for <b>2 to 8 players</b>. The board has one arm for every player, so with 5 to 8 players it grows from a square into a bigger, many-sided board.',
    'Roll a <b>6</b> to bring a token out of your yard onto your start square. Move a token by the number rolled.',
    'A <b>6</b>, a <b>capture</b> or getting a token <b>home</b> gives you another roll. Three 6s in a row lose your turn.',
    'Landing on another player’s token <b>captures</b> it and sends it back to their yard — except on a <b>safe</b> square (start squares and ★).',
    'You need the exact number to reach the centre. Keep playing until everyone but one player is home — the order they finish is the ranking.',
    'With 2, 4, 6 or 8 players you can play <b>Teams</b>. Partners sit <b>opposite each other</b>, never capture each other and may share a square. With two players, each has <b>two colours</b>.',
    'In Teams, a player whose own tokens are all home rolls for their <b>partner’s tokens</b>. The first side with <b>all its tokens home</b> wins, and the others are placed by how many they have home.'])],
  business: ['Business', () => li([
    'Roll the dice and move. Land on an unowned city or utility to <b>buy it</b>; otherwise it can’t be bought by others.',
    'When you land on someone’s property you pay <b>rent</b>. Own every city of a colour to charge more and <b>build houses</b> (4 houses = a hotel).',
    'Passing <b>Start</b> pays your salary. <b>Chance</b> and <b>Community Chest</b> cards can pay or cost you money. Tax squares and the Club cost money.',
    '<b>Jail</b>: you pay a fine and miss a turn. Three doubles in a row sends you to jail.',
    'You can <b>mortgage</b> property for cash and <b>trade</b> properties and money with other players.',
    'If you can’t pay, you’re bankrupt. Last player standing — or the richest when the rounds end — wins.'])],
  catan: ['Settlers', () => li([
    'Place settlements and roads on the island. Each hex has a number; when that number is rolled, adjacent buildings collect that resource.',
    'Spend resources to build <b>roads, settlements (1 point), cities (2 points)</b> or buy development cards.',
    'Trade with other players, with the bank (4:1) or through harbours (3:1 / 2:1).',
    'A <b>7</b> moves the robber and makes players with more than 7 cards discard half.',
    '<b>Longest Road</b> and <b>Largest Army</b> are worth 2 points each. First to <b>10 victory points</b> wins.'])],
  tambola: ['Tambola', () => li([
    'Each player has a ticket of 15 numbers (from 1–90). Numbers are called one at a time.',
    'Tap a number on your ticket when it is called.',
    'Claim a prize as soon as you complete it: <b>Early Five</b> (the first five numbers called that are on your ticket), <b>Top/Middle/Bottom line</b>, <b>Full House</b> (all 15).',
    'A wrong claim (a “bogus” claim) is rejected and you are out of that prize, so check before you tap. Each prize is won once — the first correct claim wins.'])],
  rummy: ['Rummy', () => li([
    'Each player gets 13 cards. On your turn <b>draw</b> one card (stock or discard pile), then <b>discard</b> one.',
    'Group cards into <b>sets</b> (same rank, different suits) and <b>runs</b> (same suit, in order). Jokers and the wild-joker rank can fill gaps.',
    'You need at least <b>one pure run</b> (no joker) and one more run before a hand is valid.',
    'Declare when every card is grouped. Everyone else scores points for ungrouped cards (face cards and Aces = 10). <b>Lowest total wins.</b>',
    '<b>Drop</b> lets you leave a deal early: it costs <b>20</b> points if you drop before drawing, or <b>40</b> after you have drawn.'])],
  carrom: ['Carrom', () => li([
    'Place the striker on your baseline, aim, and flick to pocket your coins (white or black).',
    'Pocket one of your coins to <b>keep your turn</b>. Pocketing the other side’s coin gives it to them.',
    'The <b>queen</b> must be pocketed and then <b>covered</b> by pocketing one of your own coins on the same turn.',
    'Pocketing the striker is a foul — you return a coin.',
    'First to clear all their coins (after covering the queen) wins the board.'])],
  foosball: ['Foosball', () => li([
    'Table football: each side has four rods — goalkeeper, 2 defenders, 5 midfielders and 3 attackers. Get the ball into the other goal.',
    '<b>Drag</b> left and right to slide your players. <b>Tap</b>, or <b>flick forward</b>, to kick with the row nearest the ball. A second finger kicks at once.',
    'Prefer buttons? Tap <b>Use joystick</b>: your players follow the stick under one thumb; press <b>Kick</b> with the other. On its side, the phone gives you an up-and-down stick.',
    'Hit the ball off-centre to send it at an angle. Your own players lift their feet when your shot comes from behind them.',
    'On a computer: move the mouse or use the arrow keys, and click or press Space to kick.',
    'With four players, one partner has the goalkeeper and defence, the other the midfield and attack.',
    'After a goal the ball rolls to the side that let it in. A ball that stays with one row for 10 seconds is dropped in again. First to the goal target wins.'])],
  lastcard: ['Last Card', () => li([
    'Everyone starts with 7 cards. Play a card that matches the top card’s <b>colour, number or symbol</b>, or play a wild and choose the colour.',
    'Can’t or don’t want to play? <b>Draw one card</b>. If it fits you may play it at once.',
    '<b>Skip</b>: the next player misses a turn. <b>Reverse</b>: play goes the other way (with two players it works like a Skip). <b>Draw Two</b>: the next player draws two and misses a turn.',
    '<b>Wild Draw Four</b>: choose the colour, and the next player draws four and misses a turn. You may only play it honestly when you have <b>no card of the colour in play</b>. The next player can <b>challenge</b>: if you did have one, you draw the four; if not, they draw six.',
    'About to have one card left? Tap <b>Last card!</b> before or right after you play. If somebody taps <b>Catch</b> first, you draw two.',
    'First to run out of cards wins the round and scores what the others still hold: numbers at face value, Skip / Reverse / Draw Two 20 each, wilds 50 each.',
    'House rules the host can switch on: <b>stacking</b> (answer a Draw Two with a Draw Two, or a Draw Four with a Draw Four, and pass on the total) and <b>draw until you can play</b>.'])],
  pool: ['8-Ball Pool', () => li([
    'Pot all seven of your balls — <b>solids</b> (1–7) or <b>stripes</b> (9–15) — and then the <b>8</b>. Nobody has to call a pocket.',
    '<b>Drag</b> on the table to turn the aim, or tap where you want to aim. <b>Fine aim</b> makes tiny changes. Then <b>pull the power bar down</b> and let go to shoot; push it back up to cancel.',
    'The circle shows where the white ball will be when it hits. The yellow line is where that ball goes. A red cross means you may not hit that ball first.',
    '<b>Spin:</b> hit the white ball high to make it follow on, low to pull it back, or to one side to change how it comes off a cushion.',
    '<b>Break:</b> put the white ball anywhere behind the line. Balls potted on the break stay down, but the table is still open. If the 8 goes in on the break it is put back on its spot and that is no win or loss.',
    '<b>Open table:</b> hit any ball first except the 8. The first ball potted without a foul decides who has solids and who has stripes.',
    'Pot one of your own balls to <b>keep your turn</b>. Potting only the other side’s ball ends it.',
    '<b>Fouls:</b> the white ball goes in, you miss everything, you hit a wrong ball first, or nothing is potted and no ball reaches a cushion after the hit. The other side then puts the white ball <b>anywhere</b> on the table.',
    '<b>The 8:</b> pot it after your last ball to win. Pot it too early, in the same shot as your last ball, or on a foul, and you lose.',
    'With four players it is two pairs. Everyone shoots in turn, and partners share the same balls.',
    'On a computer: ← → aim, ↑ ↓ set the power, Enter shoots, and Shift with the arrows moves the white ball when you have it in hand.'])],
  mafia: ['Mafia', () => li([
    'Everyone gets a <b>secret role</b>. Hold the card to see yours; let go and it hides. The <b>Mafia</b> know each other. The town does not know who they are.',
    '<b>Night:</b> everyone taps a player, so nobody can tell who has a power. The Mafia choose who to remove, the <b>Doctor</b> protects one player (never the same one twice in a row), and the <b>Detective</b> learns if one player is Mafia. A Villager’s tap does nothing.',
    '<b>Day:</b> the phones say who is gone. Talk it over, then vote. The player with the most votes goes. On a <b>tie</b>, or if skipping gets at least as many votes, nobody goes.',
    '<b>Town</b> wins when every Mafia member is gone. <b>Mafia</b> wins when they are at least half of those left. The optional <b>Jester</b> wins alone by being voted out by day, even on day 1. Being removed at night does not count.',
    'Once you are out you can watch but not act. You see only what the town sees, so please don’t give anything away. Online, microphones are off at night and for players who are out.',
    'If the Mafia don’t choose in time, chance chooses for them. If the Doctor or Detective don’t, nothing happens.'])],
  sequence: ['Sequence', () => li([
    'Play a card from your hand and put your chip on a matching space on the board. Draw a new card.',
    'Make <b>five chips in a row</b> (across, down or diagonal) for a <b>sequence</b>. The four corners count as free chips for everyone.',
    '<b>Two-eyed Jacks</b> (♦ ♣, the Jacks showing two eyes) are wild: place a chip on any empty space. <b>One-eyed Jacks</b> (♠ ♥) remove another team’s chip, unless it is in a finished sequence.',
    'A <b>dead card</b> is one whose two spaces on the board are both covered. You can swap it for a new card, once per turn.',
    'Teams play opposite each other. First side to the target number of sequences wins.'])],
  airhockey: ['Air Hockey', () => li([
    'Drag your mallet to hit the puck into the goal at the other end. You can’t cross the middle line.',
    'You have <b>7 seconds</b> to send the puck back. After that it goes to the other side.',
    'After a goal, the side that let it in gets the puck.',
    'With four players it is 2 against 2: partners guard the <b>left</b> and <b>right</b> halves of their end.',
    'First side to the chosen number of goals wins.'])]
};
const helpDlg = document.createElement('dialog');
helpDlg.id = 'help-dlg'; helpDlg.setAttribute('closedby', 'any'); helpDlg.setAttribute('aria-label', 'Rules');
document.body.appendChild(helpDlg);
helpDlg.addEventListener('click', e => { if (e.target.closest('[data-close]')) helpDlg.close(); });
function showRules(k, first) {
  const r = RULES[k];
  helpDlg.innerHTML = `<div class="set help"><h2>${first && r ? `How to play ${esc(r[0])}` : 'Rules'}</h2>${r ? `${first ? '' : `<h3>${esc(r[0])}</h3>`}${r[1]()}`
    : `<p class="how-p">Create or join a room, then the host picks a game. Tap Rules again once a game is chosen to read how it works.</p>`}
    <div class="row end">${first ? '<button type="button" class="btn" data-close>Skip</button>' : ''}<button type="button" class="btn primary" data-close>${first ? 'Got it, let’s play' : 'Got it'}</button></div></div>`;
  helpDlg.showModal();
}
// Game log: the header button opens a dropdown with the current game's history.
const BOARD_GAMES = { ludo: Ludo, megaludo: MegaLudo, business: Business, catan: Catan, tambola: Tambola, rummy: Rummy, carrom: Carrom, sequence: Sequence, airhockey: AirHockey, foosball: Foosball, lastcard: LastCard, pool: Pool, mafia: Mafia };
BuyIns.init($('#buyins'), () => screen === 'mp' ? MP.buyins() : null);
GameLog.init($('#log'), () => {
  if (screen === 'poker') return Poker.log();
  if (screen === 'blackjack') return Blackjack.log();
  if (screen === 'mp') return MP.gameLog();
  const g = BOARD_GAMES[screen]?.game;
  return g ? (g.st.log || (g.st.log = [])) : null;
});
$('#help').onclick = () => showRules(screen === 'mp' ? (MP.gameKind && MP.gameKind()) : screen, false);
// In a multiplayer room, show a game's rules the first time it starts for you (remembered per game on this device).
window.showRulesOnce = k => {
  if (!RULES[k]) return;
  let seen = []; try { seen = JSON.parse(localStorage.getItem('cardroom.rulesSeen') || '[]'); } catch {}
  if (!Array.isArray(seen)) seen = [];
  if (seen.includes(k)) return;
  try { localStorage.setItem('cardroom.rulesSeen', JSON.stringify([...seen, k])); } catch {}
  showRules(k, true);
};
