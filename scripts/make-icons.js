'use strict';
// Renders the app logo to PNG/ICO. Run with: electron scripts/make-icons.js
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
app.commandLine.appendSwitch('no-sandbox');
app.on('window-all-closed', () => {});
const out = path.join(__dirname, '..', 'src', 'renderer', 'img');
const svg = (gray) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${gray ? '#8a90a8' : '#8090ff'}"/><stop offset="1" stop-color="${gray ? '#555b73' : '#4a3fe0'}"/></linearGradient></defs><rect width="256" height="256" rx="62" fill="url(#lg)"/><path d="M58 180C58 106 116 62 200 60c-30 20-50 46-56 78Z" fill="#fff"/><path d="M80 196c14-42 52-66 108-72-26 18-42 40-46 66Z" fill="#fff" opacity=".78"/><path d="M110 206c16-24 40-34 72-36-18 12-26 26-28 40Z" fill="#fff" opacity=".55"/><circle cx="74" cy="200" r="${gray ? 0 : 13}" fill="#2ee6a6"/></svg>`;
async function render(markup) {
  const w = new BrowserWindow({ width: 256, height: 256, show: true, frame: false, transparent: true, backgroundColor: '#00000000', useContentSize: true });
  const tmp = path.join(require('os').tmpdir(), 'simorgh-icon-' + Date.now() + '.html');
  fs.writeFileSync(tmp, `<html><body style="margin:0;background:transparent;overflow:hidden">${markup}</body></html>`);
  await w.loadFile(tmp);
  await new Promise((r) => setTimeout(r, 500));
  const img = await w.webContents.capturePage(); w.destroy();
  return img.resize({ width: 256, height: 256, quality: 'best' });
}
function ico(images) {
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length; const dirs = []; const datas = [];
  for (const { size, png } of images) {
    const d = Buffer.alloc(16); d[0] = size >= 256 ? 0 : size; d[1] = size >= 256 ? 0 : size; d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6); d.writeUInt32LE(png.length, 8); d.writeUInt32LE(offset, 12);
    offset += png.length; dirs.push(d); datas.push(png);
  }
  return Buffer.concat([head, ...dirs, ...datas]);
}
app.whenReady().then(async () => {
  fs.mkdirSync(out, { recursive: true });
  const on = await render(svg(false)); const off = await render(svg(true));
  fs.writeFileSync(path.join(out, 'icon.png'), on.toPNG());
  fs.writeFileSync(path.join(out, 'tray-on.png'), on.resize({ width: 32, height: 32, quality: 'best' }).toPNG());
  fs.writeFileSync(path.join(out, 'tray-off.png'), off.resize({ width: 32, height: 32, quality: 'best' }).toPNG());
  fs.writeFileSync(path.join(out, 'icon.ico'), ico([256, 64, 48, 32, 16].map((s) => ({ size: s, png: on.resize({ width: s, height: s, quality: 'best' }).toPNG() }))));
  console.log('icons written'); app.exit(0);
});
