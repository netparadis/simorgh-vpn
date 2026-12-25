'use strict';
// Generates the static resources of the native Android app from the same sources the
// desktop UI uses: lucide icons -> vector drawables, flag SVGs -> small PNGs, the dotted
// world map and country coordinates -> JSON assets, Vazirmatn -> res/font.
// Needs `rsvg-convert` (librsvg2-bin) and Python with Pillow for the flags. The output is committed.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const app = path.join(root, 'android', 'app', 'src', 'main');
const mk = (d) => { fs.mkdirSync(d, { recursive: true }); return d; };

// ---------- icons ----------
const ICONS = ['house', 'earth', 'layers', 'sliders-horizontal', 'power', 'sun', 'moon', 'shield-check', 'shield', 'shield-off', 'arrow-up', 'arrow-down', 'chart-no-axes-column', 'chevron-left', 'chevron-right', 'chevron-down', 'plus', 'search', 'x', 'ellipsis-vertical', 'activity', 'clipboard-paste', 'qr-code', 'scan-line', 'link', 'pencil', 'trash-2', 'copy', 'share-2', 'star', 'refresh-cw', 'check', 'info', 'triangle-alert', 'split', 'route', 'list-filter', 'server', 'wrench', 'smartphone', 'scroll-text', 'languages', 'palette', 'cpu', 'zap', 'download', 'upload', 'lock', 'wifi', 'external-link', 'rotate-ccw', 'eraser', 'clock', 'circle-help', 'ban', 'arrow-left', 'arrow-right', 'globe', 'file-down', 'network', 'gauge', 'map-pin', 'circle-check', 'circle-x', 'type', 'package', 'inbox', 'wifi-off', 'keyboard'];
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const f = (n) => String(Math.round(n * 1000) / 1000);
function attrs(tag) { const o = {}; for (const m of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) o[m[1]] = m[2]; return o; }
function toPath(name, a) {
  switch (name) {
    case 'path': return a.d;
    case 'line': return `M${f(num(a.x1))},${f(num(a.y1))}L${f(num(a.x2))},${f(num(a.y2))}`;
    case 'circle': { const r = num(a.r); const cx = num(a.cx); const cy = num(a.cy); return `M${f(cx - r)},${f(cy)}a${f(r)},${f(r)} 0 1,0 ${f(2 * r)},0a${f(r)},${f(r)} 0 1,0 ${f(-2 * r)},0Z`; }
    case 'ellipse': { const rx = num(a.rx); const ry = num(a.ry); const cx = num(a.cx); const cy = num(a.cy); return `M${f(cx - rx)},${f(cy)}a${f(rx)},${f(ry)} 0 1,0 ${f(2 * rx)},0a${f(rx)},${f(ry)} 0 1,0 ${f(-2 * rx)},0Z`; }
    case 'rect': {
      const x = num(a.x); const y = num(a.y); const w = num(a.width); const h = num(a.height);
      let rx = a.rx !== undefined ? num(a.rx) : (a.ry !== undefined ? num(a.ry) : 0); let ry = a.ry !== undefined ? num(a.ry) : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!rx && !ry) return `M${f(x)},${f(y)}h${f(w)}v${f(h)}h${f(-w)}Z`;
      return `M${f(x + rx)},${f(y)}h${f(w - 2 * rx)}a${f(rx)},${f(ry)} 0 0,1 ${f(rx)},${f(ry)}v${f(h - 2 * ry)}a${f(rx)},${f(ry)} 0 0,1 ${f(-rx)},${f(ry)}h${f(-(w - 2 * rx))}a${f(rx)},${f(ry)} 0 0,1 ${f(-rx)},${f(-ry)}v${f(-(h - 2 * ry))}a${f(rx)},${f(ry)} 0 0,1 ${f(rx)},${f(-ry)}Z`;
    }
    case 'polyline': case 'polygon': {
      const pts = a.points.trim().split(/[\s,]+/).map(num); let d = '';
      for (let i = 0; i + 1 < pts.length; i += 2) d += (i ? 'L' : 'M') + f(pts[i]) + ',' + f(pts[i + 1]);
      return d + (name === 'polygon' ? 'Z' : '');
    }
    default: throw new Error('unsupported svg element: ' + name);
  }
}
function icons() {
  const out = mk(path.join(app, 'res', 'drawable'));
  for (const old of fs.readdirSync(out)) if (/^ic_l_/.test(old)) fs.unlinkSync(path.join(out, old));
  for (const name of ICONS) {
    const svg = fs.readFileSync(path.join(root, 'node_modules', 'lucide-static', 'icons', name + '.svg'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const body = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1);
    let paths = '';
    for (const m of body.matchAll(/<(path|line|circle|ellipse|rect|polyline|polygon)\b([^>]*?)\/?>/g)) {
      const a = attrs(m[2]);
      const fill = a.fill === 'currentColor' ? '#FFFFFFFF' : '#00000000';
      paths += `    <path android:pathData="${toPath(m[1], a)}" android:strokeColor="#FFFFFFFF" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round" android:fillColor="${fill}" />\n`;
    }
    if (!paths) throw new Error('no shapes in icon ' + name);
    fs.writeFileSync(path.join(out, 'ic_l_' + name.replace(/-/g, '_') + '.xml'), `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">\n${paths}</vector>\n`);
  }
  return ICONS.length;
}

// ---------- flags ----------
function flags() {
  const src = path.join(root, 'src', 'renderer', 'assets', 'flags');
  const out = mk(path.join(app, 'assets', 'flags'));
  const tmp = mk(path.join(require('os').tmpdir(), 'simorgh-flags'));
  const names = fs.readdirSync(src).filter((n) => n.endsWith('.svg'));
  for (const n of names) execFileSync('rsvg-convert', ['-h', '72', '-o', path.join(tmp, n.replace('.svg', '.png')), path.join(src, n)]);
  // centre-crop to a square and quantize: the flags are only ever shown as small discs
  execFileSync('python3', ['-c', `
import os, sys
from PIL import Image
src, out = sys.argv[1], sys.argv[2]
for n in sorted(os.listdir(src)):
    im = Image.open(os.path.join(src, n)).convert('RGB')
    w, h = im.size
    s = min(w, h)
    im = im.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s)).resize((72, 72), Image.LANCZOS)
    im.quantize(colors=64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(os.path.join(out, n), optimize=True)
`, tmp, out]);
  return names.length;
}

// ---------- map + fonts ----------
function data() {
  const out = mk(path.join(app, 'assets', 'map'));
  const land = fs.readFileSync(path.join(root, 'src', 'renderer', 'assets', 'land.js'), 'utf8');
  fs.writeFileSync(path.join(out, 'land.json'), land.slice(land.indexOf('{'), land.lastIndexOf('}') + 1));
  JSON.parse(fs.readFileSync(path.join(out, 'land.json'), 'utf8'));
  fs.copyFileSync(path.join(root, 'src', 'renderer', 'assets', 'countries.json'), path.join(out, 'countries.json'));
  fs.copyFileSync(path.join(root, 'src', 'renderer', 'assets', 'countries.json'), path.join(mk(path.join(root, 'android', 'app', 'src', 'test', 'resources')), 'countries.json'));
  const fonts = mk(path.join(app, 'res', 'font'));
  for (const w of ['Regular', 'Medium', 'SemiBold', 'Bold']) fs.copyFileSync(path.join(root, 'node_modules', 'vazirmatn', 'fonts', 'ttf', `Vazirmatn-${w}.ttf`), path.join(fonts, `vazirmatn_${w.toLowerCase()}.ttf`));
}

const only = process.argv[2];
if (!only || only === 'icons') console.log('icons:', icons());
if (!only || only === 'data') { data(); console.log('map data + fonts copied'); }
if (!only || only === 'flags') console.log('flags:', flags());
