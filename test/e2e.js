'use strict';
// End-to-end test: starts real Xray / sing-box servers on loopback, then connects to them
// through the app's own engine (parser -> config generator -> core process) and checks
// that an HTTP request really travels through every protocol/transport/core combination.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const assert = require('assert');

process.env.SIMORGH_FORCE_RELAY = '1';
const root = path.join(__dirname, '..');
const coresDir = process.env.SIMORGH_CORES || path.join(root, 'cores');
const isWin = process.platform === 'win32';
const exe = (n) => path.join(coresDir, n + (isWin ? '.exe' : ''));
const { parseLink } = require('../src/main/parser');
const { Engine } = require('../src/main/engine');
const genX = require('../src/main/gen-xray');
const genS = require('../src/main/gen-singbox');
const nu = require('../src/main/netutil');
const { testProfiles } = require('../src/main/ping');

const U = '8f3a1b2c-1111-4222-8333-444455556666';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simorgh-e2e-'));
const children = [];
function spawn(file, args, env) {
  const c = cp.spawn(file, args, { cwd: coresDir, env: Object.assign({}, process.env, env || {}), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  c.buf = ''; c.stdout.on('data', (d) => { c.buf += d; }); c.stderr.on('data', (d) => { c.buf += d; });
  children.push(c); return c;
}
function cleanup() { for (const c of children) { try { c.kill(); } catch { /* gone */ } } }

async function main() {
  const [T, TLSP, A, B, C, D, E, F, G, H, I, J, HY, TU, SBT] = await nu.getFreePorts(15);
  // --- target web server
  const target = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('simorgh-ok ' + req.url); });
  await new Promise((r) => target.listen(T, '127.0.0.1', r));
  const targetUrl = `http://127.0.0.1:${T}/hello`;

  // --- certificates & keys
  const certJson = JSON.parse(cp.execFileSync(exe('xray'), ['tls', 'cert', '--domain=localhost', '--name=localhost', '--org=test'], { encoding: 'utf8' }));
  const certPem = certJson.certificate.join('\n') + '\n'; const keyPem = certJson.key.join('\n') + '\n';
  fs.writeFileSync(path.join(tmp, 'cert.pem'), certPem); fs.writeFileSync(path.join(tmp, 'key.pem'), keyPem);
  const xk = cp.execFileSync(exe('xray'), ['x25519'], { encoding: 'utf8' });
  const priv = /Private\s*Key:\s*(\S+)/i.exec(xk)[1];
  const pub = (/Public\s*Key:\s*(\S+)/i.exec(xk) || /Password[^:]*:\s*(\S+)/i.exec(xk))[1];

  const vless = (port, stream, flow) => ({ listen: '127.0.0.1', port, protocol: 'vless', settings: { clients: [flow ? { id: U, flow } : { id: U }], decryption: 'none' }, streamSettings: stream });
  const tlsS = { certificates: [{ certificate: certJson.certificate, key: certJson.key }] };
  const serverCfg = {
    log: { loglevel: process.env.E2E_DEBUG ? 'debug' : 'warning' },
    inbounds: [
      vless(A, { network: 'raw', security: 'reality', realitySettings: { target: `127.0.0.1:${G}`, serverNames: ['localhost'], privateKey: priv, shortIds: ['0123abcd'] } }, 'xtls-rprx-vision'),
      vless(B, { network: 'ws', wsSettings: { path: '/ws' } }),
      vless(C, { network: 'xhttp', xhttpSettings: { path: '/xh' } }),
      vless(D, { network: 'httpupgrade', httpupgradeSettings: { path: '/hu' } }),
      vless(E, { network: 'raw', rawSettings: { header: { type: 'http', response: { version: '1.1', status: '200', reason: 'OK', headers: {} } } } }),
      { listen: '127.0.0.1', port: F, protocol: 'vmess', settings: { clients: [{ id: U }] }, streamSettings: { network: 'ws', wsSettings: { path: '/vm' } } },
      { listen: '127.0.0.1', port: G, protocol: 'trojan', settings: { clients: [{ password: 'tr-pass' }] }, streamSettings: { network: 'raw', security: 'tls', tlsSettings: tlsS } },
      { listen: '127.0.0.1', port: H, protocol: 'shadowsocks', settings: { method: 'chacha20-ietf-poly1305', password: 'ss-pass', network: 'tcp,udp' } },
      vless(I, { network: 'grpc', security: 'tls', tlsSettings: tlsS, grpcSettings: { serviceName: 'svc' } }),
      vless(J, { network: 'xhttp', security: 'reality', realitySettings: { target: `127.0.0.1:${G}`, serverNames: ['localhost'], privateKey: priv, shortIds: [''] }, xhttpSettings: { path: '/xr', mode: 'auto' } }),
    ],
    outbounds: [{ protocol: 'freedom', settings: { firewall: [{ action: 'allow' }] } }],
  };
  fs.writeFileSync(path.join(tmp, 'server-xray.json'), JSON.stringify(serverCfg, null, 1));
  const xs = spawn(exe('xray'), ['run', '-c', path.join(tmp, 'server-xray.json')], { XRAY_LOCATION_ASSET: coresDir });
  const sbServer = {
    log: { level: 'warn' },
    inbounds: [
      { type: 'hysteria2', listen: '127.0.0.1', listen_port: HY, users: [{ password: 'hy-pass' }], obfs: { type: 'salamander', password: 'obfs-pass' }, tls: { enabled: true, certificate_path: path.join(tmp, 'cert.pem'), key_path: path.join(tmp, 'key.pem') } },
      { type: 'tuic', listen: '127.0.0.1', listen_port: TU, users: [{ uuid: U, password: 'tu-pass' }], congestion_control: 'bbr', tls: { enabled: true, alpn: ['h3'], certificate_path: path.join(tmp, 'cert.pem'), key_path: path.join(tmp, 'key.pem') } },
      { type: 'trojan', listen: '127.0.0.1', listen_port: SBT, users: [{ password: 'tr2' }], tls: { enabled: true, certificate_path: path.join(tmp, 'cert.pem'), key_path: path.join(tmp, 'key.pem') }, transport: { type: 'ws', path: '/tw' } },
    ],
    outbounds: [{ type: 'direct' }],
  };
  fs.writeFileSync(path.join(tmp, 'server-sb.json'), JSON.stringify(sbServer, null, 1));
  const ss = spawn(exe('sing-box'), ['run', '-c', path.join(tmp, 'server-sb.json'), '-D', tmp]);
  for (const p of [A, B, C, D, E, F, G, H, I, J, SBT]) {
    const ok = await nu.waitForPort(p, { timeout: 15000, isDead: () => xs.exitCode !== null && ss.exitCode !== null });
    if (!ok) { console.error('SERVER LOG (xray):\n' + xs.buf + '\nSERVER LOG (sing-box):\n' + ss.buf); throw new Error('test server port did not open: ' + p); }
  }
  await nu.sleep(600);

  const b64 = (s) => Buffer.from(s).toString('base64');
  const cases = [
    ['vless reality vision', `vless://${U}@127.0.0.1:${A}?type=tcp&security=reality&pbk=${pub}&sid=0123abcd&sni=localhost&fp=chrome&flow=xtls-rprx-vision#DE`, ['xray', 'singbox']],
    ['vless ws (plain)', `vless://${U}@127.0.0.1:${B}?type=ws&path=%2Fws&host=example.com#ws`, ['xray', 'singbox']],
    ['vless xhttp (plain, relay)', `vless://${U}@127.0.0.1:${C}?type=xhttp&path=%2Fxh&mode=auto#xhttp`, ['xray']],
    ['vless xhttp reality', `vless://${U}@127.0.0.1:${J}?type=xhttp&security=reality&pbk=${pub}&sni=localhost&fp=chrome&path=%2Fxr&mode=auto#xhttp-reality`, ['xray']],
    ['vless httpupgrade', `vless://${U}@127.0.0.1:${D}?type=httpupgrade&path=%2Fhu#hu`, ['xray', 'singbox']],
    ['vless tcp http header', `vless://${U}@127.0.0.1:${E}?type=tcp&headerType=http&host=example.com#tcp-http`, ['xray']],
    ['vmess ws', 'vmess://' + b64(JSON.stringify({ v: '2', ps: 'vm', add: '127.0.0.1', port: String(F), id: U, aid: '0', scy: 'auto', net: 'ws', type: 'none', host: '', path: '/vm', tls: '' })), ['xray', 'singbox']],
    ['trojan tls (insecure)', `trojan://tr-pass@127.0.0.1:${G}?security=tls&sni=localhost&allowInsecure=1#trojan`, ['singbox']],
    ['shadowsocks', `ss://${b64('chacha20-ietf-poly1305:ss-pass')}@127.0.0.1:${H}#ss`, ['xray', 'singbox']],
    ['vless grpc tls (insecure)', `vless://${U}@127.0.0.1:${I}?type=grpc&security=tls&sni=localhost&serviceName=svc&allowInsecure=1#grpc`, ['singbox']],
    ['hysteria2 + obfs', `hysteria2://hy-pass@127.0.0.1:${HY}/?insecure=1&sni=localhost&obfs=salamander&obfs-password=obfs-pass#hy2`, ['singbox']],
    ['tuic', `tuic://${U}:tu-pass@127.0.0.1:${TU}?congestion_control=bbr&alpn=h3&sni=localhost&allow_insecure=1#tuic`, ['singbox']],
    ['trojan ws tls (sing-box server)', `trojan://tr2@127.0.0.1:${SBT}?security=tls&sni=localhost&type=ws&path=%2Ftw&allowInsecure=1#trojan-ws`, ['singbox']],
  ];

  const settings = { mode: 'manual', core: 'auto', mixedPort: 0, bypassLan: false, bypassIran: true, blockAds: true, sniffing: true, logLevel: 'warning', autoReconnect: false, remoteDns: 'https://1.1.1.1/dns-query', directDns: 'local', pingMode: 'real', testUrl: targetUrl };
  const state = {};
  const ctx = { coresDir, runDir: path.join(tmp, 'run'), appExeName: '' };
  const engine = new Engine(ctx, () => settings, { get: (k) => state[k], set: (k, v) => { state[k] = v; } });
  let pass = 0; let fail = 0;
  const profiles = [];
  for (const [name, link, cores] of cases) {
    if (process.env.E2E_ONLY && !name.includes(process.env.E2E_ONLY)) continue;
    const profile = parseLink(link);
    profiles.push(profile);
    assert.deepStrictEqual([genX.supports(profile) && 'xray', genS.supports(profile) && 'singbox'].filter(Boolean).sort(), cores.slice().sort(), 'core support matrix for ' + name);
    for (const core of cores) {
      settings.core = core;
      const label = `${name} [${core}]`;
      try {
        const st = await engine.connect(profile);
        assert.strictEqual(st.state, 'connected'); assert.strictEqual(st.core, core);
        let r = null; let lastErr = null;
        for (let i = 0; i < 3 && !r; i++) { try { r = await nu.request(targetUrl, { proxyPort: st.port, timeout: 8000 }); } catch (e) { lastErr = e; await nu.sleep(400); } }
        if (!r) throw lastErr;
        assert.strictEqual(r.status, 200); assert.ok(r.body.toString().startsWith('simorgh-ok'), 'body mismatch');
        // the direct door (used to tell "my internet is down" from "the server is down") answers too
        const dr = await nu.request(targetUrl, { proxyPort: engine.directPort, timeout: 6000 }); assert.strictEqual(dr.status, 200, 'direct door');
        let counted = 0; await nu.request(targetUrl, { proxyPort: st.port, timeout: 6000, onData: (n) => { counted += n; } }); assert.ok(counted > 0, 'byte counting (speed test)');
        console.log('  ok   ' + label + '  ' + r.ms + 'ms'); pass++;
      } catch (e) {
        fail++; console.log('  FAIL ' + label + ' -> ' + (e.detail || e.message));
        console.log(engine.logs.slice(-8).map((l) => '       ' + l.text).join('\n'));
        if (process.env.E2E_DEBUG) console.log('   SERVER: ' + xs.buf.split('\n').slice(-6).join('\n   ') + '\n   SB: ' + ss.buf.split('\n').slice(-4).join('\n   '));
      } finally { await engine.disconnect(); }
    }
  }

  // --- traffic statistics (both cores)
  for (const core of ['xray', 'singbox']) {
    settings.core = core;
    const st = await engine.connect(profiles[1]);
    const seen = new Promise((resolve) => { const t = setTimeout(() => resolve(null), 6000); engine.on('stats', (x) => { if (x.totalDown > 0) { clearTimeout(t); resolve(x); } }); });
    for (let i = 0; i < 4; i++) { await nu.request(targetUrl, { proxyPort: st.port, timeout: 5000 }); await nu.sleep(300); }
    const x = await seen; engine.removeAllListeners('stats');
    if (x) { pass++; console.log(`  ok   stats [${core}] down=${x.totalDown}B`); } else { fail++; console.log(`  FAIL stats [${core}]`); }
    await engine.disconnect();
  }

  // --- batch latency test
  settings.core = 'auto';
  const results = {};
  await testProfiles(ctx, profiles, settings, (id, ms) => { results[id] = ms; });
  for (const p of profiles) {
    if (results[p.id] > 0) { pass++; console.log(`  ok   delay ${p.name} ${results[p.id]}ms`); } else { fail++; console.log(`  FAIL delay ${p.name} -> ${results[p.id]}`); }
  }
  settings.pingMode = 'tcp';
  const r2 = {};
  await testProfiles(ctx, profiles.slice(0, 3), settings, (id, ms) => { r2[id] = ms; });
  if (Object.values(r2).every((v) => v > 0)) { pass++; console.log('  ok   tcp ping'); } else { fail++; console.log('  FAIL tcp ping', r2); }

  target.close();
  console.log(`\ne2e: ${pass} passed, ${fail} failed`);
  return fail;
}

main().then((fail) => { cleanup(); setTimeout(() => process.exit(fail ? 1 : 0), 300); }, (e) => { console.error(e); cleanup(); setTimeout(() => process.exit(2), 300); });
