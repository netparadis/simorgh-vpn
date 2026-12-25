'use strict';
// TUN-mode rehearsal on Linux inside an isolated network namespace (see run.sh):
// both cores, DNS hijacking, and per-app split tunneling.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const root = path.join(__dirname, '..', '..');
const coresDir = process.env.SIMORGH_CORES || path.join(root, 'cores');
const { parseLink } = require('../../src/main/parser');
const { Engine } = require('../../src/main/engine');
const nu = require('../../src/main/netutil');

const U = '8f3a1b2c-1111-4222-8333-444455556666';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simorgh-tun-'));
let pass = 0; let fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + name + (extra ? '  ' + extra : '')); } else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); } return cond; };
const tryReq = async (url, opts) => { try { const r = await nu.request(url, Object.assign({ timeout: 8000 }, opts)); return { status: r.status, body: r.body.toString() }; } catch (e) { return { status: 0, body: '', error: e.message }; } };

async function main() {
  const [SP] = await nu.getFreePorts(1);
  fs.writeFileSync(path.join(tmp, 'server.json'), JSON.stringify({ log: { loglevel: 'info' }, inbounds: [{ listen: '127.0.0.1', port: SP, protocol: 'vless', settings: { clients: [{ id: U }], decryption: 'none' }, streamSettings: { network: 'ws', wsSettings: { path: '/ws' } } }], outbounds: [{ protocol: 'freedom' }] }));
  const server = cp.spawn(path.join(coresDir, 'xray'), ['run', '-c', path.join(tmp, 'server.json')], { cwd: coresDir, env: Object.assign({}, process.env, { XRAY_LOCATION_ASSET: coresDir }), stdio: ['ignore', 'pipe', 'pipe'] });
  let slog = ''; server.stdout.on('data', (d) => { slog += d; }); server.stderr.on('data', (d) => { slog += d; });
  if (!(await nu.waitForPort(SP, { timeout: 10000 }))) throw new Error('server did not start');
  const accepted = () => (slog.match(/ accepted /g) || []).length;
  const profile = parseLink(`vless://${U}@127.0.0.1:${SP}?type=ws&path=%2Fws#local`);
  const settings = { mode: 'tun', core: 'xray', mixedPort: 0, bypassLan: true, bypassIran: true, blockAds: true, sniffing: true, logLevel: 'warning', autoReconnect: false, remoteDns: 'tcp://8.8.4.4', directDns: '8.8.4.4', splitMode: 'off', splitApps: [], tunStack: process.env.TUN_STACK || 'mixed', tunMtu: 9000, strictRoute: true };
  const state = {};
  const engine = new Engine({ coresDir, runDir: path.join(tmp, 'run'), appExeName: '' }, () => settings, { get: (k) => state[k], set: (k, v) => { state[k] = v; } });
  const dump = () => console.log(engine.logs.slice(-10).map((l) => '       ' + l.text).join('\n'));
  const pre = await tryReq('http://8.8.4.4/');
  ok('baseline: peer reachable without tunnel', pre.body === 'tun-ok', pre.error || '');
  const rs = new (require('dns').promises.Resolver)(); rs.setServers(['8.8.4.4']);
  const base = await rs.resolve4('x.example.org').catch((e) => [e.message]);
  ok('baseline: peer dns answers', base[0] === '8.8.4.4', String(base[0]));
  try {
    for (const core of ['xray', 'singbox']) {
      settings.core = core;
      try {
        const a0 = accepted();
        const st = await engine.connect(profile);
        ok(`tun [${core}] connected`, st.state === 'connected');
        let r = null; for (let i = 0; i < 3; i++) { r = await tryReq('http://8.8.4.4/'); if (r.body === 'tun-ok') break; await nu.sleep(1000); }
        ok(`tun [${core}] ip request through tunnel`, r.body === 'tun-ok', r.error || '');
        const a1 = accepted();
        ok(`tun [${core}] traffic reached the proxy server`, a1 > a0, `accepted +${a1 - a0}`);
        const d = await tryReq('http://some-site.example.org/');
        ok(`tun [${core}] dns hijack + domain request`, d.body === 'tun-ok', d.error || '');
        if (r.body !== 'tun-ok' || d.body !== 'tun-ok') dump();
      } catch (e) { ok(`tun [${core}] connect`, false, e.detail || e.message); dump(); }
      await engine.disconnect();
      await nu.sleep(800);
      const back = await tryReq('http://8.8.4.4/');
      ok(`tun [${core}] routes restored after disconnect`, back.body === 'tun-ok', back.error || '');
    }
    // split tunneling: curl bypasses, node does not
    for (const core of ['xray', 'singbox']) {
      settings.core = core; settings.splitMode = 'exclude'; settings.splitApps = [{ name: 'curl' }];
      try {
        await engine.connect(profile);
        await nu.sleep(500);
        const h0 = accepted();
        const c = cp.spawnSync('curl', ['-s', '--max-time', '8', '--noproxy', '*', 'http://8.8.4.4/'], { encoding: 'utf8' });
        await nu.sleep(500);
        const h1 = accepted();
        ok(`split [${core}] excluded app still works`, (c.stdout || '') === 'tun-ok');
        ok(`split [${core}] excluded app bypassed the tunnel`, h1 === h0, `accepted +${h1 - h0}`);
        const n = await tryReq('http://8.8.4.4/'); await nu.sleep(500);
        ok(`split [${core}] other apps use the tunnel`, n.body === 'tun-ok' && accepted() > h1, `accepted +${accepted() - h1}`);
      } catch (e) { ok(`split [${core}]`, false, e.detail || e.message); dump(); }
      await engine.disconnect(); await nu.sleep(600);
    }
    // include mode: only curl goes through the tunnel
    settings.core = 'singbox'; settings.splitMode = 'include'; settings.splitApps = [{ name: 'curl' }];
    try {
      await engine.connect(profile); await nu.sleep(500);
      const h0 = accepted();
      const n = await tryReq('http://8.8.4.4/'); await nu.sleep(500);
      const h1 = accepted();
      ok('split include: other apps bypass', n.body === 'tun-ok' && h1 === h0, `accepted +${h1 - h0}`);
      const c = cp.spawnSync('curl', ['-s', '--max-time', '8', '--noproxy', '*', 'http://8.8.4.4/'], { encoding: 'utf8' }); await nu.sleep(500);
      ok('split include: listed app uses the tunnel', (c.stdout || '') === 'tun-ok' && accepted() > h1, `accepted +${accepted() - h1}`);
    } catch (e) { ok('split include', false, e.detail || e.message); dump(); }
    await engine.disconnect();
  } finally { await engine.disconnect().catch(() => {}); try { server.kill(); } catch { /* gone */ } }
}
main().then(() => { console.log(`\ntun-linux: ${pass} passed, ${fail} failed`); setTimeout(() => process.exit(fail ? 1 : 0), 200); }, (e) => { console.error(e); setTimeout(() => process.exit(2), 200); });
