'use strict';
const assert = require('assert');
const path = require('path');
const parser = require('../src/main/parser');
const genX = require('../src/main/gen-xray');
const genS = require('../src/main/gen-singbox');
const { resolveCore } = require('../src/main/engine');
const { splitEntries, parseDns } = require('../src/main/rules');
const { parseUserInfo, decodeTitle } = require('../src/main/subscription');
const geo = require('../src/main/geo');

let n = 0;
const test = (name, fn) => { try { fn(); n++; } catch (e) { console.error('FAIL ' + name + '\n', e); process.exit(1); } };
const U = '8f3a1b2c-1111-4222-8333-444455556666';
const b64 = (s) => Buffer.from(s).toString('base64');

test('clash configs', () => {
  const S = require('./clash-samples'); const { parseProxies } = require('../src/main/clash');
  const r = parser.parseMany(S[0]); const p = r.profiles;
  assert.deepStrictEqual(p.map((x) => x.protocol), ['vless', 'vmess', 'shadowsocks', 'trojan', 'hysteria2', 'tuic', 'wireguard']);
  assert.strictEqual(r.errors.length, 2);
  assert.strictEqual(p[0].name, '🇩🇪 Berlin #1'); assert.strictEqual(p[0].tls.type, 'reality'); assert.strictEqual(p[0].tls.shortId, '0123'); assert.strictEqual(p[0].flow, 'xtls-rprx-vision');
  assert.strictEqual(p[1].name, "Bob's, ws"); assert.strictEqual(p[1].address, '2001:db8::1'); assert.strictEqual(p[1].transport.host, 'cdn.example.com'); assert.strictEqual(p[1].transport.path, '/a?x=1&ed=2048'); assert.strictEqual(p[1].tls.allowInsecure, true);
  assert.strictEqual(p[2].password, "p#w: 'x'"); assert.strictEqual(p[2].plugin, 'obfs-local'); assert.strictEqual(p[2].pluginOpts, 'obfs=tls;obfs-host=bing.com');
  assert.deepStrictEqual(p[3].tls.alpn, ['h2', 'http/1.1']); assert.strictEqual(p[3].transport.serviceName, 'svc'); assert.strictEqual(p[3].password, '12345');
  assert.strictEqual(p[4].hy2.ports, '20000-30000'); assert.strictEqual(p[4].hy2.upMbps, 50); assert.deepStrictEqual(p[4].tls.alpn, ['h3']);
  assert.deepStrictEqual(p[6].wg.reserved, [1, 2, 3]); assert.deepStrictEqual(p[6].wg.addresses, ['172.16.0.2/32', 'fd01::2/128']);
  const q = parser.parseMany(S[1]).profiles; assert.strictEqual(q.length, 2); assert.strictEqual(q[1].transport.type, 'httpupgrade'); assert.strictEqual(q[1].transport.host, 'h.example.com');
  assert.strictEqual(parser.parseMany(S[2]).profiles.length, 2); assert.strictEqual(parser.parseMany(S[3]).profiles.length, 0); assert.strictEqual(parser.parseMany(S[4]).profiles.length, 0); assert.strictEqual(parser.parseMany(S[5]).profiles.length, 1);
  // compare the small reader with a complete YAML implementation where one is installed
  let yaml = null; try { yaml = require('js-yaml'); } catch { /* optional */ }
  if (yaml) { const text = (v) => (v === null ? '' : Array.isArray(v) ? v.map(text) : typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, text(x)])) : String(v)); for (const s of S.slice(0, 4)) assert.deepStrictEqual(parseProxies(s), text(yaml.load(s).proxies)); }
});
test('WARP account and noise', () => {
  const warp = require('../src/main/warp'); const k = warp.newKeys(); assert.strictEqual(Buffer.from(k.privateKey, 'base64').length, 32); assert.strictEqual(Buffer.from(k.publicKey, 'base64').length, 32);
  const acc = warp.accountFrom({ config: { client_id: 'AQID', peers: [{ public_key: 'PEER=' }], interface: { addresses: { v4: '172.16.0.2', v6: '2606:4700::2' } } } }, k.privateKey);
  const p = warp.profileFor(acc, '162.159.192.7', 2408); assert.deepStrictEqual(p.wg.reserved, [1, 2, 3]); assert.strictEqual(p.wg.noise, true); assert.strictEqual(p.wg.mtu, 1280);
  assert.strictEqual(resolveCore(p, { core: 'singbox' }).core, 'xray', 'noise needs Xray');
  assert.strictEqual(genX.buildXray(p, {}, { mixedPort: 1 }).outbounds[0].streamSettings.finalmask.udp[0].type, 'noise');
  const front = parser.parseLink(`vless://${U}@f.example.com:443?security=tls#front`);
  const c = genX.buildXray(p, {}, { mixedPort: 1, front }); assert.strictEqual(c.outbounds[0].streamSettings.finalmask, undefined); assert.strictEqual(c.outbounds[0].streamSettings.sockopt.dialerProxy, 'front');
  const list = warp.candidates(14); assert.strictEqual(new Set(list.map((x) => x[0])).size, 14);
  const hy = parser.parseLink('hy2://pw@h.example.com:443#h'); const xh = parser.parseLink(`vless://${U}@x.example.com:443?type=xhttp&security=tls#x`);
  assert.throws(() => resolveCore(hy, {}, xh), (e) => e.code === 'CHAIN_UNSUPPORTED'); assert.strictEqual(resolveCore(hy, {}, front).core, 'singbox');
});
test('connection list', () => {
  const { ConnLog, parseAccess } = require('../src/main/connlog');
  assert.deepStrictEqual(parseAccess('2026/12/30 23:43:37.5 from tcp:127.0.0.1:5 accepted tcp:192.0.2.2:18080 [mixed-in >> proxy]'), { host: '192.0.2.2', port: 18080, net: 'tcp', route: 'proxy' });
  assert.deepStrictEqual(parseAccess('x from 127.0.0.1:5 accepted //a.example.com:443 [mixed-in -> direct]'), { host: 'a.example.com', port: 443, net: 'tcp', route: 'direct' });
  assert.deepStrictEqual(parseAccess('x from 127.0.0.1:5 accepted http://a.example.com/x?y=1:2 [mixed-in -> block]'), { host: 'a.example.com', port: 80, net: 'tcp', route: 'block' });
  assert.strictEqual(parseAccess('x from 1 accepted udp:1.1.1.1:53 [mixed-in -> dns-out]'), null); assert.strictEqual(parseAccess('x accepted tcp:a:1 [direct-in -> direct]'), null);
  const l = new ConnLog(); const conn = (id, ip, host, up, extra) => ({ id, upload: up, download: up * 2, chains: ['proxy'], metadata: Object.assign({ network: 'tcp', destinationIP: ip, destinationPort: '443', host, processPath: 'C:\\Apps\\chrome.exe', type: 'tun/tun-in' }, extra) });
  l.access('x from tcp:127.0.0.1:5 accepted tcp:9.9.9.9:443 [mixed-in -> direct]', true);
  l.live({ connections: [conn('1', '9.9.9.9', 'site.ir', 10), conn('2', '8.8.4.4', 'g.example.com', 5), conn('3', '8.8.4.4', 'g.example.com', 5), conn('4', '5.5.5.5', '', 1, { processPath: 'C:\\x\\xray.exe' })] });
  l.live({ connections: [conn('2', '8.8.4.4', 'g.example.com', 50)] });
  const rows = l.list(); assert.strictEqual(rows.length, 2);
  const g = rows.find((x) => x.host === 'g.example.com'); assert.deepStrictEqual([g.n, g.live, g.up, g.down, g.route, g.proc], [2, 1, 55, 110, 'proxy', 'chrome.exe']);
  const ir = rows.find((x) => x.host === 'site.ir'); assert.deepStrictEqual([ir.route, ir.live], ['direct', 0]);
  for (let i = 0; i < 400; i++) l.access(`x accepted tcp:h${i}.com:443 [mixed-in -> proxy]`); assert.ok(l.list().length <= 300);
});
test('vless reality', () => {
  const p = parser.parseLink(`vless://${U}@de.example.net:443?type=tcp&security=reality&pbk=PUB&sid=ab12&sni=www.site.com&fp=firefox&flow=xtls-rprx-vision&spx=%2Fx#%F0%9F%87%A9%F0%9F%87%AA%20Germany%201`);
  assert.strictEqual(p.protocol, 'vless'); assert.strictEqual(p.address, 'de.example.net'); assert.strictEqual(p.port, 443);
  assert.strictEqual(p.uuid, U); assert.strictEqual(p.flow, 'xtls-rprx-vision'); assert.strictEqual(p.tls.type, 'reality');
  assert.strictEqual(p.tls.publicKey, 'PUB'); assert.strictEqual(p.tls.shortId, 'ab12'); assert.strictEqual(p.tls.fingerprint, 'firefox'); assert.strictEqual(p.tls.spiderX, '/x');
  assert.ok(p.name.includes('Germany 1'));
});
test('vless xhttp with extra + ipv6', () => {
  const p = parser.parseLink(`vless://${U}@[2001:db8::1]:8443?type=xhttp&security=tls&sni=a.b&host=h.b&path=%2Fp%3Fx%3D1&mode=packet-up&alpn=h3%2Ch2&extra=%7B%22xmux%22%3A%7B%22maxConcurrency%22%3A8%7D%7D#x`);
  assert.strictEqual(p.address, '2001:db8::1'); assert.strictEqual(p.port, 8443); assert.strictEqual(p.transport.type, 'xhttp');
  assert.strictEqual(p.transport.path, '/p?x=1'); assert.strictEqual(p.transport.mode, 'packet-up'); assert.deepStrictEqual(p.tls.alpn, ['h3', 'h2']);
  assert.deepStrictEqual(p.transport.extra, { xmux: { maxConcurrency: 8 } });
  const c = genX.buildXray(p, {}, { mixedPort: 1 });
  assert.strictEqual(c.outbounds[0].streamSettings.network, 'xhttp'); assert.deepStrictEqual(c.outbounds[0].streamSettings.xhttpSettings.extra, { xmux: { maxConcurrency: 8 } });
  assert.strictEqual(genS.supports(p), false); assert.strictEqual(resolveCore(p, { core: 'singbox' }).core, 'xray');
});
test('vmess base64 json', () => {
  const p = parser.parseLink('vmess://' + b64(JSON.stringify({ v: '2', ps: 'نام فارسی', add: 'v.example.com', port: 8080, id: U, aid: '0', net: 'grpc', path: 'svc', type: 'multi', tls: 'tls', sni: 's.example.com' })));
  assert.strictEqual(p.name, 'نام فارسی'); assert.strictEqual(p.transport.type, 'grpc'); assert.strictEqual(p.transport.serviceName, 'svc'); assert.strictEqual(p.transport.multiMode, true); assert.strictEqual(p.tls.sni, 's.example.com');
  const renamed = parser.renameRaw(p, 'New');
  assert.strictEqual(parser.parseLink(renamed).name, 'New');
});
test('trojan / ss variants / hy2 / tuic / socks / wireguard', () => {
  const t = parser.parseLink('trojan://p%40ss@t.example.com:443?sni=x.y#T');
  assert.strictEqual(t.password, 'p@ss'); assert.strictEqual(t.tls.type, 'tls');
  const s1 = parser.parseLink('ss://' + b64('aes-256-gcm:pw:with:colon') + '@1.2.3.4:8388#A%20B');
  assert.strictEqual(s1.method, 'aes-256-gcm'); assert.strictEqual(s1.password, 'pw:with:colon'); assert.strictEqual(s1.name, 'A B');
  const s2 = parser.parseLink('ss://' + b64('chacha20-ietf-poly1305:pw@5.6.7.8:443') + '#legacy');
  assert.strictEqual(s2.address, '5.6.7.8'); assert.strictEqual(s2.port, 443);
  const s3 = parser.parseLink('ss://2022-blake3-aes-128-gcm:' + encodeURIComponent('a+b/c==') + '@h.example:1/?#n');
  assert.strictEqual(s3.password, 'a+b/c==');
  const h = parser.parseLink('hy2://pw@h.example.com:443,20000-30000?insecure=1&obfs=salamander&obfs-password=o&sni=s#H');
  assert.strictEqual(h.protocol, 'hysteria2'); assert.strictEqual(h.port, 443); assert.strictEqual(h.hy2.ports, '443,20000-30000'); assert.strictEqual(h.tls.allowInsecure, true);
  assert.deepStrictEqual(genS.buildOutbound(h, {}, 'proxy').server_ports, ['443:443', '20000:30000']);
  const tu = parser.parseLink(`tuic://${U}:pw@t.example.com:443?congestion_control=cubic&alpn=h3#T`);
  assert.strictEqual(tu.password, 'pw'); assert.strictEqual(tu.tuic.congestion, 'cubic');
  const so = parser.parseLink('socks://' + b64('user:pass') + '@9.9.9.9:1080#S');
  assert.strictEqual(so.username, 'user'); assert.strictEqual(so.password, 'pass');
  const w = parser.parseLink('wireguard://' + encodeURIComponent('PRIV=') + '@1.1.1.1:2408?publickey=' + encodeURIComponent('PUB=') + '&address=10.0.0.2,fd00::2&reserved=1,2,3#W');
  assert.deepStrictEqual(w.wg.addresses, ['10.0.0.2/32', 'fd00::2/128']); assert.deepStrictEqual(w.wg.reserved, [1, 2, 3]);
  assert.strictEqual(resolveCore(w, { core: 'auto' }).core, 'singbox');
});
test('parseMany: mixed text, base64 subscription body, json, errors', () => {
  const links = [`vless://${U}@a.example:443?security=tls#one`, 'trojan://p@b.example:443#two'];
  let r = parser.parseMany('some text\n' + links.join('\n') + '\nwireguardx://nope\nopenvpn://x@y:1');
  assert.strictEqual(r.profiles.length, 2); assert.ok(r.errors.some((e) => /unsupported protocol/.test(e.error)));
  r = parser.parseMany(b64(links.join('\r\n')));
  assert.strictEqual(r.profiles.length, 2);
  r = parser.parseMany(JSON.stringify({ remarks: 'my json', outbounds: [{ tag: 'p', protocol: 'vless', settings: { vnext: [{ address: 'j.example', port: 443, users: [{ id: U, encryption: 'none', flow: 'xtls-rprx-vision' }] }] }, streamSettings: { network: 'tcp', security: 'tls', tlsSettings: { serverName: 'j.example', allowInsecure: true } }, mux: { enabled: false } }, { tag: 'direct', protocol: 'freedom', settings: { domainStrategy: 'UseIP' } }] }));
  assert.strictEqual(r.profiles.length, 1); assert.strictEqual(r.profiles[0].customCore, 'xray'); assert.strictEqual(r.profiles[0].name, 'my json'); assert.strictEqual(r.profiles[0].address, 'j.example');
  const c = genX.buildXray(r.profiles[0], {}, { mixedPort: 1 });
  assert.deepStrictEqual(c.outbounds[0].settings, { address: 'j.example', port: 443, id: U, encryption: 'none', flow: 'xtls-rprx-vision' });
  assert.strictEqual(c.outbounds[0].streamSettings.network, 'raw'); assert.strictEqual(c.outbounds[0].mux, undefined); assert.strictEqual(c.outbounds[0].tag, 'proxy');
  r = parser.parseMany(JSON.stringify({ outbounds: [{ type: 'vless', tag: 'x', server: 's.example', server_port: 443, uuid: U }] }));
  assert.strictEqual(r.profiles[0].customCore, 'singbox');
  assert.strictEqual(parser.parseMany('').profiles.length, 0); assert.strictEqual(parser.parseMany('{bad json').errors.length, 1);
  assert.ok(parser.isSubscriptionUrl('https://x.example/sub?token=1')); assert.ok(!parser.isSubscriptionUrl('vless://x'));
});
test('core selection rules', () => {
  const plain = parser.parseLink(`vless://${U}@pub.example.com:80?type=ws&path=%2F#p`);
  assert.strictEqual(genX.needsRelay(plain), true); assert.strictEqual(resolveCore(plain, { core: 'auto' }).core, 'singbox');
  assert.deepStrictEqual(resolveCore(plain, { core: 'xray' }), { core: 'xray', fallback: false });
  const cfg = genX.buildXray(plain, {}, { mixedPort: 1, relayPort: 2 });
  assert.strictEqual(cfg.outbounds[0].settings.address, '127.0.0.1'); assert.strictEqual(cfg.outbounds[0].streamSettings.wsSettings.host, 'pub.example.com');
  assert.ok(cfg.inbounds.find((i) => i.protocol === 'dokodemo-door' && i.settings.address === 'pub.example.com'));
  const insecure = parser.parseLink('trojan://p@t.example.com:443?allowInsecure=1#i');
  assert.strictEqual(genX.supports(insecure), false); assert.strictEqual(resolveCore(insecure, { core: 'xray' }).core, 'singbox'); assert.strictEqual(resolveCore(insecure, { core: 'xray' }).fallback, true);
  const hdr = parser.parseLink(`vless://${U}@h.example.com:80?type=tcp&headerType=http&host=x.com#h`);
  assert.strictEqual(genS.supports(hdr), false); assert.strictEqual(resolveCore(hdr, { core: 'auto' }).core, 'xray');
  const enc = parser.parseLink(`vless://${U}@e.example.com:443?type=tcp&encryption=mlkem768x25519plus.native.0rtt.KEY#e`);
  assert.strictEqual(genS.supports(enc), false); assert.strictEqual(genX.needsRelay(enc), false);
  assert.throws(() => resolveCore({ protocol: 'ssh', transport: { type: 'tcp' } }, {}), /unsupported/);
});
test('routing + dns generation', () => {
  const p = parser.parseLink(`vless://${U}@srv.example.com:443?security=tls&type=ws&path=%2Fw%3Fed%3D2048#p`);
  const s = { bypassIran: true, bypassLan: true, blockAds: true, blockQuic: true, directDomains: ['a.com', '10.0.0.0/8', 'full:b.com', 'keyword:kw'], blockDomains: ['x.com'], proxyDomains: ['p.com'], remoteDns: 'tls://dns.google', directDns: '8.8.8.8', splitMode: 'include', splitApps: [{ name: 'a.exe' }], fragment: true };
  const x = genX.buildXray(p, s, { mixedPort: 1, metricsPort: 2 });
  const tags = x.routing.rules.map((r) => r.outboundTag);
  assert.deepStrictEqual(tags.slice(0, 2), ['block', 'proxy']); assert.ok(x.routing.rules.find((r) => r.ip && r.ip.includes('geoip:ir')));
  assert.ok(x.routing.rules.find((r) => r.domain && r.domain.includes('full:b.com') && r.domain.includes('domain:a.com')));
  assert.strictEqual(x.outbounds[0].streamSettings.finalmask.tcp[0].type, 'fragment'); assert.strictEqual(x.metrics.listen, '127.0.0.1:2');
  const rsDir = path.join(__dirname, '..', 'cores', 'rule-sets');
  const sb = genS.buildSingbox(p, s, { mixedPort: 1, clashPort: 2, tun: true, ruleSetDir: rsDir, directProcesses: ['xray.exe'], serverDomains: [p.address] });
  assert.strictEqual(sb.outbounds[0].transport.max_early_data, 2048); assert.strictEqual(sb.outbounds[0].transport.path, '/w'); assert.strictEqual(sb.outbounds[0].tls.fragment, true);
  assert.strictEqual(sb.dns.servers[0].type, 'tls'); assert.strictEqual(sb.dns.servers[0].domain_resolver, 'dns-direct'); assert.strictEqual(sb.dns.servers[1].server, '8.8.8.8');
  assert.deepStrictEqual(sb.dns.rules[0], { domain: ['srv.example.com'], server: 'dns-direct' });
  assert.ok(sb.route.rules.find((r) => r.process_path_regex && r.invert === true && r.outbound === 'direct'));
  assert.ok(new RegExp(sb.route.rules.find((r) => r.invert).process_path_regex[0].replace('(?i)', ''), 'i').test('C:\\Program Files\\X\\A.EXE'));
  assert.ok(sb.inbounds.find((i) => i.type === 'tun' && i.auto_route && i.strict_route));
  const chain = genS.buildSingbox(null, s, { tun: true, chainSocksPort: 7, ruleSetDir: rsDir, directProcesses: ['xray.exe'], serverDomains: [] });
  assert.strictEqual(chain.outbounds[0].type, 'socks'); assert.strictEqual(chain.outbounds[0].server_port, 7); assert.ok(!chain.inbounds.find((i) => i.type === 'mixed'));
  assert.deepStrictEqual(splitEntries('a.com, *.b.com\n1.2.3.4 geosite:x').map((e) => e.kind), ['domain', 'domain', 'ip', 'geosite']);
  assert.deepStrictEqual(parseDns('https://1.1.1.1/dns-query'), { type: 'https', host: '1.1.1.1', port: undefined, path: '/dns-query' });
  assert.deepStrictEqual(parseDns('local'), { type: 'local' }); assert.strictEqual(parseDns('9.9.9.9:5353').port, 5353);
});
test('subscription headers', () => {
  assert.deepStrictEqual(parseUserInfo('upload=10; download=20; total=100; expire=1700000000'), { upload: 10, download: 20, total: 100, expire: 1700000000 });
  assert.strictEqual(parseUserInfo(''), null);
  assert.strictEqual(decodeTitle('base64:' + b64('سرویس من')), 'سرویس من'); assert.strictEqual(decodeTitle('My%20Sub'), 'My Sub');
});
test('country detection', () => {
  geo.init({ countries: path.join(__dirname, '..', 'src', 'renderer', 'assets', 'countries.json'), mmdb: path.join(__dirname, '..', 'src', 'renderer', 'assets', 'geo', 'country-ipv4.mmdb') });
  assert.strictEqual(geo.fromName('🇩🇪 anything'), 'DE'); assert.strictEqual(geo.fromName('آلمان · فرانکفورت'), 'DE'); assert.strictEqual(geo.fromName('NL-Amsterdam-2'), 'NL');
  assert.strictEqual(geo.fromName('[US] fast'), 'US'); assert.strictEqual(geo.fromName('my server'), null); assert.strictEqual(geo.fromName('IP 1.2.3.4'), null);
  assert.strictEqual(geo.lookupIp('8.8.8.8'), 'US');
});
test('clipboard-style input: invisible marks, embedded links, commented json', () => {
  const l1 = `vless://${U}@a.example:443?security=tls#name with spaces`; const l2 = 'trojan://p@b.example:443#two';
  let r = parser.parseMany('\u200f' + l1);
  assert.strictEqual(r.profiles.length, 1); assert.strictEqual(r.profiles[0].name, 'name with spaces');
  r = parser.parseMany('config: ' + l2 + ' ' + l1 + '\nsecond line "' + l2 + '"');
  assert.strictEqual(r.profiles.length, 3); assert.strictEqual(r.profiles[0].name, 'two'); assert.strictEqual(r.profiles[1].name, 'name with spaces');
  r = parser.parseMany('// my config\n{ "outbounds": [ { "protocol": "vless", /* c */ "settings": { "address": "x.example", "port": 443, "id": "' + U + '" }, "tag": "p//q", }, ] }');
  assert.strictEqual(r.profiles.length, 1); assert.strictEqual(r.profiles[0].address, 'x.example');
  r = parser.parseMany('  ' + l2 + '   trailing words');
  assert.strictEqual(r.profiles.length, 1); assert.strictEqual(r.profiles[0].name, 'two   trailing words');
});
test('usage accounting', () => {
  const os = require('os'); const fs = require('fs');
  const { Usage, dayKey } = require('../src/main/usage');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'simorgh-usage-'));
  const u = new Usage(dir); // relative to today: hourly history is only kept for a few days
  const now = new Date(); now.setHours(10, 30, 0, 0); const yest = new Date(now.getTime() - 86400000); yest.setHours(23, 59, 0, 0);
  u.add({ id: 'a', name: 'A', country: 'DE' }, 100, 1000, 1, now); u.add({ id: 'a', name: 'A' }, 50, 500, 1, now); u.add({ id: 'b', name: 'B "q"' }, 10, 20, 1, yest); u.session({ id: 'a', name: 'A' });
  const d = u.data.days[dayKey(now)];
  assert.deepStrictEqual([d.up, d.down, d.secs, d.by.a.down], [150, 1500, 2, 1500]);
  assert.strictEqual(u.data.days[dayKey(yest)].by.b.up, 10); assert.strictEqual(u.data.hours[dayKey(now) + 'T10'].down, 1500);
  assert.strictEqual(u.data.profiles.a.sessions, 1); assert.strictEqual(u.data.profiles.a.country, 'DE');
  u.flush(); const u2 = new Usage(dir); assert.strictEqual(u2.data.profiles.a.down, 1500);
  assert.ok(u2.csv().includes(dayKey(now) + ',1500,150,2') && u2.csv().includes('B ""q""'));
  u.add({ id: 'old', name: 'old' }, 1, 1, 1, new Date(2020, 0, 1)); u.prune(now); assert.strictEqual(u.data.days['2020-01-01'], undefined);
});
test('field editor: links are rebuilt losslessly and edits land in the right place', () => {
  const lb = require('../src/main/linkbuild');
  const U = '8f3a1b2c-1111-4222-8333-444455556666';
  const p = parser.parseLink(`vless://${U}@de.example.com:443?type=ws&security=tls&host=cdn.example.com&path=%2Fws&sni=s.example.com&fp=chrome#DE 1`);
  const strip = (x) => { const c = JSON.parse(JSON.stringify(x)); delete c.id; delete c.raw; return c; };
  assert.deepStrictEqual(strip(parser.parseLink(lb.buildLink(p))), strip(p));
  const f = lb.toFlat(p);
  assert.strictEqual(f['transport.host'], 'cdn.example.com'); assert.strictEqual(f['tls.sni'], 's.example.com'); assert.strictEqual(f.port, '443');
  const e = lb.applyFlat(p, Object.assign({}, f, { address: '10.9.8.7', port: '2053', uuid: '11111111-2222-4333-8444-555555555555', 'tls.type': 'reality', 'tls.publicKey': 'PBK', 'tls.shortId': 'ab12', 'transport.type': 'tcp' }));
  assert.strictEqual(e.id, p.id); assert.strictEqual(e.address, '10.9.8.7'); assert.strictEqual(e.port, 2053); assert.strictEqual(e.tls.type, 'reality'); assert.strictEqual(e.tls.publicKey, 'PBK'); assert.strictEqual(e.transport.type, 'tcp');
  assert.ok(e.raw.startsWith('vless://11111111-2222-4333-8444-555555555555@10.9.8.7:2053?'));
  assert.throws(() => lb.applyFlat(p, { port: '70000' })); assert.throws(() => lb.applyFlat(p, { address: '' })); assert.throws(() => lb.applyFlat(p, { uuid: '' }));
  const vm = parser.parseLink('vmess://' + Buffer.from(JSON.stringify({ ps: 'vm', add: 'a.example.com', port: 443, id: U, net: 'ws', host: 'h.example.com', path: '/p', tls: 'tls' })).toString('base64'));
  const vm2 = lb.applyFlat(vm, { 'transport.path': '/new', security: 'aes-128-gcm' });
  assert.ok(vm2.raw.startsWith('vmess://') && !vm2.raw.includes('@')); assert.strictEqual(vm2.transport.path, '/new'); assert.strictEqual(vm2.security, 'aes-128-gcm'); assert.strictEqual(vm2.name, 'vm');
});
test('leak test: verdicts', () => {
  const leak = require('../src/main/leak');
  const real = { ip: '5.1.1.1', country: 'Iran', code: 'IR' }; const seen = { ip: '9.9.9.9', country: 'Germany', code: 'DE' };
  const j = (m) => leak.judge(Object.assign({ connected: true, real, seen, seenV6: null, localV6: [], dns: [{ ip: '1.2.3.4', country: 'Germany' }] }, m));
  assert.strictEqual(j({}).state, 'ok');
  assert.strictEqual(j({ seen: { ip: '5.1.1.1', country: 'Iran', code: 'IR' } }).ip.state, 'leak');
  assert.strictEqual(j({ seen: null }).ip.state, 'unknown'); assert.strictEqual(j({ seen: null }).state, 'unknown');
  // IPv6: only an address of this very network is a leak, however it is spelled
  assert.strictEqual(j({ seenV6: '2001:db8::1', localV6: ['2001:0db8:0:0:0:0:0:1'] }).v6.state, 'leak');
  assert.strictEqual(j({ seenV6: '2a01:4f8::5', localV6: ['2001:db8::1'] }).v6.state, 'ok');
  assert.deepStrictEqual([j({}).v6.has, j({ localV6: ['2001:db8::1'] }).v6.has], [false, true]);
  // DNS: a resolver at home gives the user away, unless the exit itself is at home
  assert.strictEqual(j({ dns: [{ ip: '1.2.3.4', country: 'Germany' }, { ip: '5.5.5.5', country: 'Iran' }] }).dns.state, 'leak');
  assert.strictEqual(j({ dns: [{ ip: '5.5.5.5', country: 'Iran' }], seen: { ip: '5.9.9.9', country: 'Iran', code: 'IR' } }).dns.state, 'ok');
  assert.strictEqual(j({ dns: [{ ip: '5.5.5.5', country: 'x', code: 'IR' }] }).dns.state, 'leak');
  assert.strictEqual(j({ dns: [{ ip: '5.1.1.1', country: '' }] }).dns.state, 'leak');
  assert.strictEqual(j({ dns: [] }).dns.state, 'unknown');
  assert.strictEqual(j({ dns: [{ ip: '1.1.1.1', country: 'Germany' }, { ip: '1.1.1.1', country: 'Germany' }] }).dns.servers.length, 1);
  assert.deepStrictEqual(leak.parseV4('{"status":"success","country":"Iran","countryCode":"IR","query":"5.1.1.1"}'), { ip: '5.1.1.1', country: 'Iran', code: 'IR' });
  assert.deepStrictEqual(leak.parseV4(' 8.8.8.8\n'), { ip: '8.8.8.8', country: '', code: '' }); assert.strictEqual(leak.parseV4('<html>'), null);
  assert.strictEqual(leak.parseV6('2A01:4F8::1\n'), '2a01:4f8::1'); assert.strictEqual(leak.parseV6('1.2.3.4'), null);
  assert.deepStrictEqual(leak.parseDns('{"dns":{"geo":"United States - Google LLC","ip":"172.253.2.27"}}'), { ip: '172.253.2.27', country: 'United States', org: 'Google LLC' });
});
test('sharing: addresses, link, password and the extra door in both cores', () => {
  const share = require('../src/main/share');
  const ifs = { lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }], eth: [{ family: 'IPv4', address: '10.0.0.5', internal: false }, { family: 'IPv6', address: 'fe80::1', internal: false }], wifi: [{ family: 'IPv4', address: '192.168.1.20', internal: false }], 'simorgh-tun': [{ family: 'IPv4', address: '172.19.0.1', internal: false }], x: [{ family: 'IPv4', address: '169.254.3.3', internal: false }] };
  assert.deepStrictEqual(share.lanAddresses(ifs).map((a) => a.address), ['192.168.1.20', '10.0.0.5']);
  assert.ok(/^[a-hj-km-np-z2-9]{8}$/.test(share.newPassword()));
  const p = parser.parseLink(share.link('192.168.1.20', 10810, 'paradis', 'abc123', 'Paradis'));
  assert.deepStrictEqual([p.protocol, p.address, p.port, p.username, p.password], ['socks', '192.168.1.20', 10810, 'paradis', 'abc123']);
  const q = parser.parseLink(share.link('192.168.1.20', 10810, '', '', 'Paradis')); assert.deepStrictEqual([q.address, q.port, q.username || ''], ['192.168.1.20', 10810, '']);
  assert.strictEqual(share.option({ share: false }), null);
  assert.deepStrictEqual(share.option({ share: true, sharePort: 10810, shareAuth: false, sharePass: 'x' }), { port: 10810 });
  assert.deepStrictEqual(share.option({ share: true, shareAuth: true, shareUser: 'u', sharePass: 'p' }, 2000), { port: 2000, user: 'u', pass: 'p' });
  const { DEFAULT_SETTINGS } = require('../src/main/store-defaults');
  const prof = parser.parseLink('vless://8f3a1b2c-1111-4222-8333-444455556666@de.example.com:443?type=ws&security=tls#x');
  const gx = require('../src/main/gen-xray'); const gs = require('../src/main/gen-singbox');
  const x0 = gx.buildXray(prof, DEFAULT_SETTINGS, { mixedPort: 1000 }); assert.ok(!x0.inbounds.some((i) => i.tag === 'share-in'));
  const x1 = gx.buildXray(prof, DEFAULT_SETTINGS, { mixedPort: 1000, share: { port: 2000 } }).inbounds.find((i) => i.tag === 'share-in');
  assert.deepStrictEqual([x1.listen, x1.port, x1.settings.auth], ['0.0.0.0', 2000, 'noauth']);
  const x2 = gx.buildXray(prof, DEFAULT_SETTINGS, { mixedPort: 1000, share: { port: 2000, user: 'u', pass: 'p' } }).inbounds.find((i) => i.tag === 'share-in');
  assert.deepStrictEqual([x2.settings.auth, x2.settings.accounts], ['password', [{ user: 'u', pass: 'p' }]]);
  assert.strictEqual(gx.buildXray(prof, DEFAULT_SETTINGS, { mixedPort: 1000, share: { port: 2000 } }).inbounds.find((i) => i.tag === 'mixed-in').listen, '127.0.0.1');
  const s1 = gs.buildSingbox(prof, DEFAULT_SETTINGS, { mixedPort: 1000, share: { port: 2000, user: 'u', pass: 'p' } }).inbounds.find((i) => i.tag === 'share-in');
  assert.deepStrictEqual([s1.listen, s1.listen_port, s1.users], ['0.0.0.0', 2000, [{ username: 'u', password: 'p' }]]);
  assert.ok(!gs.buildSingbox(prof, DEFAULT_SETTINGS, { mixedPort: 1000, share: { port: 2000 } }).inbounds.find((i) => i.tag === 'share-in').users);
  assert.ok(!gs.buildSingbox(null, DEFAULT_SETTINGS, { tun: true, chainSocksPort: 1000, share: { port: 2000 } }).inbounds.some((i) => i.tag === 'share-in'));
});
test('start with the computer: task, command and agent texts', () => {
  const a = require('../src/main/autostart');
  const xml = a.taskXml('C:\\My Apps\\پارادیس & co\\Paradis.exe', '--autostart', 'PC\\me');
  assert.ok(xml.includes('<Command>C:\\My Apps\\پارادیس &amp; co\\Paradis.exe</Command>') && xml.includes('<Arguments>--autostart</Arguments>'));
  assert.ok(xml.includes('<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>') && xml.includes('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>') && xml.includes('<RunLevel>HighestAvailable</RunLevel>') && xml.includes('<UserId>PC\\me</UserId>'));
  assert.deepStrictEqual(a.splitCommand('"C:\\a b\\x.exe" --autostart'), { exe: 'C:\\a b\\x.exe', args: '--autostart' });
  assert.deepStrictEqual(a.splitCommand('C:\\x.exe --hidden'), { exe: 'C:\\x.exe', args: '--hidden' });
  assert.ok(a.agentPlist('/Applications/Paradis.app/Contents/MacOS/Paradis', '--autostart').includes('<string>/Applications/Paradis.app/Contents/MacOS/Paradis</string><string>--autostart</string>'));
});
test('routing: address rules reach connections made by name', () => {
  const { DEFAULT_SETTINGS } = require('../src/main/store-defaults');
  const gx = require('../src/main/gen-xray'); const gs = require('../src/main/gen-singbox');
  const prof = parser.parseLink('vless://8f3a1b2c-1111-4222-8333-444455556666@de.example.com:443?type=ws&security=tls#x');
  const S = (o) => Object.assign({}, DEFAULT_SETTINGS, { bypassIran: true, bypassLan: true, directDomains: ['domain:my-bank.com'] }, o);
  const x = gx.buildXray(prof, S(), { mixedPort: 1000 });
  assert.strictEqual(x.routing.domainStrategy, 'IPIfNonMatch');
  // names are looked up through the tunnel; names that go direct are asked from the system
  assert.strictEqual(x.dns.servers[0], 'https://1.1.1.1/dns-query');
  const local = x.dns.servers[1];
  assert.ok(local.address === 'localhost' && local.skipFallback === true);
  for (const d of ['geosite:category-ir', 'regexp:.+\\.ir$', 'geosite:private']) assert.ok(local.domains.includes(d), d);
  assert.ok(local.domains.some((d) => d.includes('my-bank.com')));
  // the system's DNS as "remote": no lookups for routing (its answers may be forged)
  const xl = gx.buildXray(prof, S({ remoteDns: 'local' }), { mixedPort: 1000 });
  assert.strictEqual(xl.routing.domainStrategy, 'AsIs'); assert.ok(!xl.dns);
  // a DNS server given by name is settled by a name rule at the very end
  const xd = gx.buildXray(prof, S({ remoteDns: 'https://dns.google/dns-query' }), { mixedPort: 1000 });
  assert.deepStrictEqual(xd.routing.rules[xd.routing.rules.length - 1], { type: 'field', domain: ['full:dns.google'], outboundTag: 'proxy' });
  assert.ok(!x.routing.rules.some((r) => (r.domain || []).some((d) => d.startsWith('full:1.1.1.1'))));
  // sing-box: name rules, then the lookup, then the address rules
  const have = { ruleSetDir: path.join(__dirname, '..', 'cores', 'rule-sets') };
  const r = gs.buildSingbox(prof, S(), Object.assign({ mixedPort: 1000 }, have)).route.rules;
  const at = (f) => r.findIndex(f);
  const iName = at((q) => (q.rule_set || []).includes('geosite-category-ir')); const iRes = at((q) => q.action === 'resolve'); const iPriv = at((q) => q.ip_is_private); const iIp = at((q) => (q.rule_set || []).includes('geoip-ir'));
  if (require('fs').existsSync(path.join(have.ruleSetDir, 'geoip-ir.srs'))) assert.ok(iName >= 0 && iName < iRes && iRes < iPriv && iPriv < iIp, JSON.stringify([iName, iRes, iPriv, iIp]));
  assert.ok(!gs.buildSingbox(prof, S({ remoteDns: 'local' }), Object.assign({ mixedPort: 1000 }, have)).route.rules.some((q) => q.action === 'resolve'));
  assert.ok(!gs.buildSingbox(prof, S({ bypassIran: false, bypassLan: false }), Object.assign({ mixedPort: 1000 }, have)).route.rules.some((q) => q.action === 'resolve'));
  assert.ok(!gs.buildSingbox(null, S(), Object.assign({ tun: true, chainSocksPort: 1000 }, have)).route.rules.some((q) => q.action === 'resolve'));
});
console.log(`unit: ${n} tests passed`);
