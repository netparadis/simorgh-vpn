'use strict';
// Builds a sing-box (1.12+ / 1.14 format) JSON config from a normalized profile.
const fs = require('fs');
const path = require('path');
const { splitEntries, parseDns } = require('./rules');

const SB_PROTOCOLS = ['vless', 'vmess', 'trojan', 'shadowsocks', 'hysteria2', 'tuic', 'socks', 'wireguard'];
const SB_TRANSPORTS = ['tcp', 'ws', 'grpc', 'h2', 'httpupgrade', 'quic', 'udp'];

function supports(p) {
  if (p.protocol === 'custom') return p.customCore === 'singbox';
  if (!SB_PROTOCOLS.includes(p.protocol)) return false;
  if (p.wg && p.wg.noise) return false;
  const t = p.transport || { type: 'tcp' };
  if (!SB_TRANSPORTS.includes(t.type || 'tcp')) return false;
  if (t.type === 'tcp' && t.headerType === 'http') return false;
  if (p.protocol === 'vless' && p.encryption && p.encryption !== 'none') return false;
  if (p.tls && p.tls.pqv) return false;
  return true;
}

function clean(o) {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === '') delete o[k];
    else if (Array.isArray(v)) { if (!v.length) delete o[k]; } else if (typeof v === 'object') clean(v);
  }
  return o;
}

function tlsBlock(p, s, quic) {
  const tls = p.tls || { type: 'none' };
  if (tls.type === 'none') return undefined;
  const t = p.transport || {};
  const o = {
    enabled: true,
    server_name: tls.sni || (t.host ? String(t.host).split(',')[0] : '') || undefined,
    insecure: (tls.allowInsecure || s.allowInsecure) ? true : undefined,
    alpn: tls.alpn && tls.alpn.length ? tls.alpn : undefined,
    disable_sni: tls.disableSni ? true : undefined,
  };
  if (!quic) {
    const fp = s.fingerprint || tls.fingerprint || (tls.type === 'reality' ? 'chrome' : '');
    if (fp) o.utls = { enabled: true, fingerprint: fp === 'randomized' ? 'randomized' : fp };
    if (tls.type === 'reality') o.reality = { enabled: true, public_key: tls.publicKey, short_id: tls.shortId || '' };
    if (s.fragment) o.fragment = true;
  }
  const out = clean(o);
  if (tls.type === 'reality' && out.reality && out.reality.short_id === undefined) out.reality.short_id = '';
  return out;
}

function transportBlock(p) {
  const t = p.transport || { type: 'tcp' };
  switch (t.type) {
    case 'ws': {
      let pth = t.path || '/';
      const o = { type: 'ws' };
      const m = /[?&]ed=(\d+)/.exec(pth);
      if (m) {
        o.max_early_data = parseInt(m[1], 10); o.early_data_header_name = 'Sec-WebSocket-Protocol';
        pth = pth.replace(/([?&])ed=\d+&?/, '$1').replace(/[?&]$/, '');
      }
      o.path = pth || '/';
      if (t.host) o.headers = { Host: String(t.host).split(',')[0] };
      return o;
    }
    case 'grpc': return clean({ type: 'grpc', service_name: t.serviceName || '' });
    case 'h2': return clean({ type: 'http', host: t.host ? String(t.host).split(',').map((x) => x.trim()) : undefined, path: t.path || '/' });
    case 'httpupgrade': return clean({ type: 'httpupgrade', host: t.host || undefined, path: t.path || '/' });
    case 'quic': return { type: 'quic' };
    default: return undefined;
  }
}

function buildOutbound(p, s, tag) {
  const b = { type: p.protocol, tag, server: p.address, server_port: p.port };
  switch (p.protocol) {
    case 'vless':
      return clean(Object.assign(b, { uuid: p.uuid, flow: p.flow || undefined, packet_encoding: 'xudp', tls: tlsBlock(p, s), transport: transportBlock(p) }));
    case 'vmess':
      return clean(Object.assign(b, { uuid: p.uuid, security: p.security && p.security !== 'none' ? p.security : (p.security || 'auto'), alter_id: p.alterId || 0, packet_encoding: 'xudp', tls: tlsBlock(p, s), transport: transportBlock(p) }));
    case 'trojan':
      return clean(Object.assign(b, { password: p.password, tls: tlsBlock(p, s), transport: transportBlock(p) }));
    case 'shadowsocks':
      return clean(Object.assign(b, { method: p.method, password: p.password, plugin: p.plugin || undefined, plugin_opts: p.pluginOpts || undefined, tls: undefined }));
    case 'socks':
      return clean(Object.assign(b, { version: '5', username: p.username || undefined, password: p.username ? p.password : undefined }));
    case 'hysteria2': {
      const h = p.hy2 || {};
      const ports = h.ports ? String(h.ports).split(',').map((x) => x.trim()).filter(Boolean).map((x) => (x.includes('-') ? x.replace('-', ':') : x + ':' + x)) : undefined;
      return clean(Object.assign(b, {
        password: p.password, server_ports: ports,
        up_mbps: h.upMbps || undefined, down_mbps: h.downMbps || undefined,
        obfs: h.obfs ? { type: h.obfs, password: h.obfsPassword || '' } : undefined,
        tls: tlsBlock(p, s, true) || { enabled: true },
      }));
    }
    case 'tuic': {
      const tu = p.tuic || {};
      return clean(Object.assign(b, { uuid: p.uuid, password: p.password, congestion_control: tu.congestion || 'bbr', udp_relay_mode: tu.udpRelayMode || 'native', tls: tlsBlock(p, s, true) || { enabled: true } }));
    }
    default: throw new Error('sing-box does not support protocol: ' + p.protocol);
  }
}

function buildWireguardEndpoint(p, tag) {
  return clean({
    type: 'wireguard', tag, mtu: p.wg.mtu || 1408, address: p.wg.addresses, private_key: p.wg.privateKey,
    peers: [clean({ address: p.address, port: p.port, public_key: p.wg.publicKey, pre_shared_key: p.wg.presharedKey || undefined, allowed_ips: ['0.0.0.0/0', '::/0'], reserved: p.wg.reserved && p.wg.reserved.length === 3 ? p.wg.reserved : undefined })],
  });
}

/** Adds a server to a config; with `front`, it is dialled through that other server (a two-hop chain). */
function addServer(cfg, p, s, tag, front, frontTag) {
  const put = (x, tg, st) => { const o = x.protocol === 'wireguard' ? buildWireguardEndpoint(x, tg) : buildOutbound(x, st, tg); if (x.protocol === 'wireguard') (cfg.endpoints = cfg.endpoints || []).push(o); else cfg.outbounds.push(o); return o; };
  const main = put(front ? innerOf(p) : p, tag, front ? Object.assign({}, s, { fragment: false }) : s);
  if (front) { put(front, frontTag, s); main.detour = frontTag; }
}
const innerOf = (p) => require('./coresel').innerOf(p);

function matchers(entries) {
  const m = { domain: [], domain_suffix: [], domain_keyword: [], domain_regex: [], ip_cidr: [] };
  for (const e of splitEntries(entries)) {
    if (e.kind === 'ip') m.ip_cidr.push(e.value);
    else if (e.kind === 'domain') m.domain_suffix.push(e.value);
    else if (e.kind === 'full') m.domain.push(e.value);
    else if (e.kind === 'keyword') m.domain_keyword.push(e.value);
    else if (e.kind === 'regexp') m.domain_regex.push(e.value);
  }
  clean(m);
  return Object.keys(m).length ? m : null;
}
function domainOnly(m) { if (!m) return null; const c = Object.assign({}, m); delete c.ip_cidr; return Object.keys(c).length ? c : null; }

// Windows image names are case-insensitive, so match them with a case-insensitive path regex.
function procMatch(names) {
  const list = names.filter(Boolean);
  if (list.length && list.every((n) => /\.exe$/i.test(n))) return { process_path_regex: list.map((n) => '(?i)(^|[\\\\/])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') };
  return { process_name: list };
}

function dnsServer(tag, addr, extra) {
  const d = parseDns(addr);
  if (d.type === 'local') return { tag, type: 'local' };
  const o = { tag, type: d.type, server: d.host };
  if (d.port) o.server_port = d.port;
  if ((d.type === 'https' || d.type === 'h3') && d.path && d.path !== '/dns-query') o.path = d.path;
  return Object.assign(o, extra || {});
}
function isIp(h) { return /^[\d.]+$/.test(h) || String(h).includes(':'); }

/**
 * @param profile normalized profile (ignored when o.chainSocksPort is set)
 * @param s settings
 * @param o { mixedPort, clashPort, tun, chainSocksPort, ruleSetDir, directProcesses[], serverDomains[], listen }
 */
function buildSingbox(profile, s, o) {
  const chain = !!o.chainSocksPort;
  // sing-box always logs at "info" (or finer) so the app can see its "started" line;
  // the engine hides lines below the level the user chose.
  const lvl = ['debug', 'trace'].includes(s.logLevel) ? s.logLevel : 'info';
  const cfg = { log: { level: lvl, timestamp: true }, dns: {}, inbounds: [], outbounds: [], route: {} };
  const haveSet = (n) => o.ruleSetDir && fs.existsSync(path.join(o.ruleSetDir, n + '.srs'));
  const used = new Set();
  const useSet = (n) => { if (haveSet(n)) { used.add(n); return true; } return false; };

  // ---- inbounds
  if (!chain && o.mixedPort) cfg.inbounds.push({ type: 'mixed', tag: 'mixed-in', listen: o.listen || (s.allowLan ? '0.0.0.0' : '127.0.0.1'), listen_port: o.mixedPort });
  if (!chain && o.share && o.share.port) {
    // a second door for other devices on the network; same rules as the local one
    const inb = { type: 'mixed', tag: 'share-in', listen: '0.0.0.0', listen_port: o.share.port };
    if (o.share.user) inb.users = [{ username: o.share.user, password: o.share.pass || '' }];
    cfg.inbounds.push(inb);
  }
  if (o.tun) {
    cfg.inbounds.push({
      type: 'tun', tag: 'tun-in', interface_name: o.tunName || 'simorgh-tun',
      address: s.ipv6 ? [o.tunAddr4 || '172.19.0.1/30', o.tunAddr6 || 'fdfe:dcba:9876::1/126'] : [o.tunAddr4 || '172.19.0.1/30'], mtu: s.tunMtu || 9000,
      auto_route: true, strict_route: s.strictRoute !== false, stack: s.tunStack || 'mixed',
    });
  }

  // ---- outbounds
  if (chain) {
    cfg.outbounds.push({ type: 'socks', tag: 'proxy', server: '127.0.0.1', server_port: o.chainSocksPort, version: '5' });
  } else if (profile.protocol === 'custom') {
    const obs = JSON.parse(JSON.stringify(profile.custom.outbounds)).filter((x) => !['dns', 'block'].includes(x.type));
    const orig = obs[0].tag; obs[0].tag = 'proxy';
    for (const x of obs.slice(1)) { if (x.detour === orig) x.detour = 'proxy'; if (Array.isArray(x.outbounds)) x.outbounds = x.outbounds.map((y) => (y === orig ? 'proxy' : y)); }
    cfg.outbounds.push(...obs.filter((x) => x.tag !== 'direct'));
    if (profile.custom.endpoints) cfg.endpoints = profile.custom.endpoints;
  } else addServer(cfg, profile, s, 'proxy', o.front, 'front');
  cfg.outbounds.push({ type: 'direct', tag: 'direct' });

  // ---- dns
  const remote = parseDns(s.remoteDns || 'https://1.1.1.1/dns-query');
  const remoteSrv = dnsServer('dns-remote', s.remoteDns || 'https://1.1.1.1/dns-query', { detour: 'proxy' });
  if (remote.type === 'local') { delete remoteSrv.detour; }
  if (remote.host && !isIp(remote.host)) remoteSrv.domain_resolver = 'dns-direct';
  const directSrv = dnsServer('dns-direct', s.directDns || 'local');
  const dnsRules = [];
  const serverDomains = (o.serverDomains || []).filter((d) => d && !isIp(d));
  if (serverDomains.length) dnsRules.push({ domain: serverDomains, server: 'dns-direct' });
  const blockM = matchers(s.blockDomains); const proxyM = matchers(s.proxyDomains); const directM = matchers(s.directDomains);
  if (domainOnly(blockM)) dnsRules.push(Object.assign({}, domainOnly(blockM), { action: 'reject' }));
  if (s.blockAds && useSet('geosite-category-ads-all')) dnsRules.push({ rule_set: ['geosite-category-ads-all'], action: 'reject' });
  if (domainOnly(proxyM)) dnsRules.push(Object.assign({}, domainOnly(proxyM), { server: 'dns-remote' }));
  if (domainOnly(directM)) dnsRules.push(Object.assign({}, domainOnly(directM), { server: 'dns-direct' }));
  if (s.bypassIran) {
    dnsRules.push({ domain_suffix: ['.ir'], server: 'dns-direct' });
    if (useSet('geosite-category-ir')) dnsRules.push({ rule_set: ['geosite-category-ir'], server: 'dns-direct' });
  }
  cfg.dns = { servers: [remoteSrv, directSrv], rules: dnsRules, final: 'dns-remote', strategy: s.ipv6 ? 'prefer_ipv4' : 'ipv4_only' };

  // ---- route
  const rules = [];
  // a local door straight to the "direct" outbound: lets the app tell "my internet is down" from "the server is down"
  if (o.directPort && !chain) { cfg.inbounds.push({ type: 'mixed', tag: 'direct-in', listen: '127.0.0.1', listen_port: o.directPort }); rules.push({ inbound: ['direct-in'], outbound: 'direct' }); }
  // the cores' own traffic (including their DNS) must leave directly and never be re-captured
  if (o.tun && o.directProcesses && o.directProcesses.length) rules.push(Object.assign(procMatch(o.directProcesses), { outbound: 'direct' }));
  if (s.sniffing !== false || o.tun) rules.push({ action: 'sniff' });
  rules.push({ protocol: 'dns', action: 'hijack-dns' });
  if (o.tun) {
    const apps = (s.splitApps || []).map((a) => (typeof a === 'string' ? a : a.name)).filter(Boolean);
    if (apps.length && s.splitMode === 'exclude') rules.push(Object.assign(procMatch(apps), { outbound: 'direct' }));
    if (apps.length && s.splitMode === 'include') rules.push(Object.assign(procMatch(apps), { invert: true, outbound: 'direct' }));
  }
  if (!chain) {
    if (blockM) rules.push(Object.assign({}, blockM, { action: 'reject' }));
    if (s.blockAds && useSet('geosite-category-ads-all')) rules.push({ rule_set: ['geosite-category-ads-all'], action: 'reject' });
    if (s.blockQuic) rules.push({ network: 'udp', port: 443, action: 'reject' });
    if (proxyM) rules.push(Object.assign({}, proxyM, { outbound: 'proxy' }));
    if (directM) rules.push(Object.assign({}, directM, { outbound: 'direct' }));
  }
  // name rules first
  if (!chain && s.bypassIran) {
    rules.push({ domain_suffix: ['.ir'], outbound: 'direct' });
    if (useSet('geosite-category-ir')) rules.push({ rule_set: ['geosite-category-ir'], outbound: 'direct' });
  }
  // Programs hand the proxy names, not addresses: look the name up (through the tunnel, by the DNS rules above)
  // so the address rules below apply to it as well. Connections that already carry an address are untouched.
  const ipRules = s.bypassLan || (s.bypassIran && useSet('geoip-ir'));
  if (!chain && ipRules && remote.type !== 'local') rules.push({ action: 'resolve' });
  if (s.bypassLan || chain) rules.push({ ip_is_private: true, outbound: 'direct' });
  if (!chain && s.bypassIran && useSet('geoip-ir')) rules.push({ rule_set: ['geoip-ir'], outbound: 'direct' });
  cfg.route = {
    rules,
    rule_set: [...used].map((n) => ({ type: 'local', tag: n, format: 'binary', path: path.join(o.ruleSetDir, n + '.srs') })),
    final: 'proxy', auto_detect_interface: !o.noAutoDetect, default_domain_resolver: 'dns-direct',
  };
  if (!cfg.route.rule_set.length) delete cfg.route.rule_set;
  if (o.tun) cfg.route.find_process = true;
  if (o.clashPort) cfg.experimental = { clash_api: { external_controller: '127.0.0.1:' + o.clashPort } };
  return cfg;
}

// One process, many profiles: inbound i -> outbound i. Used for latency tests.
function buildSingboxBatch(items, s) {
  const cfg = { log: { disabled: true }, dns: { servers: [{ tag: 'dns-direct', type: 'local' }] }, inbounds: [], outbounds: [], endpoints: [], route: { rules: [], auto_detect_interface: true, default_domain_resolver: 'dns-direct' } };
  for (const it of items) {
    const tag = 'o' + it.port;
    const p = it.profile;
    if (p.protocol === 'custom') { const ob = JSON.parse(JSON.stringify(p.custom.outbounds[0])); ob.tag = tag; cfg.outbounds.push(ob); } else addServer(cfg, p, s, tag, it.front, 'f' + it.port);
    cfg.inbounds.push({ type: 'mixed', tag: 'i' + it.port, listen: '127.0.0.1', listen_port: it.port });
    cfg.route.rules.push({ inbound: ['i' + it.port], outbound: tag });
  }
  if (!cfg.endpoints.length) delete cfg.endpoints;
  cfg.outbounds.push({ type: 'direct', tag: 'direct' });
  cfg.route.final = 'direct';
  return cfg;
}

module.exports = { buildSingbox, buildSingboxBatch, buildOutbound, supports };
