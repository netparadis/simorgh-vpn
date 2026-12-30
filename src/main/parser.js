'use strict';
// Share-link parser: converts vless/vmess/trojan/ss/hysteria2/tuic/socks/wireguard
// links (and raw Xray / sing-box JSON) into one normalized profile shape.
const crypto = require('crypto');

function newId() { return crypto.randomBytes(8).toString('hex'); }

function b64decode(str) {
  let s = String(str || '').trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64').toString('utf8');
}
function looksBase64(s) { return /^[A-Za-z0-9+/_=\s-]+$/.test(s) && s.replace(/\s+/g, '').length >= 8; }
function dec(s) { if (s == null) return ''; try { return decodeURIComponent(s); } catch { return String(s); } }

function parseQuery(q) {
  const out = {};
  if (!q) return out;
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = dec(i < 0 ? part : part.slice(0, i)).trim();
    const v = i < 0 ? '' : dec(part.slice(i + 1));
    if (k) out[k] = v;
  }
  return out;
}

// Splits scheme://userinfo@host:port/path?query#fragment without relying on URL()
function splitUri(link) {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(.*)$/s.exec(link.trim());
  if (!m) throw new Error('not a link');
  let rest = m[2];
  let fragment = '';
  const hi = rest.indexOf('#');
  if (hi >= 0) { fragment = dec(rest.slice(hi + 1)); rest = rest.slice(0, hi); }
  let query = '';
  const qi = rest.indexOf('?');
  if (qi >= 0) { query = rest.slice(qi + 1); rest = rest.slice(0, qi); }
  let path = '';
  const at = rest.lastIndexOf('@');
  const si = rest.indexOf('/', at < 0 ? 0 : at);
  if (si >= 0) { path = rest.slice(si); rest = rest.slice(0, si); }
  let userinfo = '';
  let hostport = rest;
  if (at >= 0) { userinfo = rest.slice(0, at); hostport = rest.slice(at + 1); }
  let host = hostport; let port = '';
  if (hostport.startsWith('[')) {
    const e = hostport.indexOf(']');
    host = hostport.slice(1, e);
    port = hostport.slice(e + 1).replace(/^:/, '');
  } else {
    const ci = hostport.lastIndexOf(':');
    if (ci >= 0) { host = hostport.slice(0, ci); port = hostport.slice(ci + 1); }
  }
  return { scheme: m[1].toLowerCase(), userinfo, host: dec(host), port, path, query: parseQuery(query), fragment: fragment.trim() };
}

function toPort(p, def) {
  const n = parseInt(String(p).split(',')[0].split('-')[0], 10);
  if (Number.isInteger(n) && n > 0 && n < 65536) return n;
  if (def) return def;
  throw new Error('invalid port');
}
function truthy(v) { return v === '1' || v === 'true' || v === true || v === 1; }
function list(v) { return String(v || '').split(',').map((x) => x.trim()).filter(Boolean); }

function normNet(t) {
  t = String(t || 'tcp').toLowerCase();
  if (t === 'raw' || t === 'tcp' || t === '') return 'tcp';
  if (t === 'http' || t === 'h2') return 'h2';
  if (t === 'splithttp' || t === 'xhttp') return 'xhttp';
  if (t === 'mkcp' || t === 'kcp') return 'kcp';
  if (t === 'gun') return 'grpc';
  if (['ws', 'grpc', 'httpupgrade', 'quic'].includes(t)) return t;
  return t;
}

function streamFromQuery(q, defSecurity) {
  const net = normNet(q.type || q.net);
  const transport = { type: net };
  const host = q.host || '';
  const path = q.path || '';
  if (net === 'ws' || net === 'httpupgrade' || net === 'h2' || net === 'xhttp') {
    transport.host = host; transport.path = path || '/';
  }
  if (net === 'xhttp') {
    transport.mode = q.mode || 'auto';
    if (q.extra) { try { transport.extra = JSON.parse(q.extra); } catch { /* ignore bad extra */ } }
  }
  if (net === 'grpc') {
    transport.serviceName = q.serviceName || q.servicename || path || '';
    transport.multiMode = q.mode === 'multi';
    transport.authority = q.authority || '';
  }
  if (net === 'tcp') {
    transport.headerType = q.headerType || 'none';
    if (transport.headerType === 'http') { transport.host = host; transport.path = path || '/'; }
  }
  if (net === 'kcp') { transport.headerType = q.headerType || 'none'; transport.seed = q.seed || ''; }
  if (net === 'quic') { transport.headerType = q.headerType || 'none'; }

  let sec = String(q.security || defSecurity || 'none').toLowerCase();
  if (sec === 'xtls') sec = 'tls';
  if (!['none', 'tls', 'reality'].includes(sec)) sec = 'none';
  const tls = { type: sec };
  if (sec !== 'none') {
    tls.sni = q.sni || q.peer || '';
    tls.alpn = list(q.alpn);
    tls.fingerprint = q.fp || '';
    tls.allowInsecure = truthy(q.allowInsecure) || truthy(q.insecure) || truthy(q.allow_insecure);
    if (q.ech) tls.ech = q.ech;
  }
  if (sec === 'reality') {
    tls.publicKey = q.pbk || '';
    tls.shortId = q.sid || '';
    tls.spiderX = q.spx || '';
    if (q.pqv) tls.pqv = q.pqv;
    if (!tls.fingerprint) tls.fingerprint = 'chrome';
  }
  return { transport, tls };
}

function base(protocol, u, name) {
  return {
    id: newId(), protocol,
    name: name || u.fragment || `${u.host}:${u.port}`,
    address: u.host, port: toPort(u.port),
  };
}

function parseVless(link) {
  const u = splitUri(link);
  if (!u.host) throw new Error('missing host');
  const p = base('vless', u);
  p.uuid = dec(u.userinfo);
  if (!p.uuid) throw new Error('missing uuid');
  p.encryption = u.query.encryption || 'none';
  p.flow = u.query.flow || '';
  Object.assign(p, streamFromQuery(u.query, 'none'));
  return p;
}

function parseTrojan(link) {
  const u = splitUri(link);
  if (!u.host) throw new Error('missing host');
  const p = base('trojan', u);
  p.password = dec(u.userinfo);
  if (!p.password) throw new Error('missing password');
  p.flow = u.query.flow || '';
  Object.assign(p, streamFromQuery(u.query, 'tls'));
  return p;
}

function parseVmess(link) {
  const body = link.trim().slice('vmess://'.length);
  let j = null;
  const head = body.split(/[?#]/)[0];
  if (looksBase64(head)) {
    try { const t = b64decode(head); if (t.trim().startsWith('{')) j = JSON.parse(t); } catch { /* fallthrough */ }
  }
  if (j) {
    if (!j.add || !j.id) throw new Error('invalid vmess json');
    const q = {
      type: j.net, host: j.host, path: j.path, headerType: j.type, security: (j.tls && j.tls !== 'none') ? j.tls : 'none',
      sni: j.sni, alpn: j.alpn, fp: j.fp, allowInsecure: j.allowInsecure || j.skipCertVerify || j['skip-cert-verify'],
      serviceName: j.net === 'grpc' ? j.path : undefined, mode: j.net === 'grpc' ? j.type : j.mode, seed: j.net === 'kcp' ? j.path : undefined,
      authority: j.net === 'grpc' ? j.host : undefined,
    };
    if (q.allowInsecure === true) q.allowInsecure = '1';
    const p = {
      id: newId(), protocol: 'vmess', name: String(j.ps || '').trim() || `${j.add}:${j.port}`,
      address: String(j.add).trim(), port: toPort(j.port),
      uuid: String(j.id).trim(), alterId: parseInt(j.aid, 10) || 0, security: j.scy || j.security || 'auto',
    };
    Object.assign(p, streamFromQuery(q, 'none'));
    if (p.tls.type !== 'none' && !p.tls.sni && j.host && !/^\d+\.\d+\.\d+\.\d+$/.test(j.host)) p.tls.sni = String(j.host).split(',')[0];
    return p;
  }
  // URI style vmess://uuid@host:port?...
  const u = splitUri(link);
  if (!u.host || !u.userinfo) throw new Error('invalid vmess link');
  const p = base('vmess', u);
  p.uuid = dec(u.userinfo); p.alterId = parseInt(u.query.aid || u.query.alterId, 10) || 0; p.security = u.query.encryption || u.query.scy || 'auto';
  Object.assign(p, streamFromQuery(u.query, 'none'));
  return p;
}

function parseSs(link) {
  let s = link.trim();
  let fragment = '';
  const hi = s.indexOf('#');
  if (hi >= 0) { fragment = dec(s.slice(hi + 1)).trim(); s = s.slice(0, hi); }
  let body = s.slice('ss://'.length);
  let queryStr = '';
  const qi = body.indexOf('?');
  if (qi >= 0) { queryStr = body.slice(qi + 1); body = body.slice(0, qi); }
  body = body.replace(/\/+$/, '');
  let method; let password; let host; let port;
  const at = body.lastIndexOf('@');
  if (at < 0) {
    // legacy: base64(method:password@host:port)
    const d = b64decode(body);
    const a2 = d.lastIndexOf('@');
    if (a2 < 0) throw new Error('invalid ss link');
    const cred = d.slice(0, a2); const hp = d.slice(a2 + 1);
    const ci = cred.indexOf(':');
    method = cred.slice(0, ci); password = cred.slice(ci + 1);
    const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(hp);
    if (!m) throw new Error('invalid ss host');
    host = m[1]; port = m[2];
  } else {
    let cred = body.slice(0, at);
    const hp = body.slice(at + 1);
    if (cred.includes(':') || cred.includes('%3A') || cred.includes('%3a')) cred = dec(cred);
    else cred = b64decode(cred);
    const ci = cred.indexOf(':');
    if (ci < 0) throw new Error('invalid ss credentials');
    method = cred.slice(0, ci); password = cred.slice(ci + 1);
    const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(hp);
    if (!m) throw new Error('invalid ss host');
    host = m[1]; port = m[2];
  }
  const q = parseQuery(queryStr);
  const p = {
    id: newId(), protocol: 'shadowsocks', name: fragment || `${host}:${port}`,
    address: host, port: toPort(port), method: method.toLowerCase(), password,
    transport: { type: 'tcp', headerType: 'none' }, tls: { type: 'none' },
  };
  if (q.plugin) {
    // only the v2ray-plugin / obfs-local websocket form can be mapped
    const parts = q.plugin.split(';');
    const name = parts[0];
    const opts = {};
    for (const x of parts.slice(1)) { const i = x.indexOf('='); if (i < 0) opts[x] = true; else opts[x.slice(0, i)] = x.slice(i + 1); }
    if (/v2ray-plugin|xray-plugin/.test(name)) {
      p.transport = { type: 'ws', host: opts.host || '', path: opts.path || '/' };
      if (opts.tls) p.tls = { type: 'tls', sni: opts.host || '', alpn: [], fingerprint: '', allowInsecure: false };
    } else {
      p.plugin = name; p.pluginOpts = parts.slice(1).join(';');
    }
  }
  if (q.type && q.type !== 'tcp') Object.assign(p, streamFromQuery(q, 'none'));
  return p;
}

function parseHysteria2(link) {
  // allow port lists (443,5000-6000) which break strict parsers
  const u = splitUri(link);
  if (!u.host) throw new Error('missing host');
  const q = u.query;
  const p = {
    id: newId(), protocol: 'hysteria2', name: u.fragment || `${u.host}:${u.port}`,
    address: u.host, port: toPort(u.port, 443), password: dec(u.userinfo),
    hy2: {
      obfs: q.obfs && q.obfs !== 'none' ? q.obfs : '', obfsPassword: q['obfs-password'] || q.obfsParam || '',
      ports: q.mport || (/[,-]/.test(u.port) ? u.port : ''),
      upMbps: parseInt(q.upmbps || q.up, 10) || 0, downMbps: parseInt(q.downmbps || q.down, 10) || 0,
    },
    transport: { type: 'udp' },
    tls: { type: 'tls', sni: q.sni || q.peer || '', alpn: list(q.alpn), allowInsecure: truthy(q.insecure) || truthy(q.allowInsecure), fingerprint: '', pinSHA256: q.pinSHA256 || '' },
  };
  return p;
}

function parseTuic(link) {
  const u = splitUri(link);
  if (!u.host) throw new Error('missing host');
  const q = u.query;
  const ui = dec(u.userinfo);
  const ci = ui.indexOf(':');
  return {
    id: newId(), protocol: 'tuic', name: u.fragment || `${u.host}:${u.port}`,
    address: u.host, port: toPort(u.port), uuid: ci < 0 ? ui : ui.slice(0, ci), password: ci < 0 ? '' : ui.slice(ci + 1),
    tuic: { congestion: q.congestion_control || q.congestion || 'bbr', udpRelayMode: q.udp_relay_mode || 'native' },
    transport: { type: 'udp' },
    tls: { type: 'tls', sni: q.sni || '', alpn: list(q.alpn), allowInsecure: truthy(q.allow_insecure) || truthy(q.insecure) || truthy(q.allowInsecure), fingerprint: '', disableSni: truthy(q.disable_sni) },
  };
}

function parseSocks(link) {
  const u = splitUri(link);
  if (!u.host) throw new Error('missing host');
  let user = ''; let pass = '';
  if (u.userinfo) {
    let ui = dec(u.userinfo);
    if (!ui.includes(':') && looksBase64(ui)) { try { ui = b64decode(ui); } catch { /* keep */ } }
    const ci = ui.indexOf(':');
    user = ci < 0 ? ui : ui.slice(0, ci); pass = ci < 0 ? '' : ui.slice(ci + 1);
  }
  return {
    id: newId(), protocol: 'socks', name: u.fragment || `${u.host}:${u.port}`,
    address: u.host, port: toPort(u.port), username: user, password: pass,
    transport: { type: 'tcp', headerType: 'none' }, tls: { type: 'none' },
  };
}

function parseWireguard(link) {
  const u = splitUri(link);
  if (!u.host) throw new Error('missing host');
  const q = u.query;
  const reserved = list(q.reserved).map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x));
  const p = {
    id: newId(), protocol: 'wireguard', name: u.fragment || `${u.host}:${u.port}`,
    address: u.host, port: toPort(u.port, 51820),
    wg: {
      privateKey: dec(u.userinfo), publicKey: q.publickey || q.publicKey || '', presharedKey: q.presharedkey || q.psk || '',
      addresses: list(q.address || q.ip || '10.0.0.2/32').map((a) => (a.includes('/') ? a : a + (a.includes(':') ? '/128' : '/32'))),
      mtu: parseInt(q.mtu, 10) || 1420, reserved: reserved.length === 3 ? reserved : [],
    },
    transport: { type: 'udp' }, tls: { type: 'none' },
  };
  // random packets before the handshake, so it is not recognised as WireGuard (used for WARP)
  if (truthy(q.noise)) p.wg.noise = true;
  return p;
}

function parseCustomJson(text, name) {
  const j = JSON.parse(text);
  if (!j || typeof j !== 'object') throw new Error('invalid json');
  const outbounds = Array.isArray(j.outbounds) ? j.outbounds : (j.protocol || j.type ? [j] : null);
  if (!outbounds || !outbounds.length) throw new Error('json has no outbounds');
  const first = outbounds[0];
  const isXray = 'protocol' in first;
  const core = isXray ? 'xray' : 'singbox';
  let address = ''; let port = 0;
  try {
    if (isXray) {
      const s = first.settings || {};
      const srv = (s.vnext && s.vnext[0]) || (s.servers && s.servers[0]) || s;
      address = srv.address || ''; port = srv.port || 0;
    } else { address = first.server || ''; port = first.server_port || 0; }
  } catch { /* ignore */ }
  return {
    id: newId(), protocol: 'custom', name: name || j.remarks || j.tag || first.tag || 'Custom config',
    address: String(address || ''), port: Number(port) || 0, customCore: core,
    custom: { outbounds, endpoints: Array.isArray(j.endpoints) ? j.endpoints : undefined },
    proto2: isXray ? first.protocol : first.type,
    transport: { type: 'tcp' }, tls: { type: 'none' },
  };
}

// Xray configs are often shared as JSON with // and /* */ comments or trailing commas.
function stripJsonComments(src) {
  let out = ''; let inStr = false; let i = 0;
  while (i < src.length) {
    const c = src[i]; const n = src[i + 1];
    if (inStr) { out += c; if (c === '\\') { out += n || ''; i += 2; continue; } if (c === '"') inStr = false; i++; continue; }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

const HANDLERS = {
  vless: parseVless, vmess: parseVmess, trojan: parseTrojan, ss: parseSs,
  hysteria2: parseHysteria2, hy2: parseHysteria2, tuic: parseTuic,
  socks: parseSocks, socks5: parseSocks, wireguard: parseWireguard, wg: parseWireguard,
};
const LINK_RE = /^(vless|vmess|trojan|ss|hysteria2|hy2|tuic|socks5?|wireguard|wg):\/\//i;

function parseLink(link) {
  link = String(link || '').replace(/[\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
  const m = LINK_RE.exec(link);
  if (!m) throw new Error('unsupported link');
  const p = HANDLERS[m[1].toLowerCase()](link);
  p.name = String(p.name || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 120) || `${p.address}:${p.port}`;
  if (!p.address) throw new Error('missing host');
  p.raw = link;
  return p;
}

function isSubscriptionUrl(s) { return /^https?:\/\/\S+$/i.test(String(s || '').trim()); }

// Accepts: many links (newline separated), base64 of the same, a JSON config or JSON array of configs.
function parseMany(text) {
  const profiles = []; const errors = [];
  let t = String(text || '').replace(/[\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
  if (!t) return { profiles, errors };
  if (!LINK_RE.test(t) && !t.startsWith('{') && !t.startsWith('[') && looksBase64(t)) {
    try { const d = b64decode(t); if (/:\/\//.test(d) || d.trim().startsWith('{')) t = d.trim(); } catch { /* keep */ }
  }
  if (/^\/[/*]/.test(t)) { const c = stripJsonComments(t).trim(); if (c.startsWith('{') || c.startsWith('[')) t = c; }
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      let j;
      try { j = JSON.parse(t); } catch { j = JSON.parse(stripJsonComments(t)); }
      if (j && Array.isArray(j.proxies)) return require('./clash').toProfiles(j.proxies);
      const arr = Array.isArray(j) ? j : [j];
      for (const item of arr) {
        try { const p = parseCustomJson(JSON.stringify(item)); p.raw = JSON.stringify(item); profiles.push(p); } catch (e) { errors.push({ line: '(json)', error: e.message }); }
      }
      return { profiles, errors };
    } catch (e) {
      errors.push({ line: '(json)', error: 'invalid JSON: ' + e.message });
      return { profiles, errors };
    }
  }
  // a Clash / mihomo YAML config: take the servers from its "proxies" list
  if (/^proxies[ \t]*:/m.test(t)) {
    try { return require('./clash').parseClash(t); } catch (e) { errors.push({ line: '(clash)', error: e.message }); return { profiles, errors }; }
  }
  // links may be embedded in other text; each one runs up to the next link or the end of its line
  const START = /(?:^|[\s"'<>(\[,;])((?:vless|vmess|trojan|ss|hysteria2|hy2|tuic|socks5?|wireguard|wg):\/\/)/gi;
  for (const rawLine of t.split(/[\r\n]+/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const starts = []; let m;
    START.lastIndex = 0;
    while ((m = START.exec(line)) !== null) { starts.push(m.index + m[0].length - m[1].length); START.lastIndex = m.index + m[0].length; }
    if (!starts.length) {
      const other = /^([a-z][a-z0-9+.-]*):\/\//i.exec(line);
      if (other && !/^https?$/i.test(other[1])) errors.push({ line: line.slice(0, 60), error: 'unsupported protocol: ' + other[1] });
      continue;
    }
    for (let i = 0; i < starts.length; i++) {
      let tok = line.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : line.length).trim().replace(/["'<>)\],;]+$/, '');
      // a name after "#" may contain spaces; anything before it may not
      const hash = tok.indexOf('#'); const sp = tok.search(/\s/);
      if (sp >= 0 && (hash < 0 || sp < hash)) tok = tok.slice(0, sp);
      try { profiles.push(parseLink(tok)); } catch (e) { errors.push({ line: tok.slice(0, 60), error: e.message }); }
    }
  }
  return { profiles, errors };
}

// Replace the display name inside a share link.
function renameRaw(profile, name) {
  const raw = profile.raw || '';
  if (!raw || profile.protocol === 'custom') return raw;
  if (/^vmess:\/\//i.test(raw)) {
    const body = raw.slice(8).split(/[?#]/)[0];
    try { const t = b64decode(body); if (t.trim().startsWith('{')) { const j = JSON.parse(t); j.ps = name; return 'vmess://' + Buffer.from(JSON.stringify(j)).toString('base64'); } } catch { /* fallthrough */ }
  }
  const hi = raw.indexOf('#');
  return (hi >= 0 ? raw.slice(0, hi) : raw) + '#' + encodeURIComponent(name);
}

function describe(p) {
  const P = { vless: 'VLESS', vmess: 'VMess', trojan: 'Trojan', shadowsocks: 'Shadowsocks', hysteria2: 'Hysteria2', tuic: 'TUIC', socks: 'SOCKS', wireguard: 'WireGuard', custom: 'Custom' }[p.protocol] || p.protocol;
  const parts = [P];
  if (p.protocol === 'custom') { if (p.proto2) parts.push(String(p.proto2)); parts.push(p.customCore === 'xray' ? 'Xray JSON' : 'sing-box JSON'); return parts.join(' · '); }
  const t = p.transport && p.transport.type;
  const T = { ws: 'WS', grpc: 'gRPC', h2: 'H2', httpupgrade: 'HTTPUpgrade', xhttp: 'XHTTP', kcp: 'mKCP', quic: 'QUIC' }[t];
  if (T) parts.push(T);
  const s = p.tls && p.tls.type;
  if (s === 'reality') parts.push('Reality');
  else if (s === 'tls' && !['hysteria2', 'tuic'].includes(p.protocol)) parts.push('TLS');
  return parts.join(' · ');
}

module.exports = { parseLink, parseMany, parseCustomJson, isSubscriptionUrl, b64decode, renameRaw, describe, newId, LINK_RE };
