'use strict';
// Renders the app logo to every size the apps need (Windows exe/tray/taskbar, Android).
// Needs `rsvg-convert` (librsvg2-bin). The output is committed.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const img = path.join(root, 'src', 'renderer', 'img');

// The Simorgh feather on its violet rounded square. `dot` adds a status light in the corner.
const logo = (dot) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8090ff"/><stop offset="1" stop-color="#4a3fe0"/></linearGradient></defs><rect width="256" height="256" rx="62" fill="url(#lg)"/><path d="M58 180C58 106 116 62 200 60c-30 20-50 46-56 78Z" fill="#fff"/><path d="M80 196c14-42 52-66 108-72-26 18-42 40-46 66Z" fill="#fff" opacity=".78"/><path d="M110 206c16-24 40-34 72-36-18 12-26 26-28 40Z" fill="#fff" opacity=".55"/>${dot ? `<circle cx="198" cy="198" r="50" fill="#0B1020"/><circle cx="198" cy="198" r="38" fill="${dot}"/>` : '<circle cx="74" cy="200" r="13" fill="#2ee6a6"/>'}</svg>`;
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
// macOS: the same logo with the margin the Dock expects, packed as .icns (PNG entries)
{
  const mac = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">${logo().replace('width="256" height="256"', 'x="100" y="100" width="824" height="824"')}</svg>`;
  const entries = [['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]].map(([type, size]) => { const data = png(mac, size); const h = Buffer.alloc(8); h.write(type, 0, 'ascii'); h.writeUInt32BE(data.length + 8, 4); return Buffer.concat([h, data]); });
  const body = Buffer.concat(entries); const head = Buffer.alloc(8); head.write('icns', 0, 'ascii'); head.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(path.join(img, 'icon.icns'), Buffer.concat([head, body]));
}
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
// the same mark for the in-app header (inline SVG)
fs.writeFileSync(path.join(img, 'logo.svg'), logo());
console.log('icons written');
