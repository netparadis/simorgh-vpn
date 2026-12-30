'use strict';
// Live check against Cloudflare itself (needs internet): register, find an endpoint, connect with the app's
// engine and read the exit page. Cloudflare may refuse data-centre networks, so CI treats this as information.
const os = require('os'); const path = require('path'); const fs = require('fs');
const warp = require('../src/main/warp'); const nu = require('../src/main/netutil'); const { Engine } = require('../src/main/engine'); const { DEFAULT_SETTINGS } = require('../src/main/store-defaults');
(async () => {
  const ctx = { coresDir: process.env.SIMORGH_CORES || path.join(__dirname, '..', 'cores'), runDir: fs.mkdtempSync(path.join(os.tmpdir(), 'warp-')), appExeName: '' };
  const acc = await warp.register(0); console.log('registered, addresses', acc.v4, acc.v6 ? '+ v6' : '', 'reserved bytes', acc.reserved.length);
  const s = Object.assign({}, DEFAULT_SETTINGS, { mode: 'manual', mixedPort: 0, autoReconnect: false });
  const best = await warp.findEndpoint(ctx, acc, s, (i, n) => console.log(`  endpoint ${i}/${n}`)); console.log('best endpoint', JSON.stringify(best)); if (!best) throw new Error('no endpoint answered');
  const st = {}; const e = new Engine(ctx, () => s, { get: (k) => st[k], set: (k, v) => { st[k] = v; } });
  const c = await e.connect(warp.profileFor(acc, best.host, best.port));
  // by name: also proves that names are resolved through the tunnel
  const r = await nu.request('https://www.cloudflare.com/cdn-cgi/trace', { proxyPort: c.port, timeout: 15000 }); const t = r.body.toString();
  console.log((/warp=\w+/.exec(t) || ['no warp line'])[0], (/loc=\w+/.exec(t) || [''])[0], r.ms + 'ms'); await e.disconnect(); if (!/warp=(on|plus)/.test(t)) throw new Error('exit is not WARP');
  console.log('WARP live: ok'); process.exit(0);
})().catch((e) => { console.log('WARP live: FAILED', e.message); process.exit(1); });
