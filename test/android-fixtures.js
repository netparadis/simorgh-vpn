'use strict';
// Produces the fixtures the Kotlin port of the config logic is checked against:
// every input is run through the JavaScript implementation and the results are stored,
// then android/app/src/test (plain JVM) must reproduce them exactly.
const fs = require('fs');
const path = require('path');
const parser = require('../src/main/parser');
const genX = require('../src/main/gen-xray');
const genS = require('../src/main/gen-singbox');
const { resolveCore } = require('../src/main/coresel');
const geo = require('../src/main/geo');
const { DEFAULT_SETTINGS } = require('../src/main/store-defaults');
const linkbuild = require('../src/main/linkbuild');
const assert = require('assert');

const root = path.join(__dirname, '..');
geo.init({ countries: path.join(root, 'src', 'renderer', 'assets', 'countries.json'), mmdb: '' });
const b64 = (s) => Buffer.from(s).toString('base64');
const U = '8f3a1b2c-1111-4222-8333-444455556666';
const vm = (o) => 'vmess://' + b64(JSON.stringify(o));

const LINKS = [
  `vless://${U}@de.example.com:443?type=ws&security=tls&host=cdn.example.com&path=%2Fws%3Fed%3D2048&sni=sni.example.com&fp=firefox&alpn=h2%2Chttp%2F1.1#%F0%9F%87%A9%F0%9F%87%AA%20Frankfurt%201`,
  `vless://${U}@1.2.3.4:8443?security=reality&pbk=AbCdEf123&sid=6ba85179e30d4fc2&sni=www.microsoft.com&flow=xtls-rprx-vision&spx=%2F&type=tcp#NL Reality`,
  `vless://${U}@plain.example.com:80?type=ws&path=/a&host=h.example.com#plain vless`,
  `vless://${U}@127.0.0.1:18443?type=ws&path=%2Fws#local`,
  `vless://${U}@x.example.com:443?type=xhttp&security=tls&path=/x&mode=packet-up&host=x.example.com&extra=%7B%22xPaddingBytes%22%3A%22100-1000%22%7D#xhttp`,
  `vless://${U}@g.example.com:2053?type=grpc&security=tls&serviceName=svc&mode=multi&authority=a.example.com&allowInsecure=1#grpc insecure`,
  `vless://${U}@hu.example.com:443?type=httpupgrade&security=tls&path=/hu&host=hu.example.com#HU`,
  `vless://${U}@h2.example.com:443?type=http&security=tls&path=/h2&host=a.example.com,b.example.com#h2`,
  `vless://${U}@kcp.example.com:4444?type=kcp&headerType=wechat-video&seed=abc#kcp`,
  `vless://${U}@http.example.com:80?type=tcp&headerType=http&host=a.com,b.com&path=/p1,/p2#tcp http`,
  `vless://${U}@[2001:db8::1]:443?security=tls&sni=v6.example.com&encryption=mlkem768x25519plus.native.0rtt.abc#v6 enc`,
  `vless://${U}@pq.example.com:443?security=reality&pbk=K&sid=&pqv=VERIFY&sni=s.example.com#pqv`,
  vm({ v: '2', ps: 'تهران به آلمان', add: 'vm.example.com', port: '443', id: U, aid: '0', scy: 'auto', net: 'ws', type: 'none', host: 'vmh.example.com', path: '/vm', tls: 'tls', sni: '', alpn: 'h2', fp: 'chrome' }),
  vm({ v: 2, ps: 'vm grpc', add: 'vmg.example.com', port: 8443, id: U, aid: 2, net: 'grpc', type: 'multi', host: 'auth.example.com', path: 'svcname', tls: 'tls', skipCertVerify: true }),
  vm({ ps: '', add: '5.6.7.8', port: 80, id: U, net: 'tcp', type: 'http', host: 'a.example.com', path: '/' }),
  vm({ ps: 'vm kcp', add: 'k.example.com', port: 80, id: U, net: 'kcp', type: 'srtp', path: 'seedv' }),
  `vmess://${U}@uri.example.com:443?type=ws&security=tls&path=/u&encryption=aes-128-gcm&aid=1#vmess uri`,
  'trojan://p%40ss@t.example.com:443?sni=x.y#T',
  'trojan://p@t.example.com:443?allowInsecure=1#i',
  'trojan://pw@tg.example.com:443?type=grpc&serviceName=tg&security=tls#US trojan grpc',
  'trojan://pw@tw.example.com:443?type=ws&path=/tw&host=tw.example.com&security=none#trojan plain ws',
  'ss://' + b64('aes-256-gcm:pass word') + '@ss.example.com:8388#SS%20UK',
  'ss://' + b64('chacha20-ietf-poly1305:pw@ss2.example.com:8389') + '#legacy',
  'ss://2022-blake3-aes-128-gcm:' + encodeURIComponent('a2V5a2V5a2V5a2V5a2V5aw==') + '@ss3.example.com:443/?plugin=' + encodeURIComponent('v2ray-plugin;tls;host=p.example.com;path=/pp') + '#ss plugin',
  'ss://' + b64('aes-128-gcm:x') + '@ss4.example.com:1?plugin=' + encodeURIComponent('obfs-local;obfs=http;obfs-host=o.example.com') + '#obfs',
  'hy2://pw@h.example.com:443,20000-30000?insecure=1&obfs=salamander&obfs-password=o&sni=s#H',
  'hysteria2://pw2@hy.example.com?sni=hy.example.com&upmbps=50&downmbps=200&mport=5000-6000&alpn=h3#🇯🇵 Tokyo hy2',
  `tuic://${U}:tpass@tu.example.com:443?congestion_control=cubic&udp_relay_mode=quic&alpn=h3&sni=tu.example.com&allow_insecure=1&disable_sni=1#tuic`,
  'socks://' + b64('user:pass') + '@so.example.com:1080#socks b64',
  'socks5://u2:p2@so2.example.com:1081#socks plain',
  'socks://so3.example.com:1082#socks anon',
  'wireguard://' + encodeURIComponent('cHJpdmF0ZWtleXByaXZhdGVrZXlwcml2YXRla2V5cHI=') + '@wg.example.com:51820?publickey=' + encodeURIComponent('cHVibGlja2V5cHVibGlja2V5cHVibGlja2V5cHVibGk=') + '&address=10.7.0.2,fd00::2&mtu=1380&reserved=1,2,3#WG SE',
  'wg://key@wg2.example.com?publickey=pk&presharedkey=psk#wg default',
  'wireguard://' + encodeURIComponent('cHJpdg==') + '@162.159.192.9:2408?publickey=' + encodeURIComponent('cHVi') + '&address=172.16.0.2,2606:4700::2&mtu=1280&reserved=1,2,3&noise=1#WARP',
];

const JSONS = [
  JSON.stringify({ remarks: 'Legacy xray', outbounds: [
    { tag: 'out1', protocol: 'vless', settings: { vnext: [{ address: 'legacy.example.com', port: 443, users: [{ id: U, encryption: 'none', flow: '' }] }] }, streamSettings: { network: 'tcp', security: 'tls', tlsSettings: { serverName: 'legacy.example.com', allowInsecure: true } }, mux: { enabled: true, concurrency: 4 } },
    { tag: 'frag', protocol: 'freedom', settings: { domainStrategy: 'UseIP', fragment: { packets: 'tlshello' } }, streamSettings: { sockopt: { dialerProxy: 'out1' } } },
    { tag: 'bh', protocol: 'blackhole' }, { tag: 'dns-o', protocol: 'dns' },
  ] }),
  JSON.stringify({ outbounds: [{ protocol: 'trojan', settings: { servers: [{ address: 'tj.example.com', port: 443, password: 'pw' }] }, streamSettings: { network: 'splithttp', splithttpSettings: { path: '/s' }, security: 'tls' } }] }),
  JSON.stringify({ outbounds: [{ type: 'vless', tag: 'sb-out', server: 'sb.example.com', server_port: 443, uuid: U, tls: { enabled: true } }, { type: 'selector', tag: 'sel', outbounds: ['sb-out', 'direct'] }, { type: 'direct', tag: 'direct' }, { type: 'block', tag: 'block' }, { type: 'socks', tag: 'chain', server: '1.1.1.1', server_port: 1, detour: 'sb-out' }] }),
  JSON.stringify({ type: 'shadowsocks', tag: 'single', server: '9.9.9.9', server_port: 8388, method: 'aes-128-gcm', password: 'p' }),
];

const TEXTS = [
  'some text before vless://' + U + '@a.example:443?security=tls#one and after, trojan://p@b.example:443#two\nnot a link\nftp://nope\nhttps://ignored.example/sub',
  b64(LINKS.slice(0, 3).join('\n')),
  '\uFEFF  \u200E' + LINKS[1] + '\u200F  ',
  '// comment\n{ "outbounds": [ { "protocol": "socks", "settings": { "servers": [ { "address": "c.example.com", "port": 1080, "users": [ { "user": "u", "pass": "p" } ] } ] }, }, ], /* x */ }',
  'vless://x', 'vless://' + U + '@:443', 'ss://###', 'trojan://@h.example.com:443', 'vmess://' + b64('{"add":"","id":""}'), 'tuic://u:p@h.example.com:notaport', '', '   ',
  '[' + JSONS[3] + ',' + JSONS[1] + ']',
  ...require('./clash-samples'),
];

const SETTINGS = [
  { name: 'default', s: {} },
  { name: 'full', s: { bypassIran: true, bypassLan: true, blockAds: true, blockQuic: true, ipv6: true, sniffing: false, fragment: true, fragmentLength: '10-20', fragmentDelay: '1-2', mux: true, muxConcurrency: 4, fingerprint: 'safari', allowInsecure: true, logLevel: 'debug', remoteDns: 'tls://dns.google', directDns: '8.8.4.4', directDomains: ['example.ir', 'full:exact.example.com', 'geoip:cn', '10.0.0.0/8', 'keyword:bank', 'regexp:^a.*b$', '# comment', 'https://www.Site.com/path', '*.wild.example'], proxyDomains: ['geosite:google', 'proxy.example.com', '2001:db8::/32'], blockDomains: ['ads.example.com', '1.2.3.4'] } },
  { name: 'bare', s: { bypassIran: false, bypassLan: false, remoteDns: 'local', directDns: 'https://dns.example.com:8443/custom', mux: true } },
  { name: 'h3', s: { remoteDns: 'h3://9.9.9.9', directDns: '[2001:4860:4860::8888]:53', bypassIran: true, core: 'singbox' } },
  { name: 'xray', s: { core: 'xray', remoteDns: 'udp://8.8.8.8' } },
];
const ruleSetDir = '/geo/rule-sets';
const HAVE = ['geosite-category-ads-all', 'geosite-category-ir', 'geoip-ir'];
// the generator checks the rule-set files on disk; pretend they exist
const realExists = fs.existsSync;
fs.existsSync = (p) => (String(p).startsWith(ruleSetDir) ? HAVE.includes(path.basename(String(p), '.srs')) : realExists(p));

const strip = (p) => { const c = JSON.parse(JSON.stringify(p)); delete c.id; return c; };
const out = { links: [], texts: [], names: [], settings: SETTINGS, ruleSets: HAVE, ruleSetDir, dns: [], entries: [] };

function configsFor(p) {
  const res = { describe: parser.describe(p), needsRelay: p.protocol !== 'custom' && genX.needsRelay(p), xraySupports: genX.supports(p), singboxSupports: genS.supports(p), bySettings: {} };
  for (const { name, s: patch } of SETTINGS) {
    const s = Object.assign({}, DEFAULT_SETTINGS, { directDns: '10.0.2.3' }, patch);
    const e = {};
    try { const pick = resolveCore(p, s); e.core = pick.core; e.fallback = pick.fallback; } catch { e.core = null; }
    if (res.xraySupports) e.xray = genX.buildXray(p, s, { mixedPort: 20001, metricsPort: 0, relayPort: 20002, listen: '127.0.0.1', dnsHijack: true });
    if (res.singboxSupports) e.singbox = genS.buildSingbox(p, s, { mixedPort: 20001, clashPort: 0, tun: false, ruleSetDir, serverDomains: [p.address], listen: '127.0.0.1', noAutoDetect: true });
    res.bySettings[name] = e;
  }
  return JSON.parse(JSON.stringify(res));
}

for (const link of LINKS.concat(JSONS)) {
  const r = parser.parseMany(link);
  if (r.profiles.length !== 1) throw new Error('fixture does not parse: ' + link.slice(0, 60) + ' ' + JSON.stringify(r.errors));
  const p = r.profiles[0];
  const isJson = link.trim().startsWith('{');
  const prof = strip(p); if (isJson) delete prof.raw;
  const item = { input: link, profile: prof, renamed: parser.renameRaw(p, 'نام تازه & new/name'), ...configsFor(p) };
  if (!isJson) {
    // link -> profile -> link -> profile must be lossless, also through the editor's flat form
    const again = strip(parser.parseLink(linkbuild.buildLink(p))); delete again.raw; const want = Object.assign({}, prof); delete want.raw;
    assert.deepStrictEqual(again, want, 'rebuilt link differs for ' + link.slice(0, 50));
    const same = strip(linkbuild.applyFlat(p, linkbuild.toFlat(p))); delete same.raw;
    assert.deepStrictEqual(same, want, 'flat round trip differs for ' + link.slice(0, 50));
    item.flat = linkbuild.toFlat(p);
    // a typical edit: every profile gets a new server, and the stream-based ones a new transport and TLS setup
    const patch = { name: 'ویرایش‌شده ' + out.links.length, address: '203.0.113.7', port: '8443' };
    if (['vless', 'vmess', 'trojan'].includes(p.protocol)) Object.assign(patch, { 'transport.type': 'grpc', 'transport.serviceName': 'svc new', 'transport.multiMode': '1', 'tls.type': 'tls', 'tls.sni': 'new.example.com', 'tls.alpn': 'h2, http/1.1', 'tls.fingerprint': 'firefox', 'tls.allowInsecure': '' });
    if (p.protocol === 'vless') Object.assign(patch, { 'tls.type': 'reality', 'tls.publicKey': 'PUBKEY', 'tls.shortId': 'abcd', uuid: '11111111-2222-4333-8444-555555555555' });
    if (p.protocol === 'hysteria2') Object.assign(patch, { 'hy2.obfs': 'salamander', 'hy2.obfsPassword': 'o b', 'hy2.upMbps': '20', 'tls.allowInsecure': '1' });
    if (p.protocol === 'wireguard') Object.assign(patch, { 'wg.addresses': '10.1.1.2/32, fd00::9/128', 'wg.reserved': '7,8,9', 'wg.mtu': '1300' });
    if (p.protocol === 'shadowsocks') Object.assign(patch, { method: 'aes-256-gcm', password: 'p:w@d' });
    if (p.protocol === 'socks') Object.assign(patch, { username: 'new user', password: 'p@ss:word' });
    const ed = strip(linkbuild.applyFlat(p, patch)); delete ed.raw;
    item.patch = patch; item.edited = ed;
  }
  out.links.push(item);
}
for (const t of TEXTS) {
  const r = parser.parseMany(t);
  out.texts.push({ input: t, profiles: r.profiles.map((p) => { const c = strip(p); if (p.protocol === 'custom') delete c.raw; return c; }), errorCount: r.errors.length });
}
// latency-test batches (with the Android overrides applied, as android-main.js did)
{
  const s = Object.assign({}, DEFAULT_SETTINGS, { directDns: '10.0.2.3' });
  const parsed = LINKS.concat(JSONS).map((l) => parser.parseMany(l).profiles[0]);
  const xs = parsed.filter((p) => genX.supports(p)).map((p, i) => ({ profile: p, port: 21000 + i, relayPort: 22000 + i }));
  const sb = parsed.filter((p) => genS.supports(p)).map((p, i) => ({ profile: p, port: 23000 + i, relayPort: 24000 + i }));
  const sbCfg = genS.buildSingboxBatch(sb, s);
  sbCfg.dns = { servers: [{ tag: 'dns-direct', type: 'udp', server: s.directDns }] }; sbCfg.route.auto_detect_interface = false;
  out.batch = { xrayInputs: xs.map((x) => x.profile.raw), singboxInputs: sb.map((x) => x.profile.raw), xray: JSON.parse(JSON.stringify(genX.buildXrayBatch(xs, s))), singbox: JSON.parse(JSON.stringify(sbCfg)) };
}
// two-server chains: every protocol behind and in front of every kind of transport
out.chains = [];
{
  const parsed = LINKS.map((l) => parser.parseMany(l).profiles[0]); const s = Object.assign({}, DEFAULT_SETTINGS, { directDns: '10.0.2.3', fragment: true });
  for (let i = 0; i < parsed.length; i++) for (const j of [0, 2, 25, (i * 7 + 3) % parsed.length]) {
    const p = parsed[i]; const front = parsed[j]; const c = { p: p.raw, front: front.raw, core: null };
    try { c.core = resolveCore(p, s, front).core; } catch { /* cannot be chained */ }
    if (genX.supports(p) && genX.supports(front)) c.xray = genX.buildXray(p, s, { mixedPort: 20001, relayPort: 20002, relayPort2: 20003, listen: '127.0.0.1', dnsHijack: true, front });
    const inner = require('../src/main/coresel').innerOf(p);
    if (genS.supports(inner) && genS.supports(front)) c.singbox = genS.buildSingbox(p, s, { mixedPort: 20001, clashPort: 0, tun: false, ruleSetDir, serverDomains: [front.address], listen: '127.0.0.1', noAutoDetect: true, front });
    if (c.xray) c.xrayBatch = genX.buildXrayBatch([{ profile: p, front, port: 21000, relayPort: 22000, relayPort2: 23000 }], s);
    out.chains.push(JSON.parse(JSON.stringify(c)));
  }
}
// sharing with other devices: the extra door in both cores, with and without a password, alone and in a chain
out.share = [];
{
  const share = require('../src/main/share');
  const parsed = LINKS.map((l) => parser.parseMany(l).profiles[0]);
  const variants = [{ share: true, sharePort: 10810 }, { share: true, sharePort: 23456, shareAuth: true, shareUser: 'paradis', sharePass: 'ab12cd34' }, { share: true, shareAuth: true, sharePass: '' }, { share: false, shareAuth: true, sharePass: 'x' }];
  for (let i = 0; i < parsed.length; i += 3) for (const [k, v] of variants.entries()) {
    const p = parsed[i]; const front = k === 1 ? parsed[2] : null; const s = Object.assign({}, DEFAULT_SETTINGS, { directDns: '10.0.2.3' }, v);
    const c = { p: p.raw, front: front ? front.raw : '', settings: v, option: share.option(s) };
    if (genX.supports(p) && (!front || genX.supports(front))) c.xray = genX.buildXray(p, s, { mixedPort: 20001, relayPort: 20002, relayPort2: 20003, listen: '127.0.0.1', dnsHijack: true, front, share: share.option(s) });
    const inner = front ? require('../src/main/coresel').innerOf(p) : p;
    if (genS.supports(inner) && (!front || genS.supports(front))) c.singbox = genS.buildSingbox(p, s, { mixedPort: 20001, clashPort: 0, tun: false, ruleSetDir, serverDomains: [(front || p).address], listen: '127.0.0.1', noAutoDetect: true, front, share: share.option(s) });
    out.share.push(JSON.parse(JSON.stringify(c)));
  }
  out.shareLinks = [['192.168.1.20', 10810, 'paradis', 'ab12cd34', 'Paradis'], ['10.0.0.7', 23456, '', '', 'Paradis'], ['192.168.43.1', 10810, 'u', 'p', 'پارادیس من']].map((a) => ({ args: a, link: share.link(...a), parsed: (() => { const q = parser.parseLink(share.link(...a)); return [q.protocol, q.address, q.port, q.username || '', q.password || '', q.name]; })() }));
  out.shareRank = [[['wlan0', '192.168.1.20'], ['rmnet_data0', '10.20.30.40'], ['tun0', '172.19.0.1'], ['lo', '127.0.0.1'], ['ap0', '192.168.43.1'], ['eth0', '10.0.0.5'], ['x', '169.254.1.1'], ['wlan1', '172.20.1.4'], ['p2p0', '100.64.0.9']]].map((list) => ({ list, want: ['192.168.1.20', '192.168.43.1', '10.0.0.5', '172.20.1.4', '100.64.0.9'] }));
}
// leak test: the same verdicts on both platforms
out.leak = [];
{
  const leak = require('../src/main/leak');
  const real = { ip: '5.1.1.1', country: 'Iran', code: 'IR' }; const seen = { ip: '9.9.9.9', country: 'Germany', code: 'DE' };
  const base = { real, seen, seenV6: '', localV6: [], dns: [{ ip: '1.2.3.4', country: 'Germany', org: 'Cloudflare' }] };
  const cases = [{}, { seen: real }, { seen: null }, { real: null }, { real: null, seen: null, dns: [] }, { seenV6: '2001:db8::1', localV6: ['2001:0db8:0:0:0:0:0:1'] }, { seenV6: '2a01:4f8::5', localV6: ['2001:db8::1', 'fe80::1%wlan0'] }, { localV6: ['2001:db8::1'] },
    { dns: [{ ip: '1.2.3.4', country: 'Germany', org: '' }, { ip: '5.5.5.5', country: 'Iran', org: 'ISP' }] }, { dns: [{ ip: '5.5.5.5', country: 'Iran', org: '' }], seen: { ip: '5.9.9.9', country: 'Iran', code: 'IR' } }, { dns: [{ ip: '5.5.5.5', country: 'x', code: 'ir' }] }, { dns: [{ ip: '5.1.1.1', country: '' }] }, { dns: [] },
    { dns: [{ ip: '1.1.1.1', country: 'Germany' }, { ip: '1.1.1.1', country: 'Germany' }, { ip: '', country: 'Iran' }] }, { real: { ip: '5.1.1.1', country: '', code: '' }, dns: [{ ip: '7.7.7.7', country: 'Iran' }] }, { real: { ip: '5.1.1.1', country: 'IRAN', code: '' }, seen: { ip: '9.9.9.9', country: '', code: '' }, dns: [{ ip: '7.7.7.7', country: 'iran' }] }];
  for (const c of cases) { const m = Object.assign({}, base, c); if (m.seenV6 === '') m.seenV6 = null; out.leak.push(JSON.parse(JSON.stringify({ m, want: leak.judge(m) }))); }
  out.leakParse = { v4: ['{"status":"success","country":"Iran","countryCode":"ir","query":"5.1.1.1"}', ' 8.8.8.8\n', '<html>', '{"status":"fail"}', '999.1', ''].map((x) => ({ input: x, want: leak.parseV4(x) })), v6: ['2A01:4F8::1\n', '1.2.3.4', '', 'nope'].map((x) => ({ input: x, want: leak.parseV6(x) })), dns: ['{"dns":{"geo":"United States - Google LLC","ip":"172.253.2.27"}}', '{"dns":{"geo":"Iran","ip":"5.5.5.5"}}', '{"dns":{}}', 'x', '{"edns":{"ip":"1.1.1.1"}}'].map((x) => ({ input: x, want: leak.parseDns(x) })), norm: ['2001:db8::1', '2001:0DB8:0:0:0:0:0:1', '::1', 'fe80::1%wlan0', '2a01:4f8:0:0:0:0:0:5', '::'].map((x) => ({ input: x, want: leak.norm6(x) })) };
}
// access lines of Xray -> rows of the connection list
out.access = ['2026/12/30 23:43:37.5 from tcp:127.0.0.1:5 accepted tcp:192.0.2.2:18080 [mixed-in >> proxy]', 'x from 127.0.0.1:5 accepted //A.example.com:443 [mixed-in -> direct]', 'x accepted http://a.example.com/x?y=1:2 [mixed-in -> block]', 'x accepted udp:1.1.1.1:53 [mixed-in -> dns-out]', 'x accepted tcp:a:1 [direct-in -> direct]', 'x accepted tcp:[2001:db8::1]:443 [mixed-in -> proxy]', 'nothing'].map((input) => ({ input, row: require('../src/main/connlog').parseAccess(input) }));
for (const n of ['🇩🇪 Server 1', 'Frankfurt-02', 'NL | Amsterdam', 'آلمان ۲', 'tehran-direct', 'US-East', 'My IP TV', 'fast server', 'Hong Kong 3', '[TR] x', 'uk_london', 'vip-SG-01', 'GB premium', '🇺🇸🇩🇪 multi', 'server.de.example', 'ID server']) out.names.push({ name: n, country: geo.fromName(n) });
const rules = require('../src/main/rules');
for (const a of ['', 'local', 'https://1.1.1.1/dns-query', 'https://dns.example.com:8443/custom', 'tls://dns.google', 'h3://9.9.9.9', 'udp://8.8.8.8:5353', '8.8.8.8', '[2001:4860:4860::8888]:53', 'quic://dns.adguard.com', 'weird value/x']) { const d = rules.parseDns(a); out.dns.push({ input: a, type: d.type, host: d.host || '', port: d.port || 0, path: d.path || '' }); }
for (const e of ['example.com', '*.a.example.com', 'https://B.example.com/x/y', 'geosite:cn', 'GEOIP:ir', 'full:a.b', '1.2.3.4', '10.0.0.0/8', '2001:db8::/32', '::1', '#c', '', 'keyword:foo', '01.2.3.4', '999.1.1.1']) { const c = rules.classify(e); out.entries.push({ input: e, kind: c ? c.kind : null, value: c ? c.value : null }); }

const target = path.join(root, 'android', 'app', 'src', 'test', 'resources', 'fixtures.json');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(out));
console.log(`fixtures: ${out.links.length} configs x ${SETTINGS.length} settings, ${out.texts.length} texts -> ${path.relative(root, target)} (${Math.round(fs.statSync(target).size / 1024)} KB)`);
