'use strict';
// Generates the illustrative gift artwork (SVG) used on the storefront.
// Run:  node tools/make-images.js   (output: public/img/*.svg)
// These are hand-built vector illustrations - NOT AI-generated images.
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'public', 'img');
fs.mkdirSync(OUT, { recursive: true });

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const heart = (x, y, s, fill, extra = '') =>
  `<path transform="translate(${x} ${y}) scale(${s})" d="M0,-0.3 C0,-0.75 -0.65,-0.75 -0.65,-0.25 C-0.65,0.1 -0.2,0.3 0,0.62 C0.2,0.3 0.65,0.1 0.65,-0.25 C0.65,-0.75 0,-0.75 0,-0.3 Z" fill="${fill}" ${extra}/>`;
const sparkle = (x, y, r, fill = '#fff', op = 0.9) =>
  `<path d="M${x},${y - r} Q${x},${y} ${x + r},${y} Q${x},${y} ${x},${y + r} Q${x},${y} ${x - r},${y} Q${x},${y} ${x},${y - r}Z" fill="${fill}" opacity="${op}"/>`;
const starPts = (cx, cy, R, r, n = 5) => {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI / n) * i - Math.PI / 2;
    const rad = i % 2 ? r : R;
    pts.push(`${(cx + Math.cos(a) * rad).toFixed(1)},${(cy + Math.sin(a) * rad).toFixed(1)}`);
  }
  return pts.join(' ');
};

function base(name, c1, c2, seed, body, opts = {}) {
  const r = rng(seed);
  let bokeh = '';
  for (let i = 0; i < 14; i++) {
    bokeh += `<circle cx="${(r() * 800).toFixed(0)}" cy="${(r() * 600).toFixed(0)}" r="${(10 + r() * 38).toFixed(0)}" fill="${opts.bokeh || '#fff'}" opacity="${(0.05 + r() * 0.1).toFixed(2)}"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
<radialGradient id="glow" cx=".5" cy=".48" r=".6"><stop offset="0" stop-color="${opts.glow || '#fff'}" stop-opacity=".4"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6dc93"/><stop offset="1" stop-color="#c28e3b"/></linearGradient>
<linearGradient id="pink" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8fab"/><stop offset="1" stop-color="#e0245e"/></linearGradient>
<filter id="sh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="12" stdDeviation="11" flood-color="#000" flood-opacity=".3"/></filter>
</defs>
<rect width="800" height="600" fill="url(#bg)"/>${bokeh}<rect width="800" height="600" fill="url(#glow)"/>
${body}
</svg>`;
  fs.writeFileSync(path.join(OUT, name + '.svg'), svg);
}

const snow = (seed, n = 40) => {
  const r = rng(seed);
  let s = '';
  for (let i = 0; i < n; i++) s += `<circle cx="${(r() * 800).toFixed(0)}" cy="${(r() * 600).toFixed(0)}" r="${(1.5 + r() * 4).toFixed(1)}" fill="#fff" opacity="${(0.5 + r() * 0.5).toFixed(2)}"/>`;
  return s;
};
const confetti = (seed, n = 36, cols = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#fff']) => {
  const r = rng(seed);
  let s = '';
  for (let i = 0; i < n; i++) {
    s += `<rect x="${(r() * 780).toFixed(0)}" y="${(r() * 580).toFixed(0)}" width="${(8 + r() * 10).toFixed(0)}" height="${(4 + r() * 6).toFixed(0)}" rx="2" fill="${cols[Math.floor(r() * cols.length)]}" transform="rotate(${(r() * 180).toFixed(0)} ${(r() * 780).toFixed(0)} ${(r() * 580).toFixed(0)})" opacity=".85"/>`;
  }
  return s;
};

/* ---------------- motifs ---------------- */
function tree(cx = 400, cy = 0) {
  const orn = [[340, 270, '#ff4d6d'], [455, 320, '#ffd166'], [385, 380, '#4cc9f0'], [300, 430, '#ffd166'], [490, 440, '#ff4d6d'], [400, 470, '#f72585'], [440, 235, '#4cc9f0']]
    .map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="13" fill="${c}"/><circle cx="${x - 4}" cy="${y - 4}" r="4" fill="#fff" opacity=".7"/>`).join('');
  return `<g filter="url(#sh)"><rect x="378" y="480" width="44" height="52" rx="6" fill="#7a4a2a"/>
<polygon points="${cx},120 540,300 260,300" fill="#1f8a57"/><polygon points="${cx},200 580,400 220,400" fill="#27a368"/><polygon points="${cx},280 620,500 180,500" fill="#2fbf78"/></g>
<path d="M300,300 Q400,340 500,300 M260,400 Q400,450 540,400 M215,495 Q400,550 585,495" fill="none" stroke="url(#gold)" stroke-width="5" stroke-dasharray="2 12" stroke-linecap="round"/>
${orn}<polygon points="${starPts(cx, 112, 34, 15)}" fill="url(#gold)" filter="url(#sh)"/>${sparkle(cx, 112, 50, '#fff', 0.6)}
<g filter="url(#sh)"><rect x="110" y="470" width="90" height="70" rx="6" fill="#e63946"/><rect x="148" y="470" width="14" height="70" fill="#ffd166"/><rect x="110" y="498" width="90" height="14" fill="#ffd166"/>
<rect x="625" y="455" width="100" height="85" rx="6" fill="#4361ee"/><rect x="668" y="455" width="14" height="85" fill="#fff" opacity=".9"/><rect x="625" y="490" width="100" height="14" fill="#fff" opacity=".9"/></g>`;
}
function giftStack() {
  return `<g filter="url(#sh)">
<rect x="250" y="330" width="300" height="190" rx="12" fill="#f4f1ea"/><rect x="385" y="330" width="30" height="190" fill="#c1121f"/><rect x="250" y="410" width="300" height="30" fill="#c1121f"/>
<rect x="300" y="215" width="200" height="120" rx="12" fill="#2a9d8f"/><rect x="390" y="215" width="20" height="120" fill="#ffd166"/><rect x="300" y="262" width="200" height="20" fill="#ffd166"/>
<ellipse cx="365" cy="196" rx="44" ry="28" fill="#ffd166" transform="rotate(-18 365 196)"/><ellipse cx="435" cy="196" rx="44" ry="28" fill="#f4b942" transform="rotate(18 435 196)"/><circle cx="400" cy="208" r="17" fill="#ffe29a"/></g>
<g transform="rotate(-10 150 440)" filter="url(#sh)"><rect x="90" y="400" width="130" height="90" rx="6" fill="#fffaf0"/><path d="M90,400 L155,452 L220,400" fill="none" stroke="#d9c9a8" stroke-width="3"/><circle cx="155" cy="452" r="14" fill="#c1121f"/></g>
${snow(5, 46)}${sparkle(610, 190, 22)}${sparkle(190, 250, 16)}`;
}
function balloons() {
  const b = [[300, 235, '#ff4d6d'], [405, 185, '#ffd166'], [510, 240, '#4cc9f0']];
  const strings = b.map(([x, y]) => `<path d="M${x},${y + 78} Q${x + 12},${y + 150} 400,470" fill="none" stroke="#fff" stroke-width="2.5" opacity=".7"/>`).join('');
  const bal = b.map(([x, y, c]) => `<g filter="url(#sh)"><ellipse cx="${x}" cy="${y}" rx="64" ry="78" fill="${c}"/><polygon points="${x - 8},${y + 76} ${x + 8},${y + 76} ${x},${y + 90}" fill="${c}"/></g><ellipse cx="${x - 22}" cy="${y - 30}" rx="12" ry="22" fill="#fff" opacity=".35" transform="rotate(20 ${x - 22} ${y - 30})"/>`).join('');
  return `${strings}${bal}
<g filter="url(#sh)"><rect x="330" y="450" width="140" height="88" rx="8" fill="#8338ec"/><rect x="391" y="450" width="18" height="88" fill="#ffd166"/><rect x="330" y="484" width="140" height="16" fill="#ffd166"/><ellipse cx="380" cy="440" rx="30" ry="18" fill="#ffd166" transform="rotate(-15 380 440)"/><ellipse cx="420" cy="440" rx="30" ry="18" fill="#ffd166" transform="rotate(15 420 440)"/></g>
${confetti(11)}${sparkle(150, 160, 20)}${sparkle(660, 400, 18)}`;
}
function cake() {
  const candles = [340, 400, 460].map((x, i) => `<rect x="${x - 6}" y="228" width="12" height="52" rx="3" fill="${['#ff4d6d', '#ffd166', '#4cc9f0'][i]}"/><ellipse cx="${x}" cy="214" rx="9" ry="16" fill="#ffd166"/><ellipse cx="${x}" cy="218" rx="4" ry="9" fill="#fff6d6"/>`).join('');
  return `<ellipse cx="400" cy="520" rx="260" ry="26" fill="#000" opacity=".22"/>
<g filter="url(#sh)"><rect x="240" y="400" width="320" height="112" rx="16" fill="#ffe3ec"/><rect x="240" y="400" width="320" height="26" rx="12" fill="#ff8fab"/>
<rect x="290" y="290" width="220" height="112" rx="16" fill="#fff1d6"/>
<path d="M290,300 q0,-22 22,-22 h176 q22,0 22,22 v14 q-14,22 -28,0 q-14,26 -30,0 q-14,26 -30,0 q-14,26 -30,0 q-14,26 -30,0 q-14,26 -30,0 q-14,22 -30,0z" fill="#8d5524"/></g>
<path d="M260,462 q20,-18 40,0 t40,0 t40,0 t40,0 t40,0 t40,0" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".9"/>
${candles}<circle cx="400" cy="268" r="14" fill="#e0245e"/>
${confetti(23, 40)}${sparkle(170, 200, 22)}${sparkle(640, 170, 26)}${sparkle(600, 430, 16)}`;
}
function hearts(withFrame) {
  const frame = withFrame
    ? `<ellipse cx="400" cy="300" rx="230" ry="250" fill="none" stroke="url(#gold)" stroke-width="10"/><ellipse cx="400" cy="300" rx="212" ry="232" fill="none" stroke="url(#gold)" stroke-width="2" stroke-dasharray="3 9" stroke-linecap="round"/>`
    : '';
  return `${frame}<g filter="url(#sh)">${heart(400, 305, 230, 'url(#pink)')}</g>
${heart(250, 190, 70, '#ffb3c6', 'opacity=".9"')}${heart(560, 175, 54, '#ff8fab', 'opacity=".9"')}${heart(600, 430, 80, '#ff6b9a', 'opacity=".85"')}${heart(190, 440, 60, '#ffc2d4', 'opacity=".85"')}
${sparkle(330, 150, 20)}${sparkle(470, 480, 24)}${sparkle(700, 290, 16)}${sparkle(110, 320, 18)}`;
}
function rings() {
  return `<g filter="url(#sh)"><circle cx="340" cy="340" r="92" fill="none" stroke="url(#gold)" stroke-width="22"/><circle cx="460" cy="340" r="92" fill="none" stroke="#e8dccb" stroke-width="22"/>
<circle cx="340" cy="340" r="92" fill="none" stroke="#fff" stroke-width="3" opacity=".5"/><circle cx="460" cy="340" r="92" fill="none" stroke="#fff" stroke-width="3" opacity=".6"/></g>
<g filter="url(#sh)"><polygon points="340,200 372,226 360,262 320,262 308,226" fill="#cfefff"/><polygon points="340,200 372,226 340,236 308,226" fill="#fff"/><polygon points="340,236 360,262 320,262" fill="#9ed8f2"/></g>
${sparkle(340, 160, 26, '#fff', 0.95)}${sparkle(540, 220, 20, '#c28e3b', 0.9)}${sparkle(230, 260, 14, '#c28e3b', 0.9)}
<g fill="#fff" opacity=".9"><circle cx="150" cy="480" r="16"/><circle cx="178" cy="498" r="12"/><circle cx="130" cy="508" r="10"/><circle cx="650" cy="110" r="16"/><circle cx="676" cy="132" r="11"/></g>
<g fill="#e9a8b8"><circle cx="150" cy="480" r="6"/><circle cx="650" cy="110" r="6"/></g>
<path d="M120,540 q60,-60 120,-10 M680,540 q-60,-60 -120,-10" fill="none" stroke="#7aa874" stroke-width="5" stroke-linecap="round"/>`;
}
function arch() {
  const r = rng(99);
  let flowers = '';
  const cols = ['#fff', '#ffd6e0', '#f4a6b8', '#fff', '#ffe5b4', '#c9e4de'];
  for (let i = 0; i <= 26; i++) {
    const a = Math.PI + (Math.PI * i) / 26;
    const x = 400 + Math.cos(a) * 190, y = 360 + Math.sin(a) * 190;
    flowers += `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(14 + r() * 14).toFixed(0)}" fill="${cols[i % cols.length]}"/>`;
    if (i % 3 === 0) flowers += `<ellipse cx="${(x + 14).toFixed(0)}" cy="${(y - 10).toFixed(0)}" rx="16" ry="7" fill="#7aa874" transform="rotate(${(r() * 90).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)})"/>`;
  }
  return `<path d="M210,540 V360 a190,190 0 0 1 380,0 V540" fill="none" stroke="#fff" stroke-width="12" opacity=".9" filter="url(#sh)"/>
${flowers}
<ellipse cx="400" cy="548" rx="260" ry="22" fill="#000" opacity=".12"/>
<g filter="url(#sh)"><circle cx="360" cy="400" r="34" fill="#fff" opacity=".95"/>${heart(360, 400, 34, '#e0245e')}<circle cx="440" cy="400" r="34" fill="#fff" opacity=".95"/>${heart(440, 400, 34, '#e0245e')}</g>
${sparkle(120, 140, 22, '#c28e3b')}${sparkle(690, 190, 26, '#c28e3b')}${sparkle(660, 470, 16, '#c28e3b')}`;
}
function poster() {
  return `<g transform="rotate(-6 400 310)" filter="url(#sh)"><rect x="240" y="90" width="320" height="430" rx="6" fill="#fff"/><rect x="262" y="112" width="276" height="300" fill="#bfe3f5"/>
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb88c"/><stop offset="1" stop-color="#ffe5b4"/></linearGradient></defs>
<rect x="262" y="112" width="276" height="300" fill="url(#sky)"/><circle cx="440" cy="205" r="42" fill="#fff6d6"/>
<polygon points="262,412 262,320 340,235 410,330 450,290 538,390 538,412" fill="#5b7fa6"/><polygon points="262,412 262,360 330,300 400,372 470,320 538,380 538,412" fill="#3a5a80"/>
<path d="M330,170 q8,-8 16,0 q8,-8 16,0 M380,150 q6,-6 12,0 q6,-6 12,0" fill="none" stroke="#3a3a5c" stroke-width="2.5" stroke-linecap="round"/>
<rect x="300" y="438" width="200" height="14" rx="7" fill="#1b1840" opacity=".85"/><rect x="340" y="466" width="120" height="9" rx="4.5" fill="#1b1840" opacity=".35"/></g>
<g transform="rotate(9 600 430)" filter="url(#sh)"><rect x="540" y="350" width="150" height="170" rx="4" fill="#fff"/><rect x="552" y="362" width="126" height="116" fill="#ffd6a5"/><circle cx="600" cy="405" r="24" fill="#ff9a62"/><polygon points="552,478 552,440 590,418 622,450 640,436 678,470 678,478" fill="#e07a5f"/><rect x="574" y="492" width="82" height="8" rx="4" fill="#1b1840" opacity=".5"/></g>
${heart(200, 170, 44, '#ef476f', 'opacity=".9"')}${sparkle(660, 140, 22, '#c28e3b')}${sparkle(170, 440, 16, '#c28e3b')}`;
}
function paw() {
  const pawShape = (x, y, s, f) => `<g transform="translate(${x} ${y}) scale(${s})" fill="${f}"><ellipse cx="0" cy="26" rx="34" ry="28"/><ellipse cx="-42" cy="-12" rx="13" ry="18" transform="rotate(-20 -42 -12)"/><ellipse cx="-15" cy="-34" rx="13" ry="19" transform="rotate(-6 -15 -34)"/><ellipse cx="15" cy="-34" rx="13" ry="19" transform="rotate(6 15 -34)"/><ellipse cx="42" cy="-12" rx="13" ry="18" transform="rotate(20 42 -12)"/></g>`;
  return `<g transform="rotate(-5 380 310)" filter="url(#sh)"><rect x="230" y="80" width="340" height="420" rx="6" fill="#fff"/><rect x="254" y="104" width="292" height="320" fill="#ffe8d1"/>${pawShape(400, 270, 2.5, '#e07a5f')}
<rect x="300" y="446" width="200" height="14" rx="7" fill="#1b1840" opacity=".85"/><rect x="345" y="470" width="110" height="9" rx="4.5" fill="#1b1840" opacity=".35"/></g>
<g transform="rotate(10 620 430)" filter="url(#sh)"><rect x="550" y="360" width="140" height="160" rx="4" fill="#fff"/><rect x="562" y="372" width="116" height="104" fill="#c7e9e4"/>${heart(620, 424, 52, '#ef476f')}<rect x="578" y="490" width="84" height="8" rx="4" fill="#1b1840" opacity=".5"/></g>
${pawShape(160, 190, 0.7, '#ffffff')}${pawShape(180, 470, 0.5, '#ffffff')}${sparkle(650, 150, 22, '#fff')}`;
}
function screen() {
  return `<g filter="url(#sh)"><rect x="160" y="120" width="480" height="300" rx="22" fill="#12183a"/><rect x="176" y="136" width="448" height="268" rx="12" fill="url(#bg)"/>
<defs><linearGradient id="scr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9a8b"/><stop offset=".55" stop-color="#ff6a88"/><stop offset="1" stop-color="#6a5acd"/></linearGradient></defs>
<rect x="176" y="136" width="448" height="268" rx="12" fill="url(#scr)"/><polygon points="176,404 176,330 270,270 340,340 420,290 624,380 624,404" fill="#2b1f5c" opacity=".7"/><circle cx="520" cy="205" r="34" fill="#fff3c4" opacity=".9"/></g>
<circle cx="400" cy="270" r="52" fill="#fff" opacity=".95" filter="url(#sh)"/><polygon points="386,244 386,296 430,270" fill="#e0245e"/>
<rect x="176" y="440" width="448" height="10" rx="5" fill="#fff" opacity=".25"/><rect x="176" y="440" width="190" height="10" rx="5" fill="url(#gold)"/><circle cx="366" cy="445" r="10" fill="#fff"/>
${confetti(7, 34)}${sparkle(130, 130, 22)}${sparkle(690, 150, 18)}${sparkle(650, 490, 24)}`;
}
function filmstrip() {
  const frame = (i) => {
    const cols = [['#ffb88c', '#de6262'], ['#a1c4fd', '#c2e9fb'], ['#f6d365', '#fda085']][i];
    return `<defs><linearGradient id="f${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${cols[0]}"/><stop offset="1" stop-color="${cols[1]}"/></linearGradient></defs>
<rect x="${70 + i * 235}" y="205" width="205" height="190" rx="6" fill="url(#f${i})"/><circle cx="${172 + i * 235}" cy="270" r="${22 + i * 4}" fill="#fff" opacity=".85"/><polygon points="${70 + i * 235},395 ${70 + i * 235},345 ${130 + i * 235},310 ${190 + i * 235},350 ${275 + i * 235},320 ${275 + i * 235},395" fill="#000" opacity=".25"/>`;
  };
  let holes = '';
  for (let i = 0; i < 17; i++) holes += `<rect x="${42 + i * 44}" y="${160}" width="22" height="16" rx="4" fill="#fff" opacity=".85"/><rect x="${42 + i * 44}" y="${424}" width="22" height="16" rx="4" fill="#fff" opacity=".85"/>`;
  return `<g transform="rotate(-7 400 300)" filter="url(#sh)"><rect x="30" y="145" width="760" height="310" rx="14" fill="#0b1b2b"/>${holes}${frame(0)}${frame(1)}${frame(2)}</g>
<circle cx="400" cy="300" r="56" fill="#fff" opacity=".95" filter="url(#sh)"/><polygon points="385,272 385,328 432,300" fill="#0e5a6e"/>
${sparkle(120, 90, 24)}${sparkle(690, 100, 18)}${sparkle(640, 520, 26)}${sparkle(150, 520, 16)}`;
}

/* ---------------- products ---------------- */
base('christmas-card', '#0d3b2c', '#1b7a52', 1, tree() + snow(2, 50), { glow: '#ffd166' });
base('christmas-santa', '#7a1022', '#d63a52', 3, giftStack(), { glow: '#ffd6a5' });
base('birthday-poem', '#ff9a8b', '#ff6a88', 4, balloons(), { glow: '#fff' });
base('birthday-portrait', '#5b2bd6', '#2f7bff', 6, cake(), { glow: '#c4a8ff' });
base('anniv-story', '#3a0f3b', '#c23a73', 8, hearts(false), { glow: '#ff9ec2' });
base('anniv-poem', '#1f1b4b', '#8c3a9c', 9, hearts(true), { glow: '#d9a6ff' });
base('wedding-card', '#f7ebdd', '#e6c3ad', 12, rings(), { bokeh: '#fff', glow: '#fff' });
base('wedding-portrait', '#e3edf7', '#b6cbe4', 13, arch(), { bokeh: '#fff', glow: '#fff' });
base('poster-family', '#fdf0da', '#f2cf9b', 14, poster(), { bokeh: '#fff', glow: '#fff' });
base('poster-pet', '#d9f0ee', '#8fd1c9', 15, paw(), { bokeh: '#fff', glow: '#fff' });
base('video-birthday', '#0b1026', '#46229a', 16, screen(), { glow: '#a78bfa' });
base('video-story', '#071a2b', '#0f6b80', 17, filmstrip(), { glow: '#5eead4' });

/* favicon */
fs.writeFileSync(path.join(__dirname, '..', 'public', 'favicon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b1f5c"/><stop offset="1" stop-color="#5b3fd0"/></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#g)"/><rect x="14" y="28" width="36" height="22" rx="4" fill="#f6dc93"/><rect x="29" y="28" width="6" height="22" fill="#c28e3b"/><path d="M32,28 C24,16 14,22 22,28 Z M32,28 C40,16 50,22 42,28 Z" fill="#fff"/></svg>`);
console.log('Generated SVG artwork in', OUT);
