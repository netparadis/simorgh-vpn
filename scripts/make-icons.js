'use strict';
// Renders the Paradis logo to every size the apps need (Windows exe/tray/taskbar, Android).
// Needs `rsvg-convert` (librsvg2-bin). The output is committed.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const img = path.join(root, 'src', 'renderer', 'img');

// A white "P" on a blue rounded square. `dot` adds a status light in the corner.
const GLYPH = '<path d="M97 192V78h42a37 37 0 0 1 0 74H97" fill="none" stroke="#fff" stroke-width="27" stroke-linecap="round" stroke-linejoin="round"/>';
const logo = (dot) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4FB4FF"/><stop offset=".55" stop-color="#2473FF"/><stop offset="1" stop-color="#1A45D6"/></linearGradient>
<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
<rect x="8" y="8" width="240" height="240" rx="60" fill="url(#g)"/><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#s)"/>
${GLYPH}
${dot ? `<circle cx="198" cy="198" r="50" fill="#0B1020"/><circle cx="198" cy="198" r="38" fill="${dot}"/>` : ''}</svg>`;
const light = (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#fff"/><circle cx="32" cy="32" r="24" fill="${color}"/></svg>`;
const GREEN = '#17C964'; const RED = '#F0364F'; const AMBER = '#F5A524';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'paradis-icons-'));
function png(svg, size) {
  const f = path.join(tmp, 'in.svg');
  fs.writeFileSync(f, svg);
  return execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), f], { maxBuffer: 1 << 24 });
}
function ico(images) {
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length; const dirs = []; const datas = [];
  for (const { size, data } of images) {
    const d = Buffer.alloc(16); d[0] = size >= 256 ? 0 : size; d[1] = size >= 256 ? 0 : size; d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6); d.writeUInt32LE(data.length, 8); d.writeUInt32LE(offset, 12);
    offset += data.length; dirs.push(d); datas.push(data);
  }
  return Buffer.concat([head, ...dirs, ...datas]);
}

fs.mkdirSync(img, { recursive: true });
fs.writeFileSync(path.join(img, 'icon.png'), png(logo(), 256));
fs.writeFileSync(path.join(img, 'icon.ico'), ico([256, 64, 48, 32, 16].map((size) => ({ size, data: png(logo(), size) }))));
// tray: the logo with a status light; taskbar: the light alone, shown as an overlay on the button
for (const [name, color] of [['on', GREEN], ['off', RED], ['busy', AMBER]]) {
  fs.writeFileSync(path.join(img, `tray-${name}.png`), png(logo(color), 32));
  fs.writeFileSync(path.join(img, `tray-${name}@2x.png`), png(logo(color), 64));
  fs.writeFileSync(path.join(img, `dot-${name}.png`), png(light(color), 32));
}
// Android launcher icon and the monochrome notification icon
const res = path.join(root, 'android', 'app', 'src', 'main', 'res');
fs.writeFileSync(path.join(res, 'mipmap-xxxhdpi', 'ic_launcher.png'), png(logo(), 192));
fs.writeFileSync(path.join(res, 'drawable', 'ic_notif.xml'), `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="256" android:viewportHeight="256">
    <path android:pathData="M97,206V64h46a44,44 0 0,1 0,88H97" android:strokeColor="#FFFFFFFF" android:strokeWidth="34" android:strokeLineCap="round" android:strokeLineJoin="round" android:fillColor="#00000000" />
</vector>
`);
// the same mark for the in-app header (inline SVG)
fs.writeFileSync(path.join(img, 'logo.svg'), logo());
console.log('icons written');
