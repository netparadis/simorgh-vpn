'use strict';
// The reverse of parser.js: turns a normalized profile back into a share link, and maps a
// profile to/from the flat "field -> text" form the config editor shows. A profile edited
// through its fields is rebuilt as a link and parsed again, so what is stored is always
// exactly what the parser would produce from that link.
const parser = require('./parser');

const enc = encodeURIComponent;
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const hostPort = (p) => (String(p.address).includes(':') ? `[${p.address}]` : p.address) + ':' + p.port;
const frag = (p) => (p.name ? '#' + enc(p.name) : '');
function query(pairs) {
  const out = [];
  for (const [k, v] of pairs) if (v !== undefined && v !== null && v !== '' && v !== false) out.push(k + '=' + enc(v === true ? '1' : String(v)));
  return out.length ? '?' + out.join('&') : '';
}

/** Query parameters describing transport and TLS (the inverse of parser's stream()). */
function streamPairs(p) {
  const t = p.transport || { type: 'tcp' }; const tls = p.tls || { type: 'none' };
  const type = t.type || 'tcp';
  const q = [['type', type === 'h2' ? 'http' : type]];
  if (type === 'ws' || type === 'httpupgrade' || type === 'h2' || type === 'xhttp' || (type === 'tcp' && t.headerType === 'http')) q.push(['host', t.host], ['path', t.path || '/']);
  if (type === 'xhttp') { q.push(['mode', t.mode || 'auto']); if (t.extra && typeof t.extra === 'object') q.push(['extra', JSON.stringify(t.extra)]); }
  if (type === 'grpc') q.push(['serviceName', t.serviceName], ['mode', t.multiMode ? 'multi' : ''], ['authority', t.authority]);
  if ((type === 'tcp' || type === 'kcp' || type === 'quic') && t.headerType && t.headerType !== 'none') q.push(['headerType', t.headerType]);
  if (type === 'kcp') q.push(['seed', t.seed]);
  const sec = tls.type || 'none';
  q.push(['security', sec]);
  if (sec !== 'none') q.push(['sni', tls.sni], ['alpn', (tls.alpn || []).join(',')], ['fp', tls.fingerprint], ['allowInsecure', tls.allowInsecure ? '1' : ''], ['ech', tls.ech]);
  if (sec === 'reality') q.push(['pbk', tls.publicKey], ['sid', tls.shortId], ['spx', tls.spiderX], ['pqv', tls.pqv]);
  return q;
}

function vmessLink(p) {
  const t = p.transport || { type: 'tcp' }; const tls = p.tls || { type: 'none' };
  // the classic base64-JSON form cannot carry Reality keys or XHTTP "extra"; use the URI form for those
  if (tls.type === 'reality' || (t.type === 'xhttp' && t.extra)) {
    return `vmess://${enc(p.uuid)}@${hostPort(p)}` + query([['encryption', p.security || 'auto'], ['aid', p.alterId || ''], ...streamPairs(p)]) + frag(p);
  }
  const j = { v: '2', ps: p.name || '', add: p.address, port: String(p.port), id: p.uuid, aid: String(p.alterId || 0), scy: p.security || 'auto', net: t.type || 'tcp', type: 'none', host: '', path: '', tls: tls.type === 'tls' ? 'tls' : '' };
  if (t.type === 'grpc') { j.path = t.serviceName || ''; j.host = t.authority || ''; j.type = t.multiMode ? 'multi' : 'gun'; } else if (t.type === 'kcp') { j.path = t.seed || ''; j.type = t.headerType || 'none'; } else {
    j.host = t.host || ''; j.path = t.path || '';
    if (t.type === 'tcp' || t.type === 'quic' || !t.type) j.type = t.headerType || 'none';
    if (t.type === 'xhttp') j.mode = t.mode || 'auto';
  }
  if (tls.type === 'tls') { j.sni = tls.sni || ''; j.alpn = (tls.alpn || []).join(','); j.fp = tls.fingerprint || ''; if (tls.allowInsecure) j.allowInsecure = '1'; }
  return 'vmess://' + b64(JSON.stringify(j));
}

function ssLink(p) {
  const t = p.transport || { type: 'tcp' }; const tls = p.tls || { type: 'none' };
  const base = `ss://${b64(p.method + ':' + p.password).replace(/=+$/, '')}@${hostPort(p)}`;
  if (p.plugin) return base + query([['plugin', p.plugin + (p.pluginOpts ? ';' + p.pluginOpts : '')]]) + frag(p);
  if (!t.type || t.type === 'tcp') return base + frag(p);
  // websocket: the widely understood v2ray-plugin form, when it can express this config
  const simpleTls = tls.type === 'none' || !tls.type || (tls.type === 'tls' && (tls.sni || '') === (t.host || '') && !(tls.alpn || []).length && !tls.fingerprint && !tls.allowInsecure);
  if (t.type === 'ws' && simpleTls && !/[;=]/.test((t.host || '') + (t.path || ''))) {
    return base + query([['plugin', 'v2ray-plugin' + (tls.type === 'tls' ? ';tls' : '') + ';host=' + (t.host || '') + ';path=' + (t.path || '/')]]) + frag(p);
  }
  return base + query(streamPairs(p)) + frag(p);
}

function buildLink(p) {
  switch (p.protocol) {
    case 'vless': return `vless://${enc(p.uuid)}@${hostPort(p)}` + query([['encryption', p.encryption || 'none'], ['flow', p.flow], ...streamPairs(p)]) + frag(p);
    case 'trojan': return `trojan://${enc(p.password)}@${hostPort(p)}` + query([['flow', p.flow], ...streamPairs(p)]) + frag(p);
    case 'vmess': return vmessLink(p);
    case 'shadowsocks': return ssLink(p);
    case 'hysteria2': {
      const h = p.hy2 || {}; const tls = p.tls || {};
      return `hysteria2://${enc(p.password || '')}@${hostPort(p)}` + query([['sni', tls.sni], ['alpn', (tls.alpn || []).join(',')], ['insecure', tls.allowInsecure ? '1' : ''], ['pinSHA256', tls.pinSHA256], ['obfs', h.obfs], ['obfs-password', h.obfs ? h.obfsPassword : ''], ['mport', h.ports], ['upmbps', h.upMbps || ''], ['downmbps', h.downMbps || '']]) + frag(p);
    }
    case 'tuic': {
      const u = p.tuic || {}; const tls = p.tls || {};
      return `tuic://${enc(p.uuid)}:${enc(p.password || '')}@${hostPort(p)}` + query([['congestion_control', u.congestion || 'bbr'], ['udp_relay_mode', u.udpRelayMode || 'native'], ['sni', tls.sni], ['alpn', (tls.alpn || []).join(',')], ['allow_insecure', tls.allowInsecure ? '1' : ''], ['disable_sni', tls.disableSni ? '1' : '']]) + frag(p);
    }
    case 'socks': return `socks://${p.username ? enc(p.username) + ':' + enc(p.password || '') + '@' : ''}${hostPort(p)}` + frag(p);
    case 'wireguard': {
      const w = p.wg || {};
      return `wireguard://${enc(w.privateKey || '')}@${hostPort(p)}` + query([['publickey', w.publicKey], ['presharedkey', w.presharedKey], ['address', (w.addresses || []).join(',')], ['mtu', w.mtu || ''], ['noise', w.noise ? '1' : ''], ['reserved', (w.reserved || []).length === 3 ? w.reserved.join(',') : '']]) + frag(p);
    }
    default: throw new Error('this kind of config cannot be edited field by field');
  }
}

// ---- the editor's flat form: "tls.sni" -> text
const INT = ['port', 'alterId', 'hy2.upMbps', 'hy2.downMbps', 'wg.mtu'];
const BOOL = ['wg.noise', 'transport.multiMode', 'tls.allowInsecure', 'tls.disableSni'];
const LIST = ['tls.alpn', 'wg.addresses', 'wg.reserved'];
const KEYS = ['name', 'address', 'port', 'uuid', 'encryption', 'flow', 'password', 'alterId', 'security', 'method', 'username',
  'hy2.obfs', 'hy2.obfsPassword', 'hy2.ports', 'hy2.upMbps', 'hy2.downMbps', 'tuic.congestion', 'tuic.udpRelayMode',
  'wg.privateKey', 'wg.publicKey', 'wg.presharedKey', 'wg.addresses', 'wg.mtu', 'wg.reserved', 'wg.noise',
  'transport.type', 'transport.host', 'transport.path', 'transport.mode', 'transport.extra', 'transport.serviceName', 'transport.authority', 'transport.multiMode', 'transport.headerType', 'transport.seed',
  'tls.type', 'tls.sni', 'tls.alpn', 'tls.fingerprint', 'tls.allowInsecure', 'tls.publicKey', 'tls.shortId', 'tls.spiderX', 'tls.disableSni', 'tls.pinSHA256'];

function toFlat(p) {
  const out = { protocol: p.protocol };
  for (const key of KEYS) {
    const [a, b] = key.split('.');
    const v = b ? (p[a] || {})[b] : p[a];
    if (v === undefined || v === null || v === false) out[key] = '';
    else if (v === true) out[key] = '1';
    else if (Array.isArray(v)) out[key] = v.join(',');
    else if (typeof v === 'object') out[key] = JSON.stringify(v);
    else out[key] = String(v);
  }
  return out;
}

/** Applies edited fields to a profile and returns the freshly parsed result (throws on invalid input). */
function applyFlat(orig, flat) {
  const p = JSON.parse(JSON.stringify(orig));
  for (const key of KEYS) {
    if (!(key in flat)) continue;
    const text = String(flat[key] == null ? '' : flat[key]).trim();
    let v = text;
    if (INT.includes(key)) v = parseInt(text, 10) || 0;
    else if (BOOL.includes(key)) v = text === '1' || text === 'true';
    else if (LIST.includes(key)) { v = text.split(/[\s,]+/).filter(Boolean); if (key === 'wg.reserved') v = v.map((x) => parseInt(x, 10)).filter((x) => Number.isFinite(x)); }
    else if (key === 'transport.extra') { if (!text) v = undefined; else { try { v = JSON.parse(text); } catch { throw new Error('extra is not valid JSON'); } } }
    const [a, b] = key.split('.');
    if (b) { if (!p[a] || typeof p[a] !== 'object') p[a] = {}; if (v === undefined) delete p[a][b]; else p[a][b] = v; } else p[a] = v;
  }
  if (!(p.port > 0 && p.port < 65536)) throw new Error('invalid port');
  const np = parser.parseLink(buildLink(p));
  np.id = orig.id;
  return np;
}

module.exports = { buildLink, toFlat, applyFlat, KEYS };
