// Persistent state shared by every game (saved in localStorage).
const Store = (() => {
  const KEY = 'cardroom.v1';
  const BOT_NAMES = ['Ace', 'Bella', 'Cruz', 'Dex', 'Echo', 'Faye'];
  const fresh = () => ({
    bank: 1000,                                   // the player's money (shared by all games)
    botBuyIn: 1000,                               // what a computer player re-buys with after busting
    botCount: 3,                                  // computer players at the single-player poker table (1–6)
    bots: BOT_NAMES.map(name => ({ name, stack: 1000 })),
  });
  const MAX = 1e9;   // the most money anyone can hold: stops a typo like 1e308 from turning the bank into Infinity (which saves as null)
  const clean = (v, d) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(+v) ? Math.min(MAX, Math.max(0, Math.round(+v))) : d;
  let s;
  try { s = Object.assign(fresh(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { s = fresh(); }
  if (!s || typeof s !== 'object') s = fresh();
  s.bank = clean(s.bank, 1000); s.botBuyIn = clean(s.botBuyIn, 1000);   // a damaged save (null, text, huge) falls back instead of blanking the app
  if (Array.isArray(s.bots)) s.bots = s.bots.filter(b => b && typeof b === 'object').map(b => ({ name: b.name, stack: clean(b.stack, 1000) }));
  if (!Array.isArray(s.bots)) s.bots = [];
  // older saves had 3 bots: keep their chips and add the new seats
  BOT_NAMES.forEach((name, i) => { if (!s.bots[i] || typeof s.bots[i].stack !== 'number') s.bots[i] = { name, stack: s.botBuyIn || 1000 }; s.bots[i].name = name; });
  s.bots.length = BOT_NAMES.length;
  s.botCount = Math.min(6, Math.max(1, Math.round(+s.botCount || 3)));
  const listeners = [], bankListeners = [];
  const store = {
    s,
    fmt: n => '$' + Math.round(n).toLocaleString('en-US'),
    save() { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} },
    changed() { store.save(); bankListeners.forEach(f => f()); listeners.forEach(f => f()); },
    touch() { store.save(); bankListeners.forEach(f => f()); },   // money moved, no full re-render needed
    onBank(f) { bankListeners.push(f); },
    onChange(f) { listeners.push(f); },
    addMoney(n) { s.bank = clean(s.bank + (Number.isFinite(+n) ? +n : 0), 0); store.changed(); },
    setBotStack(i, n) { s.bots[i].stack = clean(n, 0); store.changed(); },
    MAX,
    setBotCount(n) { s.botCount = Math.min(6, Math.max(1, Math.round(n))); store.changed(); },
    activeBots() { return s.bots.slice(0, s.botCount); },
    reset() {   // in place: the poker table holds references to these objects
      const f = fresh();
      s.bank = f.bank; s.botBuyIn = f.botBuyIn; s.botCount = f.botCount;
      f.bots.forEach((b, i) => { if (s.bots[i]) { s.bots[i].name = b.name; s.bots[i].stack = b.stack; } else s.bots[i] = b; });
      s.bots.length = f.bots.length;
      store.changed();
    },
  };
  return store;
})();
