'use strict';
// Generates static renderer assets from npm packages: flags, fonts, icons,
// country centroids, the dotted world map and the offline GeoIP database.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const nm = (...p) => path.join(root, 'node_modules', ...p);
const out = (...p) => path.join(root, 'src', 'renderer', 'assets', ...p);
const mk = (d) => fs.mkdirSync(d, { recursive: true });

// flags (square)
mk(out('flags'));
const flagDir = nm('flag-icons', 'flags', '1x1');
let nFlags = 0;
for (const f of fs.readdirSync(flagDir)) { if (/^[a-z]{2}\.svg$/.test(f)) { fs.copyFileSync(path.join(flagDir, f), out('flags', f)); nFlags++; } }

// fonts
mk(out('fonts'));
for (const w of ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold']) fs.copyFileSync(nm('vazirmatn', 'fonts', 'webfonts', `Vazirmatn-${w}.woff2`), out('fonts', `Vazirmatn-${w}.woff2`));

// icons
const ICONS = ['chart-column', 'clock', 'file-down', 'power', 'shield-check', 'shield-off', 'shield-alert', 'shield', 'globe', 'layers', 'sliders-horizontal', 'house', 'plus', 'search', 'activity', 'pencil', 'trash-2', 'qr-code', 'copy', 'star', 'link', 'scan-line', 'image', 'code', 'ellipsis-vertical', 'chevron-left', 'chevron-right', 'chevron-down', 'chevron-up', 'arrow-down', 'arrow-up', 'moon', 'sun', 'x', 'minus', 'refresh-cw', 'check', 'circle-alert', 'info', 'zap', 'cpu', 'split', 'route', 'server', 'languages', 'palette', 'rocket', 'file-text', 'clipboard', 'clipboard-paste', 'wifi-off', 'network', 'lock', 'ban', 'gauge', 'shuffle', 'monitor-smartphone', 'download', 'upload', 'timer', 'app-window', 'terminal', 'waypoints', 'unplug', 'cable', 'folder-open', 'eye', 'heart', 'share-2', 'triangle-alert', 'play', 'square', 'badge-check', 'earth', 'map-pin', 'bolt', 'radar', 'cast', 'eye-off', 'key-round', 'circle-check', 'circle-x', 'circle-help', 'tv', 'smartphone'];
const icons = {};
for (const n of ICONS) {
  const svg = fs.readFileSync(nm('lucide-static', 'icons', n + '.svg'), 'utf8');
  icons[n] = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/\s*\n\s*/g, '');
}
fs.writeFileSync(out('icons.js'), '// generated from lucide-static (ISC License)\nwindow.ICONS = ' + JSON.stringify(icons) + ';\n');

// countries
const wc = require(nm('world-countries'));
const countries = {};
for (const c of wc) { if (c.cca2 && Array.isArray(c.latlng) && c.latlng.length === 2) countries[c.cca2] = [Math.round(c.latlng[0] * 10) / 10, Math.round(c.latlng[1] * 10) / 10]; }
fs.writeFileSync(out('countries.json'), JSON.stringify(countries));
fs.writeFileSync(out('countries.js'), 'window.COUNTRIES = ' + JSON.stringify(countries) + ';\n');

// dotted land map: one entry per latitude row -> list of [startLon, runLength]
const landFile = out('land.js');
if (!fs.existsSync(landFile) || process.argv.includes('--force')) {
  const topo = require(nm('world-atlas', 'land-110m.json'));
  const { feature } = require(nm('topojson-client'));
  const { geoContains } = require(nm('d3-geo'));
  const land = feature(topo, topo.objects.land);
  const STEP = 1.2;
  const rows = [];
  for (let lat = 80; lat >= -56; lat -= STEP) {
    const runs = []; let start = null; let len = 0;
    for (let i = 0, lon = -180; lon < 180; lon += STEP, i++) {
      const inside = geoContains(land, [lon + 0.01, lat + 0.01]);
      if (inside) { if (start === null) { start = i; len = 1; } else len++; } else if (start !== null) { runs.push(start, len); start = null; }
    }
    if (start !== null) runs.push(start, len);
    rows.push(runs);
  }
  fs.writeFileSync(landFile, 'window.LAND = ' + JSON.stringify({ step: STEP, top: 80, rows }) + ';\n');
}

// geoip
mk(out('geo'));
fs.copyFileSync(nm('@ip-location-db', 'geo-whois-asn-country-mmdb', 'geo-whois-asn-country-ipv4.mmdb'), out('geo', 'country-ipv4.mmdb'));
console.log(`assets ready: ${nFlags} flags, ${ICONS.length} icons, ${Object.keys(countries).length} countries`);
