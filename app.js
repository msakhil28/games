const $ = s => document.querySelector(s);

// Real screen height. Installed iOS apps keep a stale 100% height after rotating (the black strip),
// so measure it ourselves and re-measure on every resize / rotation.
(() => {
  const setH = () => document.documentElement.style.setProperty('--app-h', window.innerHeight + 'px');
  setH();
  addEventListener('resize', setH);
  addEventListener('orientationchange', () => [50, 200, 500, 900].forEach(t => setTimeout(setH, t)));
  window.screen.orientation?.addEventListener?.('change', () => [50, 200, 500].forEach(t => setTimeout(setH, t)));
  document.addEventListener('visibilitychange', setH);
})();
const view = $('#view'), title = $('#title'), back = $('#back'), dlg = $('#settings');
let screen = null;

function route() {
  let name = location.hash.slice(1), joinCode = '';
  if (name.startsWith('join/')) { joinCode = name.slice(5); name = 'mp'; history.replaceState(null, '', '#mp'); }
  if (screen === 'poker') Poker.unmount();
  if (screen === 'blackjack') Blackjack.unmount();
  if (screen === 'mp') MP.unmount();
  if (screen === 'ludo') Ludo.unmount();
  if (screen === 'business') Business.unmount();
  if (screen === 'catan') Catan.unmount();
  if (screen === 'tambola') Tambola.unmount();
  if (screen === 'rummy') Rummy.unmount();
  if (screen === 'carrom') Carrom.unmount();
  if (screen === 'sequence') Sequence.unmount();
  screen = ['poker', 'blackjack', 'mp', 'ludo', 'business', 'catan', 'tambola', 'rummy', 'carrom', 'sequence'].includes(name) ? name : 'menu';
  back.hidden = screen === 'menu';
  $('#help').hidden = screen === 'menu';
  $('.bank').hidden = ['mp', 'ludo', 'business', 'catan', 'tambola', 'rummy', 'carrom', 'sequence'].includes(screen);
  if (screen === 'menu') {
    title.textContent = '';
    view.className = 'menu';
    const C = (r, s) => UI.card({ r, s }, null, 'lg');
    view.innerHTML = `
      <section class="hero">
        <div class="fan">${C(14, '♠')}${C(13, '♥')}${C(12, '♣')}${C(11, '♦')}</div>
        <h2 class="wordmark">Card Room</h2>
        <p class="tagline">Casino night, in your pocket</p>
      </section>
      <nav class="tiles">
        ${MP.inRoom()
          ? `<a class="tile t-live" href="#mp"><div class="art"><span class="live-dot"></span></div><div class="txt"><b>Back to room ${MP.code()}</b><small>Your friends are waiting</small></div><span class="go">›</span></a>`
          : `<a class="tile t-friends" href="#mp"><div class="art">${UI.chipStack(600, 'art')}</div><div class="txt"><b>Play with friends</b><small>Private table · join from any phone</small></div><span class="go">›</span></a>`}
        <a class="tile t-poker" href="#poker">
          <div class="art">${UI.card({ r: 14, s: '♠' }, null, 'sm')}${UI.card({ r: 14, s: '♥' }, null, 'sm')}</div>
          <div class="txt"><b>Texas Hold’em</b><small>Up to 6 sharp opponents</small></div><span class="go">›</span></a>
        <a class="tile t-bj" href="#blackjack">
          <div class="art">${UI.card({ r: 14, s: '♣' }, null, 'sm')}${UI.card({ r: 13, s: '♦' }, null, 'sm')}</div>
          <div class="txt"><b>Blackjack</b><small>Beat the dealer · pays 3 to 2</small></div><span class="go">›</span></a>
        <a class="tile t-ludo" href="#ludo">
          <div class="art"><span class="token t-red static"></span><span class="token t-green static"></span><span class="token t-yellow static"></span><span class="token t-blue static"></span></div>
          <div class="txt"><b>Ludo</b><small>Indian rules · online with friends or vs computer</small></div><span class="go">›</span></a>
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
      </nav>
      <button class="b b-ghost wide" id="open-settings">Cashier · add money & settings</button>
      <p class="hint" id="install-hint"></p>`;
    $('#open-settings').onclick = openSettings;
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
  } else if (screen === 'ludo') {
    title.textContent = 'Ludo';
    view.className = 'ludo-view';
    Ludo.mount(view);
  } else if (screen === 'mp') {
    view.className = 'mp';
    MP.mount(view, { code: joinCode });
  } else {
    title.textContent = screen === 'poker' ? 'Hold’em' : 'Blackjack';
    view.className = screen;
    (screen === 'poker' ? Poker : Blackjack).mount(view);
  }
}

/* ---------- settings ---------- */
function settingsHTML() {
  const s = Store.s, fmt = Store.fmt;
  const group = (id, value, placeholder, btn, data, primary) => `<div class="cs-group">
      <span class="cs-cur">$</span><input id="${id}" type="number" inputmode="numeric" min="0" ${value !== '' ? `value="${value}"` : ''} placeholder="${placeholder}">
      <button type="button" class="cs-go${primary ? ' primary' : ''}" ${data}>${btn}</button></div>`;
  const sec = (title, sub) => `<h3 class="cs-sec"><span>${title}</span><small>${sub}</small></h3>`;

  // GAME section: only what the current screen really uses. Money is shared by single-player Poker and Blackjack;
  // computer opponents are Poker-only. Other games (Ludo, Settlers, Rummy…) choose their options on their own setup
  // screens, so they get no game section here.
  const hasMoney = ['poker', 'blackjack', 'menu'].includes(screen), hasBots = ['poker', 'menu'].includes(screen);
  const gameHead = { poker: ['Poker', 'This game'], blackjack: ['Blackjack', 'This game'], menu: ['Poker & Blackjack', 'Single player, vs computer'] }[screen];
  const money = `<section class="cs-card">
        <div class="cs-balance"><i class="chip c1000"></i><div><small>Your balance</small><b id="cs-bal">${fmt(s.bank)}</b></div></div>
        <div class="cs-quick">${[100, 500, 1000, 5000].map(n => `<button type="button" data-add="${n}"><i class="chip c${n === 5000 ? 1000 : n}"></i>+${n >= 1000 ? n / 1000 + 'K' : n}</button>`).join('')}</div>
        <label class="cs-field"><span>Add amount</span>${group('custom-add', '', 'e.g. 2500', 'Add', 'data-add="custom"', true)}</label>
        <label class="cs-field"><span>Set balance to</span>${group('set-bank', '', 'exact amount', 'Set', 'data-setbank')}</label>
      </section>`;
  const bots = `<section class="cs-card">
        <div class="cs-title"><div><h3>Poker opponents</h3><small>Computer players at your table</small></div>
          <span class="cs-step"><button type="button" data-botcount="-1" ${s.botCount <= 1 ? 'disabled' : ''} aria-label="Fewer">−</button><b>${s.botCount}</b><button type="button" data-botcount="1" ${s.botCount >= 6 ? 'disabled' : ''} aria-label="More">+</button></span></div>
        <ul class="cs-bots">${Store.activeBots().map((b, i) => `<li>${UI.avatar(b.name, b.name + 's' + (i + 1), true)}<span class="cs-name">${b.name}<small>${fmt(b.stack)}</small></span>
          ${group('bot' + i, b.stack, '0', 'Set', `data-bot="${i}"`)}</li>`).join('')}</ul>
        <label class="cs-field"><span>Give every opponent</span>${group('all-bots', '', 'chips each', 'Apply', 'data-allbots')}</label>
        <label class="cs-field"><span>Re-buy when broke</span>${group('buyin', s.botBuyIn, '1000', 'Save', 'data-buyin')}</label>
      </section>`;
  const reset = `<section class="cs-card cs-danger">
        <div><b>${hasBots ? 'Reset money &amp; opponents' : 'Reset money'}</b><small>${hasBots ? 'Balance and computer players back to defaults' : 'Balance back to the default'}</small></div>
        <button type="button" class="cs-reset" data-reset>Reset</button>
      </section>`;
  const game = hasMoney ? `${sec(gameHead[0], gameHead[1])}${money}${hasBots ? bots : ''}${reset}` : '';

  // APP section: applies everywhere, whichever game is open.
  const inGame = ['poker', 'blackjack'].includes(screen);   // that game's settings first; on the menu, app settings first
  const on = Sfx.enabled();
  const app = `${sec('App', 'All games')}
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
      <div><small>${inGame ? gameHead[0] : screen === 'menu' ? 'Card Room' : title.textContent}</small><h2>Settings</h2></div>
      <button type="button" class="cs-close" data-close aria-label="Close">✕</button>
    </header>
    <div class="cs-body">
      ${inGame ? game + app : app + game}
    </div>
    <footer class="cs-foot"><button type="button" class="b b-raise big" data-close>Done</button></footer>
  </div>`;
}
// Player name lives where multiplayer reads it (test mode keeps it per tab, like mp.js does).
const nameStore = () => (typeof Net !== 'undefined' && Net.local) ? sessionStorage : localStorage;
const getName = () => (nameStore().getItem('cardroom.name') || '').trim();
let nameMsg = '';
function openSettings() { nameMsg = ''; dlg.innerHTML = settingsHTML(); if (!dlg.open) dlg.showModal(); }
const num = id => Math.max(0, Math.round(+document.getElementById(id).value || 0));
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
  else if ('sound' in d) { Sfx.toggle(); paintSound(); }
  else if ('savename' in d) {
    const v = document.getElementById('player-name').value.trim().slice(0, 16);
    if (!v) nameMsg = 'Enter a name first.';
    else { nameStore().setItem('cardroom.name', v); nameMsg = 'Saved ✓ — it applies the next time you join or create a room.'; }
  }
  else if ('reset' in d) { UI.ask('Reset your money and all computer players to defaults?', 'Reset', true).then(ok => { if (ok) { Store.reset(); if (dlg.open) dlg.innerHTML = settingsHTML(); } }); return; }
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
}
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
Store.onBank(() => { $('#bank').textContent = Store.s.bank.toLocaleString('en-US'); });
$('#bank').textContent = Store.s.bank.toLocaleString('en-US');
$('#gear').onclick = openSettings;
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
const RULES = {
  poker: ['Texas Hold’em', 'Everyone gets 2 private cards; 5 shared cards come out in three rounds (flop, turn, river). Bet, call, raise or fold each round. Best 5-card hand from your 7 wins the pot — or be the last player who hasn’t folded.'],
  blackjack: ['Blackjack', 'Get closer to 21 than the dealer without going over. Hit to take a card, Stand to stop, Double to double your bet for one more card. Blackjack pays 3 to 2; the dealer stands on 17.'],
  ludo: ['Ludo', 'Roll a 6 to bring a token out. Move tokens round the board by the dice; landing on an opponent captures them (unless on a safe star). A 6 gives another roll. First to bring all four tokens home wins.'],
  business: ['Business', 'Roll, move, and buy the cities you land on. Owning a whole colour group lets you build houses and charge more rent. Pay rent to owners, collect salary passing Start, and trade with others. Last player solvent — or richest when rounds end — wins.'],
  catan: ['Settlers', 'Build settlements, cities and roads on the island. Each roll pays out resources to nearby buildings. Trade with players, harbours and the bank. First to 10 victory points wins; Longest Road and Largest Army are worth 2 each.'],
  tambola: ['Tambola', 'Numbers 1–90 are called one by one. Tap a number on your ticket when it’s called. Claim a prize (Early Five, Lines, Full House…) as soon as you complete it — a wrong claim is rejected.'],
  rummy: ['Rummy', 'Make valid sets (same rank) and runs (same suit in order); you need at least one pure run (no joker). Draw one card, discard one, and declare when all cards are grouped. Others score points for ungrouped cards — lowest total wins.'],
  carrom: ['Carrom', 'Flick the striker to pocket your colour. Pocket the queen then cover it with one of your own. Pocket your colour again on the same turn to keep your go. Clear your coins first to win.'],
  sequence: ['Sequence', 'Play a card from your hand and put a chip on a matching space. Make a line of five chips (across, down or diagonal; corners count as free) to score a sequence. Two-eyed jacks are wild; one-eyed jacks remove an opponent’s chip. First side to the target sequences wins.']
};
const helpDlg = document.createElement('dialog');
helpDlg.id = 'help-dlg'; helpDlg.setAttribute('closedby', 'any'); helpDlg.setAttribute('aria-label', 'How to play');
document.body.appendChild(helpDlg);
helpDlg.addEventListener('click', e => { if (e.target.closest('[data-close]')) helpDlg.close(); });
$('#help').onclick = () => {
  const k = screen === 'mp' ? (MP.gameKind && MP.gameKind()) : screen, r = RULES[k];
  helpDlg.innerHTML = `<div class="set"><h2>How to play</h2>${r ? `<h3>${esc(r[0])}</h3><p class="how">${esc(r[1])}</p>`
    : `<p class="how">Create or join a room, then the host picks a game. Tap ? again in the room to see its rules.</p>`}
    <div class="row end"><button type="button" class="btn primary" data-close>Got it</button></div></div>`;
  helpDlg.showModal();
};
