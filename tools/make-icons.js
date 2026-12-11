// Renders the app icons (Tactile Warm: cards and a chip on a yellow tile) from one SVG design.
// Usage: node tools/make-icons.js   (needs Playwright with Chromium)
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const out = path.join(__dirname, '..', 'icons');

// rounded: transparent rounded corners (purpose "any"); scale: artwork size inside the safe zone;
// frame: the small chip (left out of the tiny favicon, where it would only be noise)
// Tactile Warm, like the app: a sunny yellow tile with two chunky "pressable" cards and a chip.
function svg({ rounded = false, scale = 1, frame = true }) {
  const r = rounded ? 112 : 0, s = scale, t = (1 - s) * 256;
  const heart = 'M0 34C-10 22-44 4-44-22c0-16 12-28 26-28 9 0 15 5 18 11 3-6 9-11 18-11 14 0 26 12 26 28 0 26-34 44-44 56z';
  const spade = 'M0-46c10 18 40 34 40 58 0 14-11 24-24 24-7 0-12-3-15-7 1 10 6 18 14 22h-30c8-4 13-12 14-22-3 4-8 7-15 7-13 0-24-10-24-24 0-24 30-40 40-58z';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFD866"/><stop offset=".6" stop-color="#FFC531"/><stop offset="1" stop-color="#F5B21E"/></linearGradient>
    <radialGradient id="shine" cx="30%" cy="12%" r="70%"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <linearGradient id="felt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2A8A65"/><stop offset="1" stop-color="#1F6B4F"/></linearGradient>
  </defs>
  <rect width="512" height="512" rx="${r}" fill="url(#bg)"/>
  <rect width="512" height="512" rx="${r}" fill="url(#shine)"/>
  <g transform="translate(${t} ${t}) scale(${s})">
    <!-- soft shadow under the cards -->
    <ellipse cx="262" cy="428" rx="150" ry="22" fill="#8A5A00" opacity=".22"/>
    <!-- back card: green felt with a cream spade, tilted left -->
    <g transform="translate(188 248) rotate(-14)">
      <rect x="-96" y="-132" width="192" height="270" rx="30" fill="#14513A"/>
      <rect x="-96" y="-142" width="192" height="270" rx="30" fill="url(#felt)"/>
      <rect x="-78" y="-124" width="156" height="234" rx="18" fill="none" stroke="#FBF4E6" stroke-opacity=".35" stroke-width="5"/>
      <path transform="translate(-34 -52) scale(.8)" fill="#FBF4E6" d="${spade}"/>
    </g>
    <!-- front card: cream with a big red heart, tilted right -->
    <g transform="translate(300 262) rotate(9)">
      <rect x="-100" y="-130" width="200" height="280" rx="32" fill="#E4D5B8"/>
      <rect x="-100" y="-142" width="200" height="280" rx="32" fill="#FFFBF2"/>
      <path fill="#fff" opacity=".7" d="M-80-134h160a24 24 0 0 1 12 4H-92a24 24 0 0 1 12-4z"/>
      <path transform="translate(0 -6) scale(1.5)" fill="#C62B43" d="${heart}"/>
      <path transform="translate(-62 -100) scale(.36)" fill="#C62B43" d="${heart}"/>
    </g>
    ${frame ? `<!-- chip -->
    <g transform="translate(130 392)">
      <circle r="54" cy="8" fill="#1B4AA8"/>
      <circle r="54" fill="#2A63D8"/>
      <circle r="54" fill="none" stroke="#FBF4E6" stroke-width="15" stroke-dasharray="21 21.4"/>
      <circle r="31" fill="#FBF4E6"/>
      <circle r="24" fill="#2A63D8"/>
    </g>` : ''}
  </g>
</svg>`;
}

(async () => {
  fs.writeFileSync(path.join(out, 'icon.svg'), svg({ rounded: true }));
  const b = await chromium.launch(), p = await b.newPage();
  const jobs = [
    ['icon-192.png', 192, { rounded: true }],
    ['icon-512.png', 512, { rounded: true }],
    ['icon-maskable-512.png', 512, { scale: .78 }],   // keeps the art inside the 80% safe circle
    ['apple-touch-icon.png', 180, { frame: true }],   // iOS rounds the corners itself; no transparency
    ['favicon-32.png', 32, { rounded: true, frame: false, scale: 1.25 }],
  ];
  for (const [name, size, opt] of jobs) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg(opt)}`);
    await p.screenshot({ path: path.join(out, name), omitBackground: true });
    console.log('wrote', name);
  }
  await b.close();
})();
