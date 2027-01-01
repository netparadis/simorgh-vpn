'use strict';
// macOS-only integration test: system proxy on every network service, proxy mode through the engine
// with both cores, the shared door, the leak test and the login item - against a local Xray server.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');

if (process.platform !== 'darwin') { console.log('mac test skipped on ' + process.platform); process.exit(0); }
const root = path.join(__dirname, '..');
const coresDir = process.env.SIMORGH_CORES || path.join(root, 'cores');
const { parseLink } = require('../src/main/parser');
const { Engine } = require('../src/main/engine');
const nu = require('../src/main/netutil');
const sysproxy = require('../src/main/sysproxy');
const autostart = require('../src/main/autostart');
const share = require('../src/main/share');
const leak = require('../src/main/leak');

const U = '8f3a1b2c-1111-4222-8333-444455556666';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'paradis-mac-'));
const URL204 = 'http://www.gstatic.com/generate_204';
let pass = 0; let fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + name + (extra ? '  ' + extra : '')); } else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); } return cond; };
const tryReq = async (url, opts) => { try { return await nu.request(url, Object.assign({ timeout: 8000 }, opts)); } catch (e) { return { status: 0, error: e.message }; } };
const scutil = () => cp.execFileSync('scutil', ['--proxy'], { encoding: 'utf8' });
const field = (out, k) => { const m = new RegExp('\\b' + k + ' : (\\S+)').exec(out); return m ? m[1] : ''; };

async function main() {
  console.log('macOS', cp.execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(), process.arch);
  const [SP] = await nu.getFreePorts(1);
  fs.writeFileSync(path.join(tmp, 'server.json'), JSON.stringify({ log: { loglevel: 'info' }, inbounds: [{ listen: '127.0.0.1', port: SP, protocol: 'vless', settings: { clients: [{ id: U }], decryption: 'none' }, streamSettings: { network: 'ws', wsSettings: { path: '/ws' } } }], outbounds: [{ protocol: 'freedom' }] }));
  const server = cp.spawn(path.join(coresDir, 'xray'), ['run', '-c', path.join(tmp, 'server.json')], { cwd: coresDir, env: Object.assign({}, process.env, { XRAY_LOCATION_ASSET: coresDir }), stdio: ['ignore', 'pipe', 'pipe'] });
  let slog = ''; server.stdout.on('data', (d) => { slog += d; }); server.stderr.on('data', (d) => { slog += d; });
  if (!(await nu.waitForPort(SP, { timeout: 15000, isDead: () => server.exitCode !== null }))) { console.log(slog); throw new Error('local server did not start'); }
  const accepted = () => (slog.match(/ accepted /g) || []).length;
  const profile = parseLink(`vless://${U}@127.0.0.1:${SP}?type=ws&path=%2Fws#local`);
  const settings = { mode: 'proxy', core: 'xray', mixedPort: 0, bypassLan: true, bypassIran: true, blockAds: false, sniffing: true, logLevel: 'warning', autoReconnect: false, remoteDns: 'https://1.1.1.1/dns-query', directDns: 'local', pingMode: 'real', testUrl: URL204, share: true, sharePort: 10810, shareAuth: false };
  const state = {};
  const engine = new Engine({ coresDir, runDir: path.join(tmp, 'run'), appExeName: '' }, () => settings, { get: (k) => state[k], set: (k, v) => { state[k] = v; } });
  // Iranian destinations must stay out of the tunnel, asked by address or by a name that is hosted there
  const IR = '79.175.185.115'; const IRNAME = IR + '.sslip.io';
  const irResolvable = await require('dns').promises.resolve4(IRNAME).then((a) => a.includes(IR), () => false);
  const sawIran = (from) => slog.slice(from).split('\n').filter((l) => / accepted /.test(l) && l.includes(IR)).length;
  const dump = () => console.log(engine.logs.slice(-14).map((l) => '       ' + l.text).join('\n'));
  const lan = (share.lanAddresses()[0] || { address: '127.0.0.1' }).address;
  const viaShare = (port, auth) => new Promise((resolve) => { const rq = http.get({ host: lan, port, path: URL204, agent: false, timeout: 8000, headers: auth ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(auth).toString('base64') } : {} }, (r) => { r.resume(); resolve(r.statusCode); }); rq.on('timeout', () => rq.destroy(new Error('timeout'))); rq.on('error', (e) => resolve(e.message)); });

  try {
    // ---- A. system proxy: set on every service, restored exactly
    const before = await sysproxy.get(); const svcs = Object.keys(before.services);
    ok('network services found', svcs.length > 0, svcs.join(', '));
    const s1 = await sysproxy.set(23456); let sc = scutil();
    ok('system proxy set (web, secure web, SOCKS)', s1.ok && field(sc, 'HTTPEnable') === '1' && field(sc, 'HTTPPort') === '23456' && field(sc, 'HTTPSEnable') === '1' && field(sc, 'HTTPSPort') === '23456' && field(sc, 'SOCKSEnable') === '1' && field(sc, 'SOCKSPort') === '23456' && field(sc, 'HTTPProxy') === '127.0.0.1', sc.replace(/\s+/g, ' ').slice(0, 300));
    const mid = await sysproxy.get();
    ok('every service carries the proxy and the local exceptions', svcs.every((s) => mid.services[s].web.on && mid.services[s].web.port === 23456 && mid.services[s].socks.on && mid.services[s].bypass.includes('192.168.0.0/16')));
    await sysproxy.restore(s1.prev); sc = scutil(); const after = await sysproxy.get();
    // (macOS keeps the last server name of a switched-off proxy; what matters is that it is off and the exceptions are the old ones)
    const shape = (x) => JSON.stringify(Object.keys(x.services).map((k) => [k, x.services[k].web.on, x.services[k].secure.on, x.services[k].socks.on, x.services[k].bypass]));
    ok('system proxy restored', field(sc, 'HTTPEnable') !== '1' && field(sc, 'HTTPSEnable') !== '1' && field(sc, 'SOCKSEnable') !== '1' && shape(after) === shape(before), shape(after));
    // a proxy the user had before stays theirs
    const one = svcs[0];
    cp.execFileSync('networksetup', ['-setwebproxy', one, 'proxy.example.com', '3128']);
    const s2 = await sysproxy.set(23457); await sysproxy.restore(s2.prev); const kept = await sysproxy.get();
    ok('a proxy that was there before is put back', kept.services[one].web.on && kept.services[one].web.server === 'proxy.example.com' && kept.services[one].web.port === 3128, JSON.stringify(kept.services[one].web));
    cp.execFileSync('networksetup', ['-setwebproxystate', one, 'off']);

    // ---- B. proxy mode through the engine, both cores
    for (const core of ['xray', 'singbox']) {
      settings.core = core;
      try {
        const a0 = accepted();
        const st = await engine.connect(profile);
        sc = scutil();
        ok(`proxy mode [${core}] system proxy points at the app`, field(sc, 'HTTPPort') === String(st.port) && field(sc, 'SOCKSPort') === String(st.port), 'port ' + st.port);
        const r = await tryReq(URL204, { proxyPort: st.port });
        ok(`proxy mode [${core}] request`, r.status === 204, 'status ' + r.status + ' ' + (r.ms || r.error));
        const h = await tryReq('https://www.cloudflare.com/cdn-cgi/trace', { proxyPort: st.port });
        ok(`proxy mode [${core}] https`, h.status === 200, 'status ' + h.status);
        // a program that follows the system proxy (curl does when told to read it from the system: use the HTTP proxy the system reports)
        const sys = cp.spawnSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '10', '-x', `http://${field(sc, 'HTTPProxy')}:${field(sc, 'HTTPPort')}`, URL204], { encoding: 'utf8' });
        ok(`proxy mode [${core}] traffic follows the system setting`, sys.stdout.trim() === '204' && accepted() > a0, 'curl ' + sys.stdout.trim() + ', accepted +' + (accepted() - a0));
        const sh = await viaShare(st.sharePort);
        ok(`proxy mode [${core}] shared door on ${lan}:${st.sharePort}`, st.sharePort > 0 && sh === 204, 'status ' + sh);
        {
          const m = slog.length;
          await tryReq(`http://${IR}/`, { proxyPort: st.port, timeout: 4000 }); if (irResolvable) await tryReq(`http://${IRNAME}/`, { proxyPort: st.port, timeout: 4000 });
          const a2 = accepted(); await tryReq(URL204, { proxyPort: st.port }); await nu.sleep(500);
          ok(`proxy mode [${core}] Iranian destinations go direct (by address${irResolvable ? ' and by name' : ', name not resolvable here'})`, sawIran(m) === 0 && accepted() > a2, `seen by the server: ${sawIran(m)}`);
        }
        let lk = await leak.run({ connected: true, mode: 'manual', port: st.port, directPort: engine.directPort });
        if (!lk.dns.servers.length) lk = await leak.run({ connected: true, mode: 'manual', port: st.port, directPort: engine.directPort });
        ok(`proxy mode [${core}] leak test`, lk.road === 'port' && !!lk.ip.seen && lk.dns.servers.length > 0, JSON.stringify({ ip: lk.ip, v6: lk.v6, dns: lk.dns }));
      } catch (e) { ok(`proxy mode [${core}] connect`, false, (e.detail || e.message)); dump(); }
      await engine.disconnect();
      sc = scutil();
      ok(`proxy mode [${core}] cleanup`, field(sc, 'HTTPEnable') !== '1' && field(sc, 'SOCKSEnable') !== '1');
    }
    // sharing behind a password
    Object.assign(settings, { core: 'xray', shareAuth: true, shareUser: 'paradis', sharePass: 'pw12345' });
    try {
      const st = await engine.connect(profile);
      const a = await viaShare(st.sharePort); const b = await viaShare(st.sharePort, 'paradis:pw12345');
      ok('shared door with a password', a !== 204 && b === 204, `without ${a}, with ${b}`);
    } catch (e) { ok('shared door with a password', false, e.detail || e.message); dump(); }
    await engine.disconnect();

    // ---- C. open at login
    const names = { agent: 'com.paradis.citest' };
    const file = path.join(os.homedir(), 'Library', 'LaunchAgents', names.agent + '.plist');
    const exe1 = '/Applications/Paradis.app/Contents/MacOS/Paradis'; const exe2 = path.join(tmp, 'جای دیگر & co', 'Paradis.app', 'Contents', 'MacOS', 'Paradis');
    await autostart.disable(names);
    const e1 = await autostart.enable(exe1, names); const c1 = await autostart.current(names);
    const lint = cp.spawnSync('plutil', ['-lint', file], { encoding: 'utf8' });
    ok('login item written and valid', e1.ok && e1.kind === 'agent' && c1.run && c1.run.exe === exe1 && c1.run.args === '--autostart' && lint.status === 0, lint.stdout.trim());
    const same = await autostart.sync(true, exe1, names); const moved = await autostart.sync(true, exe2, names); const c2 = await autostart.current(names);
    ok('login item repaired after the app was moved', same.changed === false && moved.changed === true && c2.run.exe === exe2 && cp.spawnSync('plutil', ['-lint', file]).status === 0, JSON.stringify(c2));
    const off = await autostart.sync(false, exe2, names);
    ok('login item removed', off.ok && !fs.existsSync(file));
  } finally {
    await engine.disconnect().catch(() => {});
    try { server.kill(); } catch { /* gone */ }
  }
  console.log(`\nmac: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
