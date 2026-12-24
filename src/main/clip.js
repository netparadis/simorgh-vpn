'use strict';
// Clipboard access. Electron 45 replaced the old synchronous clipboard methods with a
// promise-based API; this wrapper supports both so text/QR paste keeps working.
const electron = require('electron');
const { clipboard, nativeImage } = electron;

async function readText() {
  try { const v = await clipboard.readText(); return typeof v === 'string' ? v : ''; } catch { return ''; }
}
async function writeText(text) {
  await clipboard.writeText(String(text == null ? '' : text));
  return true;
}
async function readImage() {
  try {
    if (typeof clipboard.readImage === 'function') { const img = clipboard.readImage(); return img && !img.isEmpty() ? img : null; }
    const items = await clipboard.read();
    for (const item of items || []) {
      const type = (item.types || []).find((t) => /^image\/(png|jpeg|bmp)$/.test(t));
      if (!type) continue;
      const blob = await item.getType(type);
      const img = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
      if (img && !img.isEmpty()) return img;
    }
  } catch { /* no image on the clipboard */ }
  return null;
}
async function writeImage(img) {
  if (typeof clipboard.writeImage === 'function') { clipboard.writeImage(img); return; }
  await clipboard.write([new electron.ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]);
}
module.exports = { readText, writeText, readImage, writeImage };
