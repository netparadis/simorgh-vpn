'use strict';
// Builds an Xray-core JSON config from a normalized profile.
const { splitEntries } = require('./rules');

const XRAY_PROTOCOLS = ['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'wireguard'];
const XRAY_TRANSPORTS = ['tcp', 'ws', 'grpc', 'httpupgrade', 'xhttp', 'kcp', 'udp'];

function supports(p) {
  if (p.protocol === 'custom') return p.customCore === 'xray';
  if (!XRAY_PROTOCOLS.includes(p.protocol)) return false;
  if (p.plugin) return false;
  const tt = (p.transport && p.transport.type) || 'tcp';
  // Xray 26 removed allowInsecure; such TLS profiles only work on sing-box (unless the transport is Xray-only)
  if (p.tls && p.tls.type === 'tls' && p.tls.allowInsecure && !['xhttp', 'kcp'].includes(tt)) return false;
  return XRAY_TRANSPORTS.includes((p.transport && p.transport.type) || 'tcp');
}

function clean(o) {
  if (Array.isArray(o)) return o;
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === '') delete o[k];
    else if (Array.isArray(v) && !v.length) delete o[k];
    else if (typeof v === 'object' && !Array.isArray(v)) { clean(v); }
  }
  return o;
}

function streamSettings(p, s) {
  const t = p.transport || { type: 'tcp' };
  const tls = p.tls || { type: 'none' };
  const ss = { network: t.type === 'tcp' ? 'raw' : t.type };
  const fp = s.fingerprint || tls.fingerprint || '';
  if (tls.type === 'tls') {
    ss.security = 'tls';
    ss.tlsSettings = clean({
      serverName: tls.sni || (t.host ? String(t.host).split(',')[0] : '') || undefined,
      alpn: tls.alpn && tls.alpn.length ? tls.alpn : undefined,
      fingerprint: fp || (t.type === 'tcp' ? undefined : 'chrome'),
      echConfigList: tls.ech || undefined,
    });
  } else if (tls.type === 'reality') {
    ss.security = 'reality';
    ss.realitySettings = clean({
      serverName: tls.sni, fingerprint: fp || 'chrome', publicKey: tls.publicKey, shortId: tls.shortId || '',
      spiderX: tls.spiderX || undefined, mldsa65Verify: tls.pqv || undefined,
    });
    if (ss.realitySettings.shortId === undefined) ss.realitySettings.shortId = '';
  } else ss.security = 'none';

  switch (t.type) {
    case 'ws':
      ss.wsSettings = clean({ path: t.path || '/', host: t.host || undefined });
      break;
    case 'httpupgrade':
      ss.httpupgradeSettings = clean({ path: t.path || '/', host: t.host || undefined });
      break;
    case 'xhttp':
      ss.xhttpSettings = clean({ path: t.path || '/', host: t.host || undefined, mode: t.mode || 'auto', extra: t.extra || undefined });
      break;
    case 'grpc':
      ss.grpcSettings = clean({ serviceName: t.serviceName || '', multiMode: !!t.multiMode, authority: t.authority || undefined });
      break;
    case 'kcp':
      ss.kcpSettings = clean({ seed: t.seed || undefined, header: t.headerType && t.headerType !== 'none' ? { type: t.headerType } : undefined });
      break;
    case 'tcp':
      if (t.headerType === 'http') {
        ss.rawSettings = { header: { type: 'http', request: { version: '1.1', method: 'GET', path: String(t.path || '/').split(','), headers: clean({ Host: t.host ? String(t.host).split(',') : undefined, 'User-Agent': ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'], Connection: ['keep-alive'] }) } } };
      }
      break;
    default: break;
  }
  if (s.fragment && tls.type !== 'none' && ['tcp', 'ws', 'grpc', 'httpupgrade', 'xhttp'].includes(t.type)) {
    ss.finalmask = { tcp: [{ type: 'fragment', settings: { packets: 'tlshello', length: s.fragmentLength || '100-200', delay: s.fragmentDelay || '10-20' } }] };
  }
  return ss;
}

function buildOutbound(p, s, tag) {
  const o = { tag, protocol: p.protocol };
  const t = (p.transport && p.transport.type) || 'tcp';
  const mux = (s.mux && !p.flow && t !== 'xhttp') ? { maxInnerConns: s.muxConcurrency || 8, xudpMaxInnerConns: 16, xudpProxyUDP443: 'reject' } : undefined;
  switch (p.protocol) {
    case 'vless':
      o.settings = clean({ address: p.address, port: p.port, id: p.uuid, encryption: p.encryption || 'none', flow: p.flow || undefined, multiplex: mux });
      break;
    case 'vmess':
      o.settings = clean({ address: p.address, port: p.port, id: p.uuid, security: p.security || 'auto', multiplex: mux });
      break;
    case 'trojan':
      o.settings = { address: p.address, port: p.port, password: p.password };
      break;
    case 'shadowsocks':
      o.settings = { address: p.address, port: p.port, method: p.method, password: p.password };
      break;
    case 'socks':
      o.settings = clean({ address: p.address, port: p.port, user: p.username || undefined, pass: p.username ? (p.password || '') : undefined });
      break;
    case 'wireguard':
      o.settings = clean({
        secretKey: p.wg.privateKey, address: p.wg.addresses, mtu: p.wg.mtu || 1420, noKernelTun: true,
        reserved: p.wg.reserved && p.wg.reserved.length === 3 ? p.wg.reserved : undefined,
        peers: [clean({ publicKey: p.wg.publicKey, preSharedKey: p.wg.presharedKey || undefined, endpoint: (p.address.includes(':') ? `[${p.address}]` : p.address) + ':' + p.port })],
      });
      if (p.wg.noise) o.streamSettings = { finalmask: { udp: [{ type: 'noise', settings: { reset: '60-120', noise: [{ rand: '40-90', delay: '5-15' }, { rand: '20-60', delay: '5-15' }] } }] } };
      return o;
    default:
      throw new Error('Xray does not support protocol: ' + p.protocol);
  }
  o.streamSettings = streamSettings(p, s);
  return o;
}

// Xray 26.x removed the nested "vnext"/"servers" outbound format; upgrade old JSON configs on the fly.
function migrateLegacy(ob) {
  const st = ob.settings;
  if (st && typeof st === 'object') {
    if (Array.isArray(st.vnext) && st.vnext[0]) {
      const srv = st.vnext[0]; const u = (srv.users && srv.users[0]) || {};
      const flat = { address: srv.address, port: srv.port, id: u.id };
      if (ob.protocol === 'vless') { flat.encryption = u.encryption || 'none'; if (u.flow) flat.flow = u.flow; } else flat.security = u.security || 'auto';
      ob.settings = flat;
    } else if (Array.isArray(st.servers) && st.servers[0] && ['trojan', 'shadowsocks', 'socks', 'http'].includes(ob.protocol)) {
      const srv = st.servers[0]; const u = (srv.users && srv.users[0]) || {};
      const flat = { address: srv.address, port: srv.port };
      if (srv.password !== undefined) flat.password = srv.password;
      if (srv.method) flat.method = srv.method;
      if (u.user) { flat.user = u.user; flat.pass = u.pass || ''; }
      ob.settings = flat;
    }
  }
  if (ob.mux) {
    if (ob.mux.enabled && ob.settings && ['vless', 'vmess'].includes(ob.protocol) && !ob.settings.flow) ob.settings.multiplex = { maxInnerConns: ob.mux.concurrency > 0 ? ob.mux.concurrency : 8 };
    delete ob.mux;
  }
  if (ob.protocol === 'blackhole') { ob.protocol = 'freedom'; ob.settings = { firewall: [{ action: 'block' }] }; }
  if (ob.protocol === 'freedom' && ob.settings) { delete ob.settings.domainStrategy; delete ob.settings.fragment; }
  const ss = ob.streamSettings;
  if (ss) {
    if (ss.tlsSettings) delete ss.tlsSettings.allowInsecure;
    if (ss.network === 'tcp') ss.network = 'raw';
    if (ss.tcpSettings && !ss.rawSettings) { ss.rawSettings = ss.tcpSettings; delete ss.tcpSettings; }
    if (ss.network === 'splithttp') ss.network = 'xhttp';
    if (ss.splithttpSettings && !ss.xhttpSettings) { ss.xhttpSettings = ss.splithttpSettings; delete ss.splithttpSettings; }
  }
  return ob;
}

function isPrivateHost(h) {
  h = String(h || '').toLowerCase();
  if (/^(localhost|.*\.local|.*\.lan|.*\.localhost)$/.test(h)) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.)/.test(h)) return true;
  const m = /^172\.(\d+)\./.exec(h); if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return h === '::1' || /^f[cd]/.test(h) && h.includes(':');
}

// Xray 26 refuses plaintext VLESS to public servers. Such (legacy, unencrypted) configs are
// still common, so they are dialed through a loopback relay inside the same process.
function needsRelay(p) {
  if (p.protocol !== 'vless') return false;
  if (p.tls && p.tls.type !== 'none') return false;
  if (p.encryption && p.encryption !== 'none') return false;
  return !!process.env.SIMORGH_FORCE_RELAY || !isPrivateHost(p.address);
}

/** Adds a server to a config; with `front`, it is dialled through that other server (a two-hop chain). */
function serverOutbounds(p, s, tag, front, frontTag) {
  if (!front) return [buildOutbound(p, s, tag)];
  const main = buildOutbound(require('./coresel').innerOf(p), Object.assign({}, s, { fragment: false }), tag);
  main.streamSettings = Object.assign(main.streamSettings || {}, { sockopt: { dialerProxy: frontTag } });
  return [main, buildOutbound(front, s, frontTag)];
}
/** Relays for whichever of the two needs one. The relay of the second server leaves through the first. */
function relays(cfg, obs, p, front, relayPort, relayPort2) {
  if (needsRelay(p) && relayPort) { applyRelay(cfg, obs[0], p, relayPort, front ? obs[1].tag : null); if (front) delete obs[0].streamSettings.sockopt; }
  if (front && needsRelay(front) && relayPort2) applyRelay(cfg, obs[1], front, relayPort2);
}

function applyRelay(cfg, ob, p, relayPort, via) {
  const t = (p.transport && p.transport.type) || 'tcp';
  const tag = 'relay' + relayPort;
  cfg.inbounds.push({ tag: tag + '-in', listen: '127.0.0.1', port: relayPort, protocol: 'dokodemo-door', settings: { address: p.address, port: p.port, network: t === 'kcp' ? 'udp' : 'tcp' } });
  if (!via) cfg.outbounds.push({ tag: tag + '-out', protocol: 'freedom' });
  cfg.routing.rules.unshift({ type: 'field', inboundTag: [tag + '-in'], outboundTag: via || tag + '-out' });
  ob.settings.address = '127.0.0.1'; ob.settings.port = relayPort;
  const ss = ob.streamSettings || {};
  for (const k of ['wsSettings', 'httpupgradeSettings', 'xhttpSettings']) if (ss[k] && !ss[k].host) ss[k].host = p.address;
}

const BLOCK = () => ({ tag: 'block', protocol: 'freedom', settings: { firewall: [{ action: 'block' }] } });

function customOutbounds(p) {
  const obs = JSON.parse(JSON.stringify(p.custom.outbounds)).map(migrateLegacy);
  const origTag = obs[0].tag;
  obs[0].tag = 'proxy';
  if (origTag && origTag !== 'proxy') {
    // keep chained dialerProxy references working
    const fix = (x) => { if (x && typeof x === 'object') { for (const k of Object.keys(x)) { if (k === 'dialerProxy' && x[k] === origTag) x[k] = 'proxy'; else fix(x[k]); } } };
    obs.slice(1).forEach(fix);
  }
  const tags = new Set(obs.map((x) => x.tag));
  if (!tags.has('direct')) obs.push({ tag: 'direct', protocol: 'freedom' });
  if (!tags.has('block')) obs.push(BLOCK());
  return obs.filter((x) => !['dns'].includes(x.protocol));
}

function userRules(entries, outboundTag) {
  const dom = []; const ips = [];
  for (const e of splitEntries(entries)) {
    if (e.kind === 'ip') ips.push(e.value);
    else if (e.kind === 'geoip') ips.push('geoip:' + e.value);
    else if (e.kind === 'domain') dom.push('domain:' + e.value);
    else dom.push(e.kind + ':' + e.value);
  }
  const r = [];
  if (dom.length) r.push({ type: 'field', domain: dom, outboundTag });
  if (ips.length) r.push({ type: 'field', ip: ips, outboundTag });
  return r;
}

function routingRules(s) {
  const rules = [];
  rules.push(...userRules(s.blockDomains, 'block'));
  rules.push(...userRules(s.proxyDomains, 'proxy'));
  rules.push(...userRules(s.directDomains, 'direct'));
  if (s.blockAds) rules.push({ type: 'field', domain: ['geosite:category-ads-all'], outboundTag: 'block' });
  if (s.blockQuic) rules.push({ type: 'field', network: 'udp', port: '443', outboundTag: 'block' });
  if (s.bypassLan) {
    rules.push({ type: 'field', ip: ['geoip:private'], outboundTag: 'direct' });
    rules.push({ type: 'field', domain: ['geosite:private'], outboundTag: 'direct' });
  }
  if (s.bypassIran) {
    rules.push({ type: 'field', domain: ['geosite:category-ir', 'regexp:.+\\.ir$'], outboundTag: 'direct' });
    rules.push({ type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' });
  }
  return rules;
}

/**
 * @param profile normalized profile
 * @param s settings
 * @param o { mixedPort, metricsPort, listen, share: { port, user, pass } }
 */
function buildXray(profile, s, o) {
  const listen = o.listen || (s.allowLan ? '0.0.0.0' : '127.0.0.1');
  const cfg = {
    log: { loglevel: s.logLevel || 'warning' },
    inbounds: [{
      tag: 'mixed-in', listen, port: o.mixedPort, protocol: 'mixed',
      settings: { auth: 'noauth', udp: true },
      sniffing: { enabled: s.sniffing !== false, destOverride: ['http', 'tls', 'quic'], routeOnly: true },
    }],
    outbounds: [],
    // programs hand the proxy names, not addresses; "IPIfNonMatch" looks a name up when no name rule fits,
    // so the address rules (Iranian and local addresses) apply to it as well. The name itself is still what travels.
    routing: { domainStrategy: 'IPIfNonMatch', rules: routingRules(s) },
  };
  if (profile.protocol === 'custom') cfg.outbounds = customOutbounds(profile);
  else {
    cfg.outbounds = [
      ...serverOutbounds(profile, s, 'proxy', o.front, 'front'),
      s.ipv6 ? { tag: 'direct', protocol: 'freedom' } : { tag: 'direct', protocol: 'freedom', streamSettings: { sockopt: { domainStrategy: 'UseIPv4' } } },
      BLOCK(),
    ];
  }
  if (profile.protocol !== 'custom') relays(cfg, cfg.outbounds, profile, o.front, o.relayPort, o.relayPort2);
  if (o.dnsHijack) {
    // Android VPN: answer the apps' plain DNS queries with Xray's own resolver (DoH through the proxy),
    // so servers without UDP support still resolve names.
    const remote = String(s.remoteDns || 'https://1.1.1.1/dns-query');
    cfg.dns = { servers: [/^(local|localhost|system)$/i.test(remote) ? 'localhost' : remote.replace(/^tls:\/\//, 'tcp://').replace(/^udp:\/\//, '')], queryStrategy: s.ipv6 ? 'UseIP' : 'UseIPv4' };
    cfg.outbounds.push({ tag: 'dns-out', protocol: 'dns' });
    cfg.routing.rules.unshift({ type: 'field', inboundTag: ['mixed-in'], port: '53', outboundTag: 'dns-out' });
  } else {
    // Names are looked up through the tunnel (the local network's answers are often forged, and a forged
    // private address would send a blocked site "direct"); Iranian names are asked locally so they get
    // their nearest, domestic address. WireGuard needs this in any case: it takes addresses, not names.
    const remote = String(s.remoteDns || 'https://1.1.1.1/dns-query');
    if (!/^(local|localhost|system)$/i.test(remote)) {
      const servers = [remote.replace(/^tls:\/\//, 'tcp://').replace(/^udp:\/\//, '')];
      // every name that a rule sends direct (Iranian sites, names of the local network, the user's own list)
      // is asked from the system's DNS, exactly as before
      const directNames = [...new Set(cfg.routing.rules.filter((r) => r.outboundTag === 'direct' && Array.isArray(r.domain)).flatMap((r) => r.domain))];
      if (directNames.length) servers.push({ address: 'localhost', domains: directNames, skipFallback: true });
      cfg.dns = { servers, queryStrategy: s.ipv6 ? 'UseIP' : 'UseIPv4' };
    } else if (profile.protocol !== 'wireguard') cfg.routing.domainStrategy = 'AsIs';
  }
  {
    // a DNS server given by name must never need a lookup of its own name to be routed: a name rule at the
    // end of the list settles it before any lookup (rules above it keep their say)
    const m = /^(?:[a-z0-9+]+:\/\/)?([^/:\s]+)/i.exec(String(s.remoteDns || ''));
    const host = m ? m[1] : '';
    if (cfg.dns && host && !/^[\d.]+$/.test(host) && !/^(local|localhost|system)$/i.test(host)) cfg.routing.rules.push({ type: 'field', domain: ['full:' + host], outboundTag: 'proxy' });
  }
  if (o.share && o.share.port) {
    // a second door for other devices on the network; same rules as the local one
    const auth = o.share.user ? { auth: 'password', accounts: [{ user: o.share.user, pass: o.share.pass || '' }], udp: true } : { auth: 'noauth', udp: true };
    cfg.inbounds.push({ tag: 'share-in', listen: '0.0.0.0', port: o.share.port, protocol: 'mixed', settings: auth, sniffing: { enabled: s.sniffing !== false, destOverride: ['http', 'tls', 'quic'], routeOnly: true } });
  }
  if (o.directPort) {
    // a local door straight to the "direct" outbound: lets the app tell "my internet is down" from "the server is down"
    cfg.inbounds.push({ tag: 'direct-in', listen: '127.0.0.1', port: o.directPort, protocol: 'mixed', settings: { auth: 'noauth', udp: false } });
    cfg.routing.rules.unshift({ type: 'field', inboundTag: ['direct-in'], outboundTag: 'direct' });
  }
  if (o.metricsPort) {
    cfg.stats = {};
    cfg.policy = { system: { statsOutboundUplink: true, statsOutboundDownlink: true } };
    cfg.metrics = { tag: 'metrics', listen: '127.0.0.1:' + o.metricsPort };
  }
  return cfg;
}

// One process, many profiles: inbound i -> outbound i. Used for latency tests.
function buildXrayBatch(items, s) {
  const cfg = { log: { loglevel: 'none' }, inbounds: [], outbounds: [], routing: { domainStrategy: 'AsIs', rules: [] } };
  const ts = Object.assign({}, s, { mux: false });
  for (const it of items) {
    const tag = 'o' + it.port;
    let obs;
    if (it.profile.protocol === 'custom') { obs = [migrateLegacy(JSON.parse(JSON.stringify(it.profile.custom.outbounds[0])))]; obs[0].tag = tag; } else obs = serverOutbounds(it.profile, ts, tag, it.front, 'f' + it.port);
    if (it.profile.protocol !== 'custom') relays(cfg, obs, it.profile, it.front, it.relayPort, it.relayPort2);
    cfg.inbounds.push({ tag: 'i' + it.port, listen: '127.0.0.1', port: it.port, protocol: 'mixed', settings: { auth: 'noauth', udp: false } });
    cfg.outbounds.push(...obs);
    cfg.routing.rules.push({ type: 'field', inboundTag: ['i' + it.port], outboundTag: tag });
  }
  cfg.outbounds.push(BLOCK());
  return cfg;
}

module.exports = { buildXray, buildXrayBatch, buildOutbound, supports, needsRelay, migrateLegacy };
