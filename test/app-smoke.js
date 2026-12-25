'use strict';
// Launches the real application (packaged exe or `electron .`) with a prepared portable
// data folder and checks that it auto-connects and proxies traffic end to end.
// usage: node test/app-smoke.js <app command> [args...]
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const root = path.join(__dirname, '..');
const isWin = process.platform === 'win32';
const coresDir = process.env.SIMORGH_CORES || path.join(root, 'cores');
const nu = require('../src/main/netutil');
const { parseLink } = require('../src/main/parser');
const U = '8f3a1b2c-1111-4222-8333-444455556666';

(async () => {
  const tunMode = process.argv.includes('--tun');
  const cmd = process.argv[2]; const args = process.argv.slice(3).filter((a) => a !== '--tun');
  if (!cmd) { console.error('usage: node test/app-smoke.js <app> [args]'); process.exit(2); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simorgh-smoke-'));
  const [T, SP, MP] = await nu.getFreePorts(3);
  const target = http.createServer((req, res) => res.end('simorgh-ok'));
  await new Promise((r) => target.listen(T, '127.0.0.1', r));
  fs.writeFileSync(path.join(tmp, 'server.json'), JSON.stringify({ log: { loglevel: 'warning' }, inbounds: [{ listen: '127.0.0.1', port: SP, protocol: 'vless', settings: { clients: [{ id: U }], decryption: 'none' }, streamSettings: { network: 'ws', wsSettings: { path: '/ws' } } }], outbounds: [{ protocol: 'freedom', settings: { firewall: [{ action: 'allow' }] } }] }));
  const server = cp.spawn(path.join(coresDir, 'xray' + (isWin ? '.exe' : '')), ['run', '-c', path.join(tmp, 'server.json')], { cwd: coresDir, stdio: 'ignore', windowsHide: true, env: Object.assign({}, process.env, { XRAY_LOCATION_ASSET: coresDir }) });
  if (!(await nu.waitForPort(SP, { timeout: 15000 }))) throw new Error('server did not start');
  const profile = parseLink(`vless://${U}@127.0.0.1:${SP}?type=ws&path=%2Fws#smoke`);
  const data = path.join(tmp, 'data'); fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ settings: { mode: tunMode ? 'tun' : 'manual', mixedPort: MP, autoConnect: true, bypassLan: false, minimizeToTray: false }, profiles: [profile], subs: [], selectedId: profile.id, state: {} }));
  const env = Object.assign({}, process.env, { SIMORGH_DATA: data });
  if (process.env.SIMORGH_CORES) env.SIMORGH_CORES = process.env.SIMORGH_CORES;
  const app = cp.spawn(cmd, [...args, '--hidden'], { env, stdio: 'inherit', windowsHide: true });
  let result = 1;
  try {
    const up = await nu.waitForPort(MP, { timeout: 60000, isDead: () => app.exitCode !== null });
    if (!up) throw new Error('app did not open its proxy port (exit code ' + app.exitCode + ')');
    let body = '';
    for (let i = 0; i < 5; i++) { try { const r = await nu.request(`http://127.0.0.1:${T}/`, { proxyPort: MP, timeout: 6000 }); body = r.body.toString(); if (body === 'simorgh-ok') break; } catch { await nu.sleep(800); } }
    if (body !== 'simorgh-ok') throw new Error('request through the app failed');
    if (tunMode) {
      // with TUN the request needs no proxy setting at all
      let st = 0; for (let i = 0; i < 20 && st !== 204; i++) { try { st = (await nu.request('http://www.gstatic.com/generate_204', { timeout: 6000 })).status; } catch { st = 0; } if (st !== 204) await nu.sleep(1500); }
      const ad = cp.spawnSync('powershell', ['-NoProfile', '-Command', "(Get-NetAdapter -Name 'simorgh-tun*' -ErrorAction SilentlyContinue | Measure-Object).Count"], { encoding: 'utf8' });
      if (st !== 204 || !(parseInt(ad.stdout, 10) >= 1)) throw new Error(`TUN mode through the app failed (status ${st}, adapters ${String(ad.stdout).trim()})`);
      console.log('app-smoke: TUN adapter is up and direct traffic flows');
    }
    // the app itself must report "connected" (not stay in "connecting" or fall back to an error)
    let state = ''; const t0 = Date.now();
    while (Date.now() - t0 < 70000) { try { state = JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8')).state.status; } catch { state = ''; } if (state === 'connected' || state === 'disconnected') break; await nu.sleep(700); }
    if (state !== 'connected') throw new Error('app status is "' + state + '" instead of "connected"');
    await nu.sleep(3000);
    state = JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8')).state.status;
    if (state !== 'connected') throw new Error('app did not stay connected (status "' + state + '")');
    const us = JSON.parse(fs.readFileSync(path.join(data, 'usage.json'), 'utf8'));
    if (!us.profiles[profile.id] || us.profiles[profile.id].sessions !== 1) throw new Error('usage history was not recorded');
    const saved = JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8'));
    if (!Array.isArray(saved.state.pids) || !saved.state.pids.length) throw new Error('portable data folder was not used');
    console.log('app-smoke: ok (auto-connect + proxy through the real app, data kept in ' + data + ')');
    result = 0;
  } catch (e) { console.error('app-smoke: FAIL', e.message); }
  if (isWin) cp.spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }); else { try { process.kill(app.pid); } catch { /* gone */ } }
  try { server.kill(); } catch { /* gone */ }
  target.close();
  await nu.sleep(800);
  if (isWin) { cp.spawnSync('taskkill', ['/F', '/IM', 'xray.exe'], { stdio: 'ignore' }); }
  process.exit(result);
})().catch((e) => { console.error(e); process.exit(2); });
