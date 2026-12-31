'use strict';
// Leak test: does anything about this computer still show while the tunnel is up?
//  - address: the public IPv4 address the outside world sees
//  - IPv6:    whether an IPv6 address of this very network is visible
//  - DNS:     which resolver asks for the names we look up (a resolver in the home country gives the user away)
// Everything is measured on the same road ordinary programs take: through the system on Windows and
// macOS (a separate process on Windows, because the app itself is kept out of the tunnel), or through
// the local port in "port only" mode. judge() is pure and shared with the Android build.
const os = require('os');
const crypto = require('crypto');
const nu = require('./netutil');
const { ps, psq, isWin } = require('./winutil');

const V4 = ['http://ip-api.com/json/?fields=status,country,countryCode,query', 'https://api.ipify.org', 'https://ipv4.icanhazip.com'];
const V6 = ['https://api6.ipify.org', 'https://ipv6.icanhazip.com'];
const dnsUrl = () => `http://${crypto.randomBytes(16).toString('hex')}.edns.ip-api.com/json`;

const isV4 = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s);
const isV6 = (s) => /^[0-9a-f:]+$/i.test(s) && s.includes(':');

function parseV4(body) {
  const t = String(body || '').trim();
  if (t.startsWith('{')) { try { const j = JSON.parse(t); if (j.status === 'success' && isV4(j.query)) return { ip: j.query, country: j.country || '', code: String(j.countryCode || '').toUpperCase() }; } catch { /* not json */ } return null; }
  return isV4(t) ? { ip: t, country: '', code: '' } : null;
}
function parseV6(body) { const t = String(body || '').trim(); return isV6(t) ? t.toLowerCase() : null; }
function parseDns(body) {
  try { const j = JSON.parse(String(body || '')); const d = j.dns || {}; if (!d.ip) return null; const geo = String(d.geo || ''); const i = geo.indexOf(' - '); return { ip: d.ip, country: i >= 0 ? geo.slice(0, i) : geo, org: i >= 0 ? geo.slice(i + 3) : '' }; } catch { return null; }
}

/** This computer's own global IPv6 addresses (what a leak would show). */
function localV6() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family !== 'IPv6' && a.family !== 6) continue;
    if (a.internal) continue;
    if (/^[23]/.test(a.address)) out.push(a.address.toLowerCase());
  }
  return out;
}

const norm6 = (s) => {
  // expand :: so two spellings of one address compare equal
  let [h, t] = String(s || '').toLowerCase().split('%')[0].split('::');
  h = h ? h.split(':') : []; t = t !== undefined ? (t ? t.split(':') : []) : null;
  const parts = t === null ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return parts.map((x) => x.replace(/^0+(?=.)/, '')).join(':');
};

/** Two places are the same country when their codes match, or (without codes) their names. */
function sameCountry(a, b) {
  if (!a || !b) return false;
  if (a.code && b.code) return String(a.code).toUpperCase() === String(b.code).toUpperCase();
  return !!a.country && !!b.country && String(a.country).toLowerCase() === String(b.country).toLowerCase();
}

/**
 * @param m { connected, real: {ip,country,code}|null, seen: {ip,country,code}|null, seenV6: string|null,
 *            localV6: string[], dns: [{ip,country,org}] }
 * @returns { ip:{state,...}, v6:{state,...}, dns:{state,...}, state } - state: 'ok' | 'leak' | 'unknown'
 */
function judge(m) {
  const real = m.real || null; const seen = m.seen || null;
  const ip = { state: 'unknown', seen: seen ? seen.ip : '', real: real ? real.ip : '', country: seen ? (seen.country || seen.code || '') : '' };
  if (seen) ip.state = real && real.ip === seen.ip ? 'leak' : 'ok';

  const mine = (m.localV6 || []).map(norm6);
  const v6 = { state: 'ok', seen: m.seenV6 || '', has: mine.length > 0 };
  if (m.seenV6 && mine.includes(norm6(m.seenV6))) v6.state = 'leak';

  const list = (m.dns || []).filter((d) => d && d.ip);
  const uniq = []; for (const d of list) if (!uniq.some((x) => x.ip === d.ip)) uniq.push(d);
  const dns = { state: uniq.length ? 'ok' : 'unknown', servers: uniq };
  // a resolver in the home country only gives the user away when the exit is somewhere else
  const exitHome = sameCountry(seen, real);
  for (const d of uniq) {
    if (real && d.ip === real.ip && ip.state !== 'leak') dns.state = 'leak';
    if (!exitHome && sameCountry(d, real)) dns.state = 'leak';
  }
  if (ip.state === 'leak' && dns.state === 'ok') dns.state = 'leak';

  const states = [ip.state, v6.state, dns.state];
  const state = states.includes('leak') ? 'leak' : states.includes('unknown') ? 'unknown' : 'ok';
  return { ip, v6, dns, state };
}

// ---- fetching on a given road
async function first(get, urls, parse) {
  for (const u of urls) { try { const v = parse(await get(u)); if (v) return v; } catch { /* next */ } }
  return null;
}
const viaPort = (port) => async (url) => { const r = await nu.request(url, { proxyPort: port, timeout: 7000 }); if (r.status !== 200) throw new Error('status ' + r.status); return r.body.toString('utf8'); };
/** Windows: a separate PowerShell process, which follows the system proxy and is routed like any program. */
const viaPowerShell = () => async (url) => {
  const r = await ps(`[Net.ServicePointManager]::SecurityProtocol='Tls12'
try { $r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 7 -Uri ${psq(url)}; if ($r.StatusCode -eq 200) { [Console]::Out.Write([string]$r.Content); exit 0 } } catch {}
exit 1`, { timeout: 15000 });
  if (r.code !== 0) throw new Error('failed');
  return r.out;
};

/**
 * @param o { connected, mode, port, directPort, sysFetch, countryOf }  sysFetch(url) -> text: the system road where the
 *          app itself may use it (macOS); on Windows a helper process is used instead.
 */
async function run(o) {
  const road = o.mode === 'manual' || (!isWin && !o.sysFetch) ? 'port' : 'system';
  const get = road === 'port' ? viaPort(o.port) : isWin ? viaPowerShell() : o.sysFetch;
  const direct = o.directPort ? viaPort(o.directPort) : null;
  const [real, seen, seenV6, d1, d2] = await Promise.all([
    direct ? first(direct, V4, parseV4) : null,
    first(get, V4, parseV4),
    first(get, V6, parseV6),
    first(get, [dnsUrl()], parseDns),
    first(get, [dnsUrl()], parseDns),
  ]);
  const m = { connected: !!o.connected, real, seen, seenV6, localV6: localV6(), dns: [d1, d2].filter(Boolean) };
  // the offline country table fills in what a provider did not say
  if (o.countryOf) for (const x of [real, seen, ...m.dns]) if (x && !x.code && isV4(x.ip)) { try { x.code = o.countryOf(x.ip) || ''; } catch { /* unknown */ } }
  return Object.assign(judge(m), { road, at: Date.now() });
}

module.exports = { run, judge, parseV4, parseV6, parseDns, norm6, localV6, viaPowerShell, viaPort };
