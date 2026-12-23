// Does every game fit the screen, on every shape of phone, folded and unfolded, upright and sideways?
// One page per game is resized through all the screens; on each one no button may be cut off, nothing may
// slide sideways, and the board must really use the space.   node tools/fit-check.cjs [webkit] [game,game]
const { chromium, webkit } = require('playwright');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..'), args = process.argv.slice(2);
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const SCREENS = [[320, 640], [375, 667], [402, 874], [440, 956], [466, 678], [669, 951], [667, 375], [874, 402], [956, 440], [678, 466], [951, 669], [820, 1180], [1180, 820], [1440, 900]];
// how much of the shorter side (height sideways, width upright) the board has to reach
const GAMES = { ludo: .5, megaludo: .5, business: .5, catan: .5, sequence: .5, carrom: .5, airhockey: .5, foosball: .45, pool: .4, tambola: 0, rummy: 0, lastcard: 0, mafia: 0, blackjack: 0 };
const only = args.find(a => a !== 'webkit'), list = only ? only.split(',') : Object.keys(GAMES);
const measure = game => {
  const v = document.querySelector('#view'), cut = [];
  for (const e of v.querySelectorAll('button, canvas, .fit > *, .lc-hand, .rum-hand')) {
    const q = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!q.width || !q.height || s.visibility === 'hidden' || +s.opacity === 0 || e.closest('.token, .toasts, .tam-tickets, .tam-tools') || e.matches('.bsq')) continue;
    let t = 0, b = innerHeight, l = 0, r = innerWidth;
    for (let n = e.parentElement; n; n = n.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(n).overflowY)) { const k = n.getBoundingClientRect(); t = Math.max(t, k.top); b = Math.min(b, k.bottom); l = Math.max(l, k.left); r = Math.min(r, k.right); }
    const by = Math.round(Math.max(t - q.top, q.bottom - b, l - q.left, q.right - r));
    if (by > 4) cut.push(`${(e.getAttribute('aria-label') || e.textContent || e.className || e.tagName).trim().slice(0, 22)} cut by ${by}`);
  }
  const f = v.querySelector('.fit > *, canvas'), q = f && f.getBoundingClientRect();
  return { cut, slide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth, board: q ? Math.max(q.width, q.height) / Math.min(innerWidth, innerHeight) : 9 };
};
(async () => {
  const server = http.createServer((req, res) => {
    const f = path.resolve(root, '.' + new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html'));
    fs.readFile(f, (err, data) => err || !f.startsWith(root + path.sep) ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'application/octet-stream' }).end(data));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await (args.includes('webkit') ? webkit : chromium).launch(), bad = [], jobs = [...list];
  await Promise.all([0, 1, 2].map(async () => {
    for (let game; (game = jobs.shift());) {
      const page = await browser.newPage({ viewport: { width: 402, height: 874 }, serviceWorkers: 'block' }), at = n => bad.push(`${game} ${n}`);
      page.on('pageerror', e => /^ResizeObserver loop/.test(e.message) || at('error: ' + e.message));   // that one is only Safari saying "the rest next frame"
      try {
        await page.addInitScript(g => localStorage.setItem('cardroom.rulesSeen', JSON.stringify(g)), Object.keys(GAMES));
        await page.goto(`http://127.0.0.1:${server.address().port}/#${game}`); await page.locator('#view button').first().waitFor();
        for (const stage of ['setup', 'game']) {
          if (stage === 'game' && game !== 'blackjack') { await page.locator('#view button', { hasText: /^\s*start/i }).first().click(); await page.waitForTimeout(900); }
          for (const [width, height] of SCREENS) {
            await page.setViewportSize({ width, height }); await page.waitForTimeout(260);
            const where = `${stage} ${width}x${height}: `; let m;
            for (const end = Date.now() + 5000; ;) {   // Safari's engine can need a second to redraw without a graphics chip; what is still wrong after five is a real fault
              m = await page.evaluate(measure, game);
              if (stage === 'setup' && game !== 'blackjack') m.cut = m.cut.filter(c => /^start/i.test(c));   // the rest of a setup page may scroll
              if (!(m.cut.length || m.slide > 1 || (stage === 'game' && m.board < GAMES[game])) || Date.now() > end) break;
              await page.waitForTimeout(100);
            }
            if (m.cut.length) at(where + m.cut.slice(0, 4).join(', '));
            if (m.slide > 1) at(`${where}slides sideways by ${m.slide}`);
            if (stage === 'game' && m.board < GAMES[game]) at(`${where}the board uses only ${Math.round(m.board * 100)}% of the screen`);
          }
        }
        console.log('CHECKED', game);
      } catch (e) { at(e.message.split('\n')[0]); }
      await page.close();
    }
  }));
  await browser.close(); server.close();
  if (bad.length) { console.error(bad.join('\n')); process.exitCode = 1; } else console.log(`FITS: ${list.length} games on ${SCREENS.length} screens`);
})();
