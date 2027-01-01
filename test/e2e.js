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
  const target = http.createServer((req, res) => { if (req.url.includes('slow')) { setTimeout(() => res.end('x'), 4000); return; } res.writeHead(200, { 'content-type': 'text/plain' }); res.end('simorgh-ok ' + req.url); });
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
  // --- two-server chains: every request must really pass through the first server
  const byName = (n) => profiles.find((p) => p.name === n);
  const fronts = [['ws', 'DE', ['xray', 'singbox']], ['DE', 'ws', ['xray', 'singbox']], ['xhttp', 'ws', ['xray']], ['ws', 'xhttp', ['xray']], ['hy2', 'ws', ['singbox']], ['ws', 'hy2', ['singbox']], ['vm', 'ss', ['xray', 'singbox']], ['tuic', 'DE', ['singbox']]];
  if (!process.env.E2E_ONLY) {
    const [WGP] = await nu.getFreePorts(1); const warp = require('../src/main/warp'); const sk = warp.newKeys(); const cl = warp.newKeys();
    // a WireGuard server that forwards everything to the test web server
    fs.writeFileSync(path.join(tmp, 'server-wg.json'), JSON.stringify({ log: { level: 'info' }, endpoints: [{ type: 'wireguard', tag: 'wg', address: ['10.9.0.1/32'], private_key: sk.privateKey, listen_port: WGP, peers: [{ public_key: cl.publicKey, allowed_ips: ['10.9.0.2/32'] }] }], outbounds: [{ type: 'direct', tag: 'd' }], route: { final: 'd', rules: [{ action: 'route-options', override_address: '127.0.0.1', override_port: T }] } }));
    const wgs = spawn(exe('sing-box'), ['run', '-c', path.join(tmp, 'server-wg.json'), '-D', tmp]); await nu.sleep(1500);
    const wg = warp.profileFor({ privateKey: cl.privateKey, peerKey: sk.publicKey, v4: '10.9.0.2', v6: '', reserved: [] }, '127.0.0.1', WGP); wg.name = 'wg-noise'; profiles.push(wg);
    const plainWg = Object.assign({}, wg, { id: 'pw', name: 'wg', wg: Object.assign({}, wg.wg, { noise: false }) }); profiles.push(plainWg);
    // (sing-box binds WireGuard to the real network card, so it cannot reach this loopback server directly)
    fronts.push(['wg-noise', null, ['xray']], ['wg', null, ['xray']], ['wg-noise', 'ws', ['xray', 'singbox']]);
    for (const [name, via, cores] of fronts) for (const core of cores) {
      settings.core = core; const p = byName(name); const front = via ? byName(via) : null; const label = `chain ${via || '-'} > ${name} [${core}]`;
      try {
        const st = await engine.connect(p, { front }); assert.strictEqual(st.core, core);
        const url = name.startsWith('wg') ? 'http://10.99.0.1/hello' : targetUrl;
        let r = null; let err = null; for (let i = 0; i < 3 && !r; i++) { try { r = await nu.request(url, { proxyPort: st.port, timeout: 8000 }); } catch (e) { err = e; await nu.sleep(400); } }
        if (!r) throw err; assert.ok(r.body.toString().startsWith('simorgh-ok'), 'body: ' + r.body.toString().slice(0, 80));
        if (front) {
          // cut the first server's address: nothing may get through any more
          await engine.disconnect(); const st2 = await engine.connect(p, { front: Object.assign({}, front, { port: 9 }) });
          const leaked = await nu.request(url, { proxyPort: st2.port, timeout: 2500 }).then((x) => x.status === 200, () => false); assert.ok(!leaked, 'went around the first server');
        }
        console.log('  ok   ' + label); pass++;
      } catch (e) { fail++; console.log('  FAIL ' + label + ' -> ' + (e.detail || e.message)); console.log(engine.logs.slice(-8).map((l) => '       ' + l.text).join('\n') + '\n' + wgs.buf.split('\n').slice(-4).join('\n')); } finally { await engine.disconnect(); }
    }
    settings.core = 'auto';
    // noise: the first packets on the wire are random ones, not a 148-byte WireGuard handshake
    const dgram = require('dgram'); const sock = dgram.createSocket('udp4'); const sizes = []; sock.on('message', (b) => sizes.push([b.length, b[0]])); await new Promise((r) => sock.bind(0, '127.0.0.1', r));
    const stN = await engine.connect(Object.assign({}, wg, { port: sock.address().port })); await nu.request('http://10.99.0.1/', { proxyPort: stN.port, timeout: 1500 }).catch(() => {}); await engine.disconnect(); sock.close();
    if (sizes.length >= 3 && sizes[0][0] < 100 && sizes.some((x) => x[0] === 148 && x[1] === 1)) { pass++; console.log('  ok   WireGuard noise ' + JSON.stringify(sizes.slice(0, 4))); } else { fail++; console.log('  FAIL noise ' + JSON.stringify(sizes)); }
    // latency test of chained configs goes through both servers, and a deleted first server is a failure
    const chained = [Object.assign({}, byName('ws'), { id: 'c1', via: byName('DE').id }), Object.assign({}, byName('ws'), { id: 'c2', via: 'gone' }), Object.assign({}, byName('hy2'), { id: 'c3', via: byName('ws').id })];
    const cr = {}; await testProfiles(Object.assign({ find: (id) => profiles.find((x) => x.id === id) }, ctx), chained, settings, (id, ms) => { cr[id] = ms; });
    if (cr.c1 > 0 && cr.c2 === -1 && cr.c3 > 0) { pass++; console.log('  ok   delay of chains ' + JSON.stringify(cr)); } else { fail++; console.log('  FAIL delay of chains', cr); }
  }
  // --- Iranian and local destinations stay out of the tunnel, whether a program asks by name (system proxy,
  //     local port, shared door) or by address (what TUN and Android connections look like)
  {
    const net = require('net');
    const TABLE = { 'iran-hosted.ptest.org': '79.175.185.115', 'abroad.ptest.org': '93.184.216.34', 'lan.ptest.org': '192.168.77.7' };
    const asked = [];
    // a tiny DNS-over-TCP server: the "remote DNS" of this test, reached through the tunnel
    const dns = net.createServer((sock) => { let buf = Buffer.alloc(0); sock.on('error', () => {}); sock.on('data', (d) => { buf = Buffer.concat([buf, d]); while (buf.length >= 2 && buf.length >= 2 + buf.readUInt16BE(0)) { const q = buf.subarray(2, 2 + buf.readUInt16BE(0)); buf = buf.subarray(2 + q.length);
      let i = 12; const labels = []; while (q[i]) { labels.push(q.subarray(i + 1, i + 1 + q[i]).toString()); i += q[i] + 1; } const name = labels.join('.').toLowerCase(); const type = q.readUInt16BE(i + 1); const qEnd = i + 5; asked.push(name);
      const ip = TABLE[name]; const h = Buffer.from(q.subarray(0, 12)); h[2] = 0x81; h[3] = ip ? 0x80 : 0x83; h.writeUInt16BE(1, 4); h.writeUInt16BE(ip && type === 1 ? 1 : 0, 6); h.writeUInt16BE(0, 8); h.writeUInt16BE(0, 10);
      const parts = [h, q.subarray(12, qEnd)]; if (ip && type === 1) parts.push(Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, ...ip.split('.').map(Number)]));
      const r = Buffer.concat(parts); const l = Buffer.alloc(2); l.writeUInt16BE(r.length); sock.write(Buffer.concat([l, r])); } }); });
    const [RS, RD] = await nu.getFreePorts(2);
    await new Promise((r) => dns.listen(RD, '127.0.0.1', r));
    fs.writeFileSync(path.join(tmp, 'server-route.json'), JSON.stringify({ log: { loglevel: 'info' }, inbounds: [{ listen: '127.0.0.1', port: RS, protocol: 'vless', settings: { clients: [{ id: U }], decryption: 'none' }, streamSettings: { network: 'ws', wsSettings: { path: '/ws' } } }], outbounds: [{ protocol: 'freedom', settings: { firewall: [{ action: 'allow' }] } }] }));
    const rs = spawn(exe('xray'), ['run', '-c', path.join(tmp, 'server-route.json')], { XRAY_LOCATION_ASSET: coresDir });
    await nu.waitForPort(RS, { timeout: 15000 });
    const rp = parseLink(`vless://${U}@127.0.0.1:${RS}?type=ws&path=%2Fws#route`);
    const saved = Object.assign({}, settings);
    // where did a request for this host go? 'tunnel' = the server saw it
    const went = async (port, host) => {
      const mark = rs.buf.length; asked.length = 0;
      await nu.request(`http://${host}/`, { proxyPort: port, timeout: 2500 }).catch(() => null);
      await nu.sleep(350);
      const seen = (rs.buf.slice(mark).match(/accepted \S+/g) || []).filter((x) => !x.endsWith(':' + RD));
      return { via: seen.length ? 'tunnel' : 'direct', seen: seen.join(' '), asked: asked.slice() };
    };
    for (const core of ['xray', 'singbox']) {
      try {
        Object.assign(settings, { core, bypassLan: true, bypassIran: true, blockAds: false, remoteDns: `tcp://127.0.0.1:${RD}`, logLevel: 'info' });
        let st = await engine.connect(rp);
        const r = {};
        for (const h of ['iran-hosted.ptest.org', 'abroad.ptest.org', 'lan.ptest.org', '79.175.185.115', '93.184.216.34', 'some-shop.ir']) r[h] = await went(st.port, h);
        await engine.disconnect();
        const checks = {
          'a name hosted in Iran goes direct': r['iran-hosted.ptest.org'].via === 'direct' && r['iran-hosted.ptest.org'].asked.includes('iran-hosted.ptest.org'),
          'a name hosted abroad goes through the tunnel': r['abroad.ptest.org'].via === 'tunnel',
          'a name on the local network goes direct': r['lan.ptest.org'].via === 'direct',
          'an Iranian address goes direct': r['79.175.185.115'].via === 'direct',
          'a foreign address goes through the tunnel': r['93.184.216.34'].via === 'tunnel' && r['93.184.216.34'].seen.includes('93.184.216.34'),
          'an .ir name goes direct': r['some-shop.ir'].via === 'direct',
        };
        // Xray keeps the name on the way to the server
        if (core === 'xray') checks['the name itself travels to the server'] = r['abroad.ptest.org'].seen.includes('abroad.ptest.org');
        // with the option off, Iran is no exception
        Object.assign(settings, { bypassIran: false });
        st = await engine.connect(rp); const off = await went(st.port, 'iran-hosted.ptest.org'); const offIp = await went(st.port, '79.175.185.115'); await engine.disconnect();
        checks['with "Iran direct" off everything uses the tunnel'] = off.via === 'tunnel' && offIp.via === 'tunnel';
        // "local" as remote DNS: nothing is looked up for routing, and the connection still works
        Object.assign(settings, { bypassIran: true, remoteDns: 'local' });
        st = await engine.connect(rp); const loc = await went(st.port, 'abroad.ptest.org'); const locIp = await went(st.port, '79.175.185.115'); await engine.disconnect();
        checks['with the system DNS as remote DNS, names use the tunnel and Iranian addresses stay direct'] = loc.via === 'tunnel' && locIp.via === 'direct';
        for (const [name, good] of Object.entries(checks)) { if (good) { pass++; console.log(`  ok   routing [${core}] ${name}`); } else { fail++; console.log(`  FAIL routing [${core}] ${name} ` + JSON.stringify({ r, off, offIp, loc, locIp })); } }
      } catch (e) { fail++; console.log(`  FAIL routing [${core}] -> ` + (e.detail || e.message)); await engine.disconnect().catch(() => {}); }
    }
    for (const k of Object.keys(settings)) delete settings[k];
    Object.assign(settings, saved);
    try { rs.kill(); } catch { /* gone */ } dns.close();
  }

  // --- sharing with other devices: a second door on every interface, with and without a password
  {
    const shareLib = require('../src/main/share');
    const lan = (shareLib.lanAddresses()[0] || { address: '127.0.0.1' }).address;
    const via = (port, auth) => new Promise((resolve) => {
      const headers = auth ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(auth).toString('base64') } : {};
      const rq = http.get({ host: lan, port, path: targetUrl, headers, agent: false, timeout: 5000 }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => resolve({ status: r.statusCode, body: b })); });
      rq.on('timeout', () => rq.destroy(new Error('timeout'))); rq.on('error', (e) => resolve({ status: 0, body: String(e.message) }));
    });
    for (const core of ['xray', 'singbox']) {
      settings.core = core; settings.directDomains = [];
      try {
        Object.assign(settings, { share: true, sharePort: 0, shareAuth: false });
        let st = await engine.connect(profiles[1]);
        const open = await via(st.sharePort); const local = await nu.request(targetUrl, { proxyPort: st.port, timeout: 5000 });
        await engine.disconnect();
        Object.assign(settings, { shareAuth: true, shareUser: 'paradis', sharePass: 'pw12345' });
        st = await engine.connect(profiles[1]);
        const denied = await via(st.sharePort); const wrong = await via(st.sharePort, 'paradis:nope'); const right = await via(st.sharePort, 'paradis:pw12345');
        const localStill = await nu.request(targetUrl, { proxyPort: st.port, timeout: 5000 });
        await engine.disconnect();
        Object.assign(settings, { share: false });
        st = await engine.connect(profiles[1]); const off = st.sharePort; await engine.disconnect();
        const ok = open.status === 200 && open.body.includes('simorgh-ok') && local.status === 200 && denied.status !== 200 && wrong.status !== 200 && right.status === 200 && right.body.includes('simorgh-ok') && localStill.status === 200 && !off;
        if (ok) { pass++; console.log(`  ok   sharing [${core}] via ${lan} (no password 200, missing ${denied.status}, wrong ${wrong.status}, right 200)`); } else { fail++; console.log(`  FAIL sharing [${core}] ` + JSON.stringify({ lan, open: open.status, denied: denied.status, wrong: wrong.status, right: right.status, off })); }
      } catch (e) { fail++; console.log(`  FAIL sharing [${core}] -> ` + (e.detail || e.message)); await engine.disconnect().catch(() => {}); }
    }
    Object.assign(settings, { share: false, shareAuth: false, core: 'auto' });
  }
  // --- live connection list (both cores)
  for (const core of ['xray', 'singbox']) {
    settings.core = core; settings.directDomains = ['full:localhost'];
    const st = await engine.connect(profiles[1]); const slow = http.get({ host: '127.0.0.1', port: st.port, path: `http://localhost:${T}/slow`, agent: false }, (r) => r.resume()); slow.on('error', () => {});
    const slow2 = http.get({ host: '127.0.0.1', port: st.port, path: `http://127.0.0.1:${T}/slow`, agent: false }, (r) => r.resume()); slow2.on('error', () => {});
    await nu.sleep(700); const c = await engine.connections(); const a = c.rows.find((x) => x.host === 'localhost' && x.port === T); const b = c.rows.find((x) => x.host === '127.0.0.1' && x.port === T);
    if (a && a.route === 'direct' && b && b.route === 'proxy' && (core === 'xray' || b.live === 1)) { pass++; console.log(`  ok   connection list [${core}] ${c.rows.length} rows`); } else { fail++; console.log(`  FAIL connection list [${core}] ` + JSON.stringify(c) + engine.logs.slice(-6).map((l) => l.text).join('\n')); }
    slow.destroy(); slow2.destroy(); await engine.disconnect(); settings.directDomains = [];
  }
  settings.core = 'auto';

  settings.pingMode = 'tcp';
  const r2 = {};
  await testProfiles(ctx, profiles.slice(0, 3), settings, (id, ms) => { r2[id] = ms; });
  if (Object.values(r2).every((v) => v > 0)) { pass++; console.log('  ok   tcp ping'); } else { fail++; console.log('  FAIL tcp ping', r2); }

  target.close();
  console.log(`\ne2e: ${pass} passed, ${fail} failed`);
  return fail;
}

main().then((fail) => { cleanup(); setTimeout(() => process.exit(fail ? 1 : 0), 300); }, (e) => { console.error(e); cleanup(); setTimeout(() => process.exit(2), 300); });
