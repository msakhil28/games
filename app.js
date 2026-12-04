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
const arcadeGames = {poker:'Texas Hold’em',blackjack:'Blackjack',ludo:'Ludo',business:'Business',catan:'Settlers',tambola:'Tambola',rummy:'Indian Rummy',carrom:'Carrom',sequence:'Sequence'};
function arcadeRead(key) { try { const v=JSON.parse(localStorage.getItem('cardroom.arcade.'+key)||'[]'); return Array.isArray(v)?[...new Set(v.filter(k=>Object.prototype.hasOwnProperty.call(arcadeGames,k)))]:[]; } catch { return []; } }
function arcadeWrite(key,v) { try { localStorage.setItem('cardroom.arcade.'+key,JSON.stringify(v)); } catch {} }
function arcadeDecorate() {
 const tiles=[...view.querySelectorAll('.tiles a.tile')];
 const shelf=document.createElement('section'); shelf.className='arcade-shelves'; shelf.setAttribute('aria-label','Your games');
 const refresh=()=>{
  shelf.replaceChildren();
  const last=arcadeRead('recent')[0];
  if(last){const a=document.createElement('a');a.className='arcade-resume';a.href='#'+last;const label=document.createElement('small');label.textContent='JUMP BACK IN';const name=document.createElement('strong');name.textContent=arcadeGames[last];const action=document.createElement('span');action.textContent='Open game ›';a.append(label,name,action);shelf.append(a);}
  for(const [key,label] of [['recent','Recently played'],['favorites','Favorites']]){
   const ids=arcadeRead(key); if(!ids.length)continue;
   const h=document.createElement('h3');h.textContent=label;shelf.append(h);
   const row=document.createElement('div');row.className='arcade-shelf-row';
   for(const id of ids.slice(0,6)){const a=document.createElement('a');a.href='#'+id;a.textContent=arcadeGames[id];row.append(a);}shelf.append(row);
  }
  shelf.hidden=!shelf.childElementCount;
 };
 for(const tile of tiles){const id=tile.getAttribute('href').slice(1);if(!Object.prototype.hasOwnProperty.call(arcadeGames,id))continue;
  const wrap=document.createElement('div');wrap.className='arcade-game-card';tile.before(wrap);wrap.append(tile);
  const b=document.createElement('button');b.type='button';b.className='arcade-favorite';b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-3-5.5 3 1-6.2L3 9.6l6.2-.9z"/></svg>';
  const paint=()=>{const on=arcadeRead('favorites').includes(id);b.setAttribute('aria-pressed',String(on));b.setAttribute('aria-label',(on?'Remove from favorites: ':'Add to favorites: ')+arcadeGames[id]);};paint();
  b.onclick=()=>{const ids=arcadeRead('favorites');arcadeWrite('favorites',ids.includes(id)?ids.filter(k=>k!==id):[...ids,id]);paint();refresh();};wrap.append(b);
 }
 view.querySelector('#library-heading').before(shelf);refresh();
 const search=document.createElement('input');search.type='search';search.className='arcade-search';search.placeholder='Find a game';search.setAttribute('aria-label','Search game library');const status=document.createElement('p');status.className='arcade-search-status';status.setAttribute('role','status');status.hidden=true;const library=view.querySelector('.tiles');library.before(search);library.after(status);
 search.addEventListener('input',()=>{const q=search.value.trim().toLowerCase();let count=0;for(const card of library.querySelectorAll('.arcade-game-card')){card.hidden=!card.textContent.toLowerCase().includes(q);if(!card.hidden)count++;}status.hidden=!q;status.textContent=count?count+' matching games':'No matching games';});
}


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
  if(Object.prototype.hasOwnProperty.call(arcadeGames,screen)) arcadeWrite('recent',[screen,...arcadeRead('recent').filter(k=>k!==screen)].slice(0,9));
  view.onscroll = null;
  view.scrollTop = 0;
  back.hidden = screen === 'menu';
  $('#help').hidden = screen === 'menu';
  $('.bank').hidden = ['mp', 'ludo', 'business', 'catan', 'tambola', 'rummy', 'carrom', 'sequence'].includes(screen);
  if (screen === 'menu') {
    title.textContent = 'Card Room';
    view.className = 'menu';
    const C = (r, s) => UI.card({ r, s }, null, 'lg');
    view.innerHTML = `
      <section class="hero">
        <div class="fan">${C(14, '♠')}${C(13, '♥')}${C(12, '♣')}${C(11, '♦')}</div>
        <div class="arcade-intro"><p class="arcade-kicker">YOUR PERSONAL ARCADE</p><h2 class="wordmark">Play your way.</h2><p class="tagline">Classic games. Great company.</p></div>
      </section>
      <h2 class="arcade-heading" id="library-heading">Game library</h2><nav class="tiles" aria-labelledby="library-heading">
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
      <nav class="arcade-dock" aria-label="Arcade shortcuts"><button type="button" id="arcade-home" aria-current="true"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10h-6v-7H9v7H3z"/></svg><span>Home</span></button><button type="button" id="arcade-library"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg><span>Library</span></button><a href="#mp"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M2 20v-2a7 7 0 0 1 14 0v2M17 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 5"/></svg><span>Friends</span></a><button type="button" id="open-settings"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M10 2h4l.6 3.1 1.9 1.1 3-1 2 3.5-2.4 2.1v2.4l2.4 2.1-2 3.5-3-1-1.9 1.1L14 22h-4l-.6-3.1-1.9-1.1-3 1-2-3.5 2.4-2.1v-2.4L2.5 8.7l2-3.5 3 1 1.9-1.1z"/></svg><span>Settings</span></button></nav>
      <p class="hint" id="install-hint"></p>`;
    arcadeDecorate();
    const selectDock = id => view.querySelectorAll('.arcade-dock button').forEach(b => { if (b.id === id) b.setAttribute('aria-current','true'); else b.removeAttribute('aria-current'); });
    const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const switchMenuTab = id => selectDock(id);
    $('#open-settings').onclick = openSettings;
    $('#arcade-home').onclick = () => { switchMenuTab('arcade-home'); view.scrollTo({top:0,behavior:motion()}); };
    $('#arcade-library').onclick = () => { $('#library-heading').scrollIntoView({block:'start',behavior:'auto'}); switchMenuTab('arcade-library'); };
    view.onscroll = () => { if (screen !== 'menu' || dlg.open) return; const heading = $('#library-heading'); if (!heading) return; if (view.scrollTop > 20 && heading.getBoundingClientRect().top <= view.getBoundingClientRect().top + 32) switchMenuTab('arcade-library'); else if (view.scrollTop < 5 && heading.getBoundingClientRect().top > view.getBoundingClientRect().top + 32) switchMenuTab('arcade-home'); };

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
function openSettings() { nameMsg = ''; dlg.innerHTML = settingsHTML(); if (!dlg.open) { dlg.showModal(); const current = view.querySelector('.arcade-dock [aria-current]'); const settings = $('#open-settings'); if (settings) { current?.removeAttribute('aria-current'); settings.setAttribute('aria-current','true'); dlg.addEventListener('close', () => { settings.removeAttribute('aria-current'); if (current?.isConnected) current.setAttribute('aria-current','true'); }, {once:true}); } } }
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
  poker: ['Texas Hold’em', () => `${li([
    'You get <b>2 private cards</b>. Five shared cards are dealt in stages: <b>flop</b> (3), <b>turn</b> (1), <b>river</b> (1).',
    'Each round you can <b>fold</b>, <b>check</b>/<b>call</b> or <b>bet/raise</b>. All-in puts every chip in.',
    'Your hand is the <b>best 5 cards out of your 2 + the 5 shared</b>. Best hand at showdown — or the last player left — wins the pot.',
    'Ties split the pot. Suits never break ties.'])}
    <h4>Hand ranking — best to worst</h4><div class="ranks">${pokerRanks()}</div>`],
  blackjack: ['Blackjack', () => li([
    'Beat the dealer by getting closer to <b>21</b> without going over (bust).',
    'Cards: 2–10 face value · J, Q, K = 10 · Ace = 1 or 11.',
    '<b>Hit</b> takes a card, <b>Stand</b> stops, <b>Double</b> doubles your bet for exactly one more card.',
    'A two-card 21 is <b>Blackjack</b> and pays <b>3 to 2</b>. A win pays 1 to 1; a tie returns your bet.',
    'The dealer must draw to 16 and stands on 17.'])],
  ludo: ['Ludo', () => li([
    'Roll a <b>6</b> to bring a token out of your yard onto the start square.',
    'Move a token by the number rolled. A <b>6</b> gives you another roll.',
    'Landing on an opponent’s token <b>captures</b> it and sends it back to their yard — except on a <b>safe star</b> square.',
    'You need the exact number to reach the home triangle.',
    'First player to bring <b>all four tokens home</b> wins.'])],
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
    'Claim a prize as soon as you complete it: <b>Early Five</b>, <b>Top/Middle/Bottom line</b>, <b>Corners</b>, <b>Full House</b>.',
    'A wrong claim is rejected, so check before you tap. Each prize is won once — first valid claim wins.'])],
  rummy: ['Rummy', () => li([
    'Each player gets 13 cards. On your turn <b>draw</b> one card (stock or discard pile), then <b>discard</b> one.',
    'Group cards into <b>sets</b> (same rank, different suits) and <b>runs</b> (same suit, in order). Jokers and the wild-joker rank can fill gaps.',
    'You need at least <b>one pure run</b> (no joker) and one more run before a hand is valid.',
    'Declare when every card is grouped. Opponents score points for ungrouped cards (face cards and Aces = 10). <b>Lowest total wins.</b>'])],
  carrom: ['Carrom', () => li([
    'Place the striker on your baseline, aim, and flick to pocket your coins (white or black).',
    'Pocket one of your coins to <b>keep your turn</b>. Pocketing an opponent’s coin gives it to them.',
    'The <b>queen</b> must be pocketed and then <b>covered</b> by pocketing one of your own coins on the same turn.',
    'Pocketing the striker is a foul — you return a coin.',
    'First to clear all their coins (after covering the queen) wins the board.'])],
  sequence: ['Sequence', () => li([
    'Play a card from your hand and put your chip on a matching space on the board. Draw a new card.',
    'Make <b>five chips in a row</b> (across, down or diagonal) for a <b>sequence</b>. The four corners count as free chips for everyone.',
    '<b>Two-eyed Jacks</b> are wild — place a chip anywhere empty. <b>One-eyed Jacks</b> remove an opponent’s chip (not one in a finished sequence).',
    'If both spaces for a card are taken it’s a <b>dead card</b> — swap it once per turn.',
    'Teams play opposite each other. First side to the target number of sequences wins.'])]
};
const helpDlg = document.createElement('dialog');
helpDlg.id = 'help-dlg'; helpDlg.setAttribute('closedby', 'any'); helpDlg.setAttribute('aria-label', 'How to play');
document.body.appendChild(helpDlg);
helpDlg.addEventListener('click', e => { if (e.target.closest('[data-close]')) helpDlg.close(); });
$('#help').onclick = () => {
  const k = screen === 'mp' ? (MP.gameKind && MP.gameKind()) : screen, r = RULES[k];
  helpDlg.innerHTML = `<div class="set help"><h2>How to play</h2>${r ? `<h3>${esc(r[0])}</h3>${r[1]()}`
    : `<p class="how-p">Create or join a room, then the host picks a game. Tap ⓘ again to see its rules.</p>`}
    <div class="row end"><button type="button" class="btn primary" data-close>Got it</button></div></div>`;
  helpDlg.showModal();
};
