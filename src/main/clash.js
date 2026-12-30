'use strict';
// Reads the servers out of a Clash / mihomo config. Only the "proxies" section is needed, so this is a
// small reader for the YAML such files really use (block and flow style, quotes, comments), not a full
// YAML implementation. Every scalar is returned as text. Mirrored in Kotlin (Clash.kt).
const linkbuild = require('./linkbuild');
const parser = require('./parser');

// ---- YAML subset
function stripComment(s) {
  let q = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = ''; } else if ((c === '"' || c === "'") && (i === 0 || ' \t,[{:-'.includes(s[i - 1]))) q = c;
    else if (c === '#' && (i === 0 || s[i - 1] === ' ' || s[i - 1] === '\t')) return s.slice(0, i);
  }
  return s;
}
/** How many brackets stay open at the end of a line (quotes respected). */
function openBrackets(s) {
  let q = ''; let d = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = ''; } else if ((c === '"' || c === "'") && (i === 0 || ' \t,[{:-'.includes(s[i - 1]))) q = c;
    else if (c === '{' || c === '[') d++; else if (c === '}' || c === ']') d--;
  }
  return d;
}
/** The lines of the proxies section as { ind, text }. */
function section(text) {
  const out = []; let inside = false; let open = 0;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = stripComment(raw.replace(/\t/g, '  ')).trimEnd();
    if (!line.trim()) continue;
    const ind = line.length - line.trimStart().length; const body = line.trim();
    if (open > 0) { const last = out[out.length - 1]; last.text += ' ' + body; open = openBrackets(last.text); continue; }
    if (ind === 0 && !body.startsWith('- ') && body !== '-') {
      if (inside) break;
      const m = /^proxies\s*:(.*)$/.exec(body); if (!m) continue;
      inside = true; if (!m[1].trim()) continue;
      out.push({ ind: 0, text: m[1].trim() });
    } else { if (!inside) continue; out.push({ ind, text: body }); }
    open = Math.max(0, bracketValue(out[out.length - 1].text));
  }
  return out;
}
/** Only values that really are flow collections may continue on the next line. */
function bracketValue(t) { return /(^|[:\-]\s+)[{[]/.test(t) ? openBrackets(t) : 0; }

const ESC = { n: '\n', t: '\t', r: '\r', 0: '\0', b: '\b', e: '\x1b' };
function quoted(s, i) {
  const q = s[i++]; let v = '';
  while (i < s.length) {
    const c = s[i];
    if (q === "'") { if (c === "'") { if (s[i + 1] === "'") { v += "'"; i += 2; continue; } return [v, i + 1]; } v += c; i++; continue; }
    if (c === '"') return [v, i + 1];
    if (c === '\\') {
      const n = s[i + 1]; const len = { x: 2, u: 4, U: 8 }[n];
      if (len) { const cp = parseInt(s.slice(i + 2, i + 2 + len), 16); v += cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; i += 2 + len; } else { v += n in ESC ? ESC[n] : (n || ''); i += 2; }
      continue;
    }
    v += c; i++;
  }
  throw new Error('unclosed quote');
}
function plain(s) { s = s.trim().replace(/^(?:&\S+|!!?\w+)\s+/, ''); return s === '~' || s === 'null' ? '' : s; }

function flow(s, i, depth = 0) {
  if (depth > 40) throw new Error('nested too deeply');
  const ws = () => { while (i < s.length && s[i] === ' ') i++; };
  const scalar = (stopColon) => {
    ws();
    if (s[i] === '"' || s[i] === "'") { const r = quoted(s, i); i = r[1]; ws(); return r[0]; }
    const st = i;
    while (i < s.length && !',[]{}'.includes(s[i])) { if (stopColon && s[i] === ':' && (i + 1 >= s.length || ' ,[]{}'.includes(s[i + 1]))) break; i++; }
    return plain(s.slice(st, i));
  };
  ws();
  if (s[i] === '[') {
    const arr = []; i++;
    for (;;) { ws(); if (i >= s.length) throw new Error('unclosed ['); if (s[i] === ']') return [arr, i + 1]; if (s[i] === ',') { i++; continue; } const r = flow(s, i, depth + 1); if (r[1] <= i) throw new Error('bad list'); arr.push(r[0]); i = r[1]; }
  }
  if (s[i] === '{') {
    const obj = {}; i++;
    for (;;) {
      ws(); if (i >= s.length) throw new Error('unclosed {'); if (s[i] === '}') return [obj, i + 1]; if (s[i] === ',') { i++; continue; }
      const st = i; const k = scalar(true); ws();
      if (s[i] === ':') { i++; ws(); if (i < s.length && ',}'.includes(s[i])) obj[k] = ''; else { const r = flow(s, i, depth + 1); obj[k] = r[0]; i = r[1]; } } else obj[k] = '';
      if (i <= st) throw new Error('bad mapping');
    }
  }
  const v = scalar(false); return [v, i];
}
function value(text) {
  const c = text[0];
  if (c === '{' || c === '[') return flow(text, 0)[0];
  if (c === '"' || c === "'") return quoted(text, 0)[0];
  return plain(text);
}
/** "key: value" -> [key, value text] or null when the text is not a mapping entry. */
function splitKey(text) {
  if (text[0] === '{' || text[0] === '[') return null;
  if (text[0] === '"' || text[0] === "'") {
    let r; try { r = quoted(text, 0); } catch { return null; }
    const rest = text.slice(r[1]).trimStart(); return rest[0] === ':' ? [r[0], rest.slice(1).trim()] : null;
  }
  for (let i = 0; i < text.length; i++) if (text[i] === ':' && (i + 1 === text.length || text[i + 1] === ' ')) return [text.slice(0, i).trim(), text.slice(i + 1).trim()];
  return null;
}
function block(lines, at, ind) {
  if (at >= lines.length) return ['', at];
  if (lines[at].text === '-' || lines[at].text.startsWith('- ')) {
    const arr = [];
    while (at < lines.length && lines[at].ind === ind && (lines[at].text === '-' || lines[at].text.startsWith('- '))) {
      const full = lines[at].text; const rest = full.slice(1).trimStart();
      if (!rest) { at++; if (at < lines.length && lines[at].ind > ind) { const r = block(lines, at, lines[at].ind); arr.push(r[0]); at = r[1]; } else arr.push(''); } else if (rest.startsWith('- ') || splitKey(rest)) {
        lines[at] = { ind: ind + full.length - rest.length, text: rest };
        const r = block(lines, at, lines[at].ind); arr.push(r[0]); at = r[1];
      } else { arr.push(value(rest)); at++; }
      while (at < lines.length && lines[at].ind > ind) at++; // leftovers of a shape this reader does not know
    }
    return [arr, at];
  }
  const obj = {};
  while (at < lines.length && lines[at].ind === ind) {
    if (lines[at].text.startsWith('- ')) break;
    const kv = splitKey(lines[at].text); at++;
    if (!kv) continue;
    const [k, v] = kv;
    if (v === '' || /^&\S+$/.test(v)) {
      if (at < lines.length && (lines[at].ind > ind || (lines[at].ind === ind && lines[at].text.startsWith('- ')))) { const r = block(lines, at, lines[at].ind); obj[k] = r[0]; at = r[1]; } else obj[k] = '';
    } else if (/^[|>][+-]?$/.test(v)) { const parts = []; while (at < lines.length && lines[at].ind > ind) parts.push(lines[at++].text); obj[k] = parts.join('\n'); } else obj[k] = value(v);
    while (at < lines.length && lines[at].ind > ind) at++;
  }
  return [obj, at];
}
function parseProxies(text) {
  const lines = section(text); if (!lines.length) return [];
  const r = lines.length === 1 && lines[0].text[0] === '[' ? flow(lines[0].text, 0)[0] : block(lines, 0, lines[0].ind)[0];
  return Array.isArray(r) ? r : [];
}

// ---- Clash proxy -> profile
const S = (o, k) => { const v = o && typeof o === 'object' && !Array.isArray(o) ? o[k] : undefined; if (v === undefined || v === null) return ''; if (Array.isArray(v)) return v.length && typeof v[0] !== 'object' ? String(v[0]) : ''; return typeof v === 'object' ? '' : String(v); };
const O = (o, k) => { const v = o && o[k]; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
const L = (o, k) => { const v = o && o[k]; if (Array.isArray(v)) return v.map(String).filter(Boolean); return v ? String(v).split(',').map((x) => x.trim()).filter(Boolean) : []; };
const T = (o, k) => /^(true|1|yes|on)$/i.test(S(o, k));
const N = (v) => parseInt(v, 10) || 0;
const hostOf = (h) => S(h, 'Host') || S(h, 'host') || S(h, 'HOST');

function streamOf(x, tlsDefault) {
  const net = (S(x, 'network') || 'tcp').toLowerCase(); let t;
  if (net === 'ws') {
    const w = O(x, 'ws-opts'); let path = S(w, 'path') || S(x, 'ws-path') || '/';
    const ed = N(S(w, 'max-early-data')); if (ed > 0 && !/[?&]ed=/.test(path)) path += (path.includes('?') ? '&' : '?') + 'ed=' + ed;
    t = { type: T(w, 'v2ray-http-upgrade') ? 'httpupgrade' : 'ws', host: hostOf(O(w, 'headers')) || hostOf(O(x, 'ws-headers')), path };
  } else if (net === 'grpc') t = { type: 'grpc', serviceName: S(O(x, 'grpc-opts'), 'grpc-service-name'), multiMode: false, authority: '' };
  else if (net === 'h2') { const h = O(x, 'h2-opts'); t = { type: 'h2', host: L(h, 'host').join(','), path: S(h, 'path') || '/' }; } else if (net === 'http') { const h = O(x, 'http-opts'); t = { type: 'tcp', headerType: 'http', host: hostOf(O(h, 'headers')), path: L(h, 'path').join(',') || '/' }; } else if (net === 'xhttp' || net === 'splithttp') { const h = O(x, 'xhttp-opts'); t = { type: 'xhttp', host: S(h, 'host') || hostOf(O(h, 'headers')), path: S(h, 'path') || '/', mode: S(h, 'mode') || 'auto' }; } else if (net === 'tcp' || net === 'raw') t = { type: 'tcp', headerType: 'none' };
  else throw new Error('unsupported network: ' + net);
  const r = O(x, 'reality-opts'); const reality = S(r, 'public-key');
  const tls = { type: reality ? 'reality' : (T(x, 'tls') || tlsDefault) ? 'tls' : 'none' };
  if (tls.type !== 'none') {
    tls.sni = S(x, 'servername') || S(x, 'sni'); tls.alpn = L(x, 'alpn'); tls.fingerprint = S(x, 'client-fingerprint'); tls.allowInsecure = T(x, 'skip-cert-verify');
    if (reality) { tls.publicKey = reality; tls.shortId = S(r, 'short-id'); tls.spiderX = ''; }
  }
  return { transport: t, tls };
}

function toProfile(x) {
  const type = S(x, 'type').toLowerCase();
  const p = { name: S(x, 'name').trim(), address: S(x, 'server').trim(), port: N(S(x, 'port')) };
  switch (type) {
    case 'vless': Object.assign(p, { protocol: 'vless', uuid: S(x, 'uuid'), flow: S(x, 'flow'), encryption: S(x, 'encryption') || 'none' }, streamOf(x)); break;
    case 'vmess': Object.assign(p, { protocol: 'vmess', uuid: S(x, 'uuid'), alterId: N(S(x, 'alterId')), security: S(x, 'cipher') || 'auto' }, streamOf(x)); break;
    case 'trojan': Object.assign(p, { protocol: 'trojan', password: S(x, 'password'), flow: S(x, 'flow') }, streamOf(x, true)); break;
    case 'ss': {
      Object.assign(p, { protocol: 'shadowsocks', method: S(x, 'cipher').toLowerCase(), password: S(x, 'password'), transport: { type: 'tcp', headerType: 'none' }, tls: { type: 'none' } });
      const plug = S(x, 'plugin'); const o = O(x, 'plugin-opts');
      if (plug === 'v2ray-plugin') {
        p.transport = { type: 'ws', host: S(o, 'host'), path: S(o, 'path') || '/' };
        if (T(o, 'tls')) p.tls = { type: 'tls', sni: S(o, 'host'), alpn: [], fingerprint: '', allowInsecure: T(o, 'skip-cert-verify') };
      } else if (plug === 'obfs') { p.plugin = 'obfs-local'; p.pluginOpts = 'obfs=' + (S(o, 'mode') || 'http') + (S(o, 'host') ? ';obfs-host=' + S(o, 'host') : ''); } else if (plug) throw new Error('unsupported plugin: ' + plug);
      break;
    }
    case 'hysteria2': case 'hy2':
      if (!p.port) p.port = N(S(x, 'ports'));
      Object.assign(p, { protocol: 'hysteria2', password: S(x, 'password') || S(x, 'auth'), hy2: { obfs: S(x, 'obfs'), obfsPassword: S(x, 'obfs-password'), ports: S(x, 'ports').replace(/\//g, ','), upMbps: N(S(x, 'up')), downMbps: N(S(x, 'down')) },
        transport: { type: 'udp' }, tls: { type: 'tls', sni: S(x, 'sni'), alpn: L(x, 'alpn'), allowInsecure: T(x, 'skip-cert-verify') } }); break;
    case 'tuic':
      Object.assign(p, { protocol: 'tuic', uuid: S(x, 'uuid'), password: S(x, 'password'), tuic: { congestion: S(x, 'congestion-controller') || 'bbr', udpRelayMode: S(x, 'udp-relay-mode') || 'native' },
        transport: { type: 'udp' }, tls: { type: 'tls', sni: S(x, 'sni'), alpn: L(x, 'alpn'), allowInsecure: T(x, 'skip-cert-verify'), disableSni: T(x, 'disable-sni') } }); break;
    case 'socks5': if (T(x, 'tls')) throw new Error('unsupported: socks5 over tls'); Object.assign(p, { protocol: 'socks', username: S(x, 'username'), password: S(x, 'password') }); break;
    case 'wireguard': {
      const peer = Array.isArray(x.peers) && x.peers.length ? x.peers[0] : x; const pick = (k) => S(peer, k) || S(x, k);
      let res = Array.isArray(peer.reserved) ? L(peer, 'reserved').map(N) : L(x, 'reserved').map(N); const rs = S(peer, 'reserved');
      if (!Array.isArray(peer.reserved) && /[A-Za-z+/=]/.test(rs)) res = [...Buffer.from(rs, 'base64')];
      p.address = pick('server').trim(); p.port = N(pick('port'));
      Object.assign(p, { protocol: 'wireguard', wg: { privateKey: S(x, 'private-key'), publicKey: pick('public-key'), presharedKey: pick('pre-shared-key'), addresses: [S(x, 'ip'), S(x, 'ipv6')].filter(Boolean), mtu: N(S(x, 'mtu')), reserved: res.length === 3 ? res : [] } }); break;
    }
    default: throw new Error('unsupported protocol: ' + (type || '?'));
  }
  if (!p.address || !(p.port > 0 && p.port < 65536)) throw new Error('missing server');
  // through a share link, so the stored profile is exactly what the link parser produces
  return parser.parseLink(linkbuild.buildLink(p));
}
function toProfiles(list) {
  const profiles = []; const errors = [];
  for (const x of list) { try { profiles.push(toProfile(x)); } catch (e) { errors.push({ line: S(x, 'name').slice(0, 60) || '(clash)', error: e.message }); } }
  return { profiles, errors };
}
const parseClash = (text) => toProfiles(parseProxies(text));

module.exports = { parseClash, parseProxies, toProfiles };
