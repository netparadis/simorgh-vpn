'use strict';
// Runs the Android WebView bundle (shared logic + android-main) inside Node with a fake
// native bridge that starts the real Linux cores, so the Android code path is tested
// end to end before it ever reaches a device.
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const nu = require('../src/main/netutil');
const root = path.join(__dirname, '..');
const coresDir = process.env.SIMORGH_CORES || path.join(root, 'cores');
const exe = (n) => path.join(coresDir, n + (process.platform === 'win32' ? '.exe' : ''));
const U = '8f3a1b2c-1111-4222-8333-444455556666';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simorgh-and-'));
let pass = 0; let fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + name + (extra ? '  ' + extra : '')); } else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); } };
const kids = [];
const spawn = (file, args) => { const c = cp.spawn(file, args, { cwd: coresDir, env: Object.assign({}, process.env, { XRAY_LOCATION_ASSET: coresDir }), stdio: ['ignore', 'pipe', 'pipe'] }); c.buf = ''; c.stdout.on('data', (d) => { c.buf += d; }); c.stderr.on('data', (d) => { c.buf += d; }); kids.push(c); return c; };

(async () => {
  cp.execFileSync(process.execPath, [path.join(root, 'scripts', 'build-android-www.js')], { stdio: 'ignore' });
  const ports = await nu.getFreePorts(90);
  const [T, SP, HY, SUBP] = ports.splice(0, 4);
  const target = http.createServer((req, res) => res.end('simorgh-ok')); await new Promise((r) => target.listen(T, '127.0.0.1', r));
  const cert = JSON.parse(cp.execFileSync(exe('xray'), ['tls', 'cert', '--domain=localhost'], { encoding: 'utf8' }));
  fs.writeFileSync(path.join(tmp, 'c.pem'), cert.certificate.join('\n') + '\n'); fs.writeFileSync(path.join(tmp, 'k.pem'), cert.key.join('\n') + '\n');
  fs.writeFileSync(path.join(tmp, 'sx.json'), JSON.stringify({ log: { loglevel: 'warning' }, inbounds: [{ listen: '127.0.0.1', port: SP, protocol: 'vless', settings: { clients: [{ id: U }], decryption: 'none' }, streamSettings: { network: 'ws', wsSettings: { path: '/ws' } } }], outbounds: [{ protocol: 'freedom', settings: { firewall: [{ action: 'allow' }] } }] }));
  fs.writeFileSync(path.join(tmp, 'ss.json'), JSON.stringify({ log: { level: 'warn' }, inbounds: [{ type: 'hysteria2', listen: '127.0.0.1', listen_port: HY, users: [{ password: 'hy' }], tls: { enabled: true, certificate_path: path.join(tmp, 'c.pem'), key_path: path.join(tmp, 'k.pem') } }], outbounds: [{ type: 'direct' }] }));
  spawn(exe('xray'), ['run', '-c', path.join(tmp, 'sx.json')]); spawn(exe('sing-box'), ['run', '-c', path.join(tmp, 'ss.json'), '-D', tmp]);
  if (!(await nu.waitForPort(SP, { timeout: 15000 }))) throw new Error('server did not start');
  await nu.sleep(800);
  const L1 = `vless://${U}@127.0.0.1:${SP}?type=ws&path=%2Fws#%F0%9F%87%A9%F0%9F%87%AA%20Android%20One`;
  const L2 = `hysteria2://hy@127.0.0.1:${HY}/?insecure=1&sni=localhost#Finland%20Two`;
  const sub = http.createServer((req, res) => { res.writeHead(200, { 'subscription-userinfo': 'upload=1; download=2; total=100; expire=1900000000', 'profile-title': 'base64:' + Buffer.from('اشتراک تست').toString('base64') }); res.end(Buffer.from(L2 + '\n').toString('base64')); });
  await new Promise((r) => sub.listen(SUBP, '127.0.0.1', r));

  // ---- fake native bridge
  const files = {}; const procs = {}; let clip = ''; let vpn = { state: 'idle' }; let ctx;
  const cb = (id, obj) => setImmediate(() => ctx.window.__nativeCb(id, JSON.stringify(obj)));
  const runCore = (core, config, tag) => { const f = path.join(tmp, tag + '.json'); fs.writeFileSync(f, config); const c = spawn(exe(core === 'xray' ? 'xray' : 'sing-box'), core === 'xray' ? ['run', '-c', f] : ['run', '-c', f, '-D', tmp]); procs[tag] = c; return c; };
  const Native = {
    info: () => JSON.stringify({ version: '1.1.0', dataDir: tmp, geoDir: coresDir, dns: ['8.8.8.8'], vpnPrepared: true, versions: { xray: 'test', singbox: 'test' } }),
    readFile: (n) => files[n] || '', writeFile: (n, t) => { files[n] = t; }, exists: (p) => fs.existsSync(p), freePort: () => ports.pop(),
    http: (id, url, proxyPort, headers, timeout) => { nu.request(url, { proxyPort, timeout, headers: JSON.parse(headers || '{}') }).then((r) => cb(id, { status: r.status, headers: r.headers, body: r.body.toString('utf8') }), (e) => cb(id, { error: e.message })); },
    tcpPing: (id, host, port, timeout) => { nu.tcpPing(host, port, timeout).then((ms) => cb(id, { ms })); },
    startVpn: (json) => { const o = JSON.parse(json); const c = runCore(o.core, o.config, 'vpn'); vpn = { state: 'starting' }; nu.waitForPort(o.socksPort, { timeout: 15000, isDead: () => c.exitCode !== null }).then((up) => { vpn = up ? { state: 'connected', since: Date.now(), socksPort: o.socksPort, profileId: o.profileId, core: o.core, up: 0, down: 0 } : { state: 'idle' }; ctx.window.__nativeEvent('vpn', JSON.stringify(up ? vpn : { state: 'error', code: 'START_FAILED', detail: c.buf.slice(-300) })); }); },
    stopVpn: () => { if (procs.vpn) { try { procs.vpn.kill(); } catch { /* gone */ } } vpn = { state: 'idle' }; setImmediate(() => ctx.window.__nativeEvent('vpn', JSON.stringify({ state: 'idle' }))); },
    vpnState: () => { if (vpn.state === 'connected') { vpn.up += 1000; vpn.down += 50000; } return JSON.stringify(vpn); },
    startCore: (tag, core, config) => { runCore(core, config, tag); return true; }, stopCore: (tag) => { if (procs[tag]) { try { procs[tag].kill(); } catch { /* gone */ } } },
    logs: () => '[]', clearLogs: () => {}, clipRead: () => clip, clipWrite: (t) => { clip = t; }, openUrl: () => {}, openVpnSettings: () => {}, shareText: () => {},
    listApps: (id) => cb(id, [{ pkg: 'com.example.app', name: 'Example', system: false }]), scanQr: (id) => cb(id, { text: L1 }),
  };
  const window = { Native, COUNTRIES: JSON.parse(fs.readFileSync(path.join(root, 'src', 'renderer', 'assets', 'countries.json'), 'utf8')), addEventListener: () => {}, crypto: require('crypto').webcrypto };
  window.window = window;
  ctx = vm.createContext({ window, Native, document: { addEventListener: () => {}, hidden: false }, console, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, atob, btoa, TextEncoder, TextDecoder, URL, Intl, Promise });
  vm.runInContext(fs.readFileSync(path.join(root, 'android', 'app', 'src', 'main', 'assets', 'www', 'bundle.js'), 'utf8'), ctx, { filename: 'bundle.js' });
  const api = ctx.window.api; const events = []; api.on((t, p) => events.push([t, p]));
  const lastStatus = () => { for (let i = events.length - 1; i >= 0; i--) if (events[i][0] === 'status') return events[i][1]; return {}; };

  try {
    let st = await api.invoke('state:get');
    ok('initial state', st.platform === 'android' && st.profiles.length === 0 && st.settings.mode === 'vpn');
    await api.invoke('settings:set', { bypassLan: false, testUrl: `http://127.0.0.1:${T}/` });
    clip = '\u200f ' + L1;
    const peek = await api.invoke('clipboard:peek');
    ok('clipboard peek', !!peek && peek.kind === 'config' && peek.country === 'DE');
    const imp = await api.invoke('import:clipboard');
    st = await api.invoke('state:get');
    ok('import from clipboard', imp.added === 1 && st.profiles.length === 1 && st.profiles[0].country === 'DE' && st.profiles[0].name === 'Android One', JSON.stringify(st.profiles[0] && st.profiles[0].name));
    const dupe = await api.invoke('import:qrCamera');
    ok('QR import reports duplicate', dupe.added === 0 && dupe.dup === 1);
    const sr = await api.invoke('subs:add', { url: `http://127.0.0.1:${SUBP}/sub`, name: '' });
    st = await api.invoke('state:get');
    ok('subscription add', sr.ok && sr.count === 1 && st.subs[0].name === 'اشتراک تست' && st.subs[0].info.total === 100 && st.profiles.length === 2, JSON.stringify(sr));
    const [p1, p2] = st.profiles;
    ok('core selection', p1.core === 'xray' && p2.core === 'singbox' && p2.country === 'FI');
    await api.invoke('profiles:export', [p1.id]); ok('copy link', clip === L1);
    const qr = await api.invoke('profiles:qr', p1.id); ok('QR data url', !!qr && /^data:image\/svg\+xml;base64,/.test(qr.dataUrl || ''), qr && qr.dataUrl ? '' : JSON.stringify(qr));

    for (const [id, core] of [[p1.id, 'xray'], [p2.id, 'singbox']]) {
      const r = await api.invoke('conn:connect', id);
      const s2 = lastStatus();
      ok(`connect [${core}]`, r.ok && s2.state === 'connected' && s2.core === core, JSON.stringify(r));
      if (r.ok) {
        let body = ''; for (let i = 0; i < 4 && body !== 'simorgh-ok'; i++) { try { body = (await nu.request(`http://127.0.0.1:${T}/`, { proxyPort: s2.port, timeout: 6000 })).body.toString(); } catch { await nu.sleep(500); } }
        ok(`traffic through tunnel core [${core}]`, body === 'simorgh-ok');
        await nu.sleep(2600);
        ok(`delay measured [${core}]`, lastStatus().delay > 0, 'delay ' + lastStatus().delay);
        ok(`speed events [${core}]`, events.some(([t, p]) => t === 'stats' && p.down > 0));
      }
      await api.invoke('conn:disconnect');
      ok(`disconnect [${core}]`, lastStatus().state === 'disconnected');
    }
    const us = await api.invoke('usage:get');
    const today = Object.values(us.days)[0] || { by: {} };
    ok('usage recorded per config', today.down > 0 && today.by[p1.id] && today.by[p1.id].down > 0 && us.profiles[p1.id].sessions === 1 && us.names[p1.id].name === 'Android One');
    ok('usage persisted to storage', /"sessions":1/.test(files['usage.json'] || ''));

    events.length = 0;
    await api.invoke('ping:run', null);
    const pings = {}; for (const [t, p] of events) if (t === 'ping') pings[p.id] = p.ms;
    ok('real-delay test, both cores', pings[p1.id] > 0 && pings[p2.id] > 0, JSON.stringify(Object.values(pings)));
    await api.invoke('settings:set', { pingMode: 'tcp' }); events.length = 0;
    await api.invoke('ping:run', [p1.id]);
    ok('tcp ping', events.some(([t, p]) => t === 'ping' && p.id === p1.id && p.ms > 0));

    await api.invoke('settings:set', { core: 'singbox' });
    const r3 = await api.invoke('conn:connect', p1.id);
    ok('forced sing-box core', r3.ok && lastStatus().core === 'singbox');
    const rr = await api.invoke('settings:set', { blockAds: true });
    ok('settings change reconnects', rr.reconnected === true && rr.connect.ok && lastStatus().state === 'connected');
    await api.invoke('conn:disconnect');
    const apps = await api.invoke('apps:list'); ok('app list bridge', apps.length === 1 && apps[0].pkg === 'com.example.app');
    await api.invoke('profiles:delete', [p1.id]); st = await api.invoke('state:get');
    ok('delete + persistence', st.profiles.length === 1 && JSON.parse(files['config.json'] || '{}').subs.length === 1 || (await nu.sleep(600), JSON.parse(files['config.json']).profiles.length === 1));
  } catch (e) { fail++; console.error(e); }
  for (const k of kids) { try { k.kill(); } catch { /* gone */ } }
  target.close(); sub.close();
  console.log(`\nandroid-main: ${pass} passed, ${fail} failed`);
  setTimeout(() => process.exit(fail ? 1 : 0), 300);
})().catch((e) => { console.error(e); for (const k of kids) { try { k.kill(); } catch { /* gone */ } } setTimeout(() => process.exit(2), 300); });
