'use strict';
// "Main process" of the Android app. Runs inside the WebView next to the shared UI and
// implements the same channel API the Windows build exposes over Electron IPC, on top of
// the small native bridge (window.Native) provided by the Kotlin side.
/* global Native */
const parser = require('./parser');
const genX = require('./gen-xray');
const genS = require('./gen-singbox');
const { resolveCore } = require('./coresel');
const geo = require('./geo');
const { Usage } = require('./usage');
const { DEFAULT_SETTINGS } = require('./store-defaults');

const info = JSON.parse(Native.info());
geo.init({ countries: 'countries.json', mmdb: '' });
const UDP_ONLY = ['hysteria2', 'tuic', 'wireguard'];

// ---------- async bridge ----------
let cbSeq = 1; const cbs = new Map(); const listeners = [];
window.__nativeCb = (id, json) => { const f = cbs.get(id); if (f) { cbs.delete(id); let v = null; try { v = JSON.parse(json); } catch { v = { error: 'bad reply' }; } f(v); } };
function call(method, ...args) { return new Promise((resolve) => { const id = cbSeq++; cbs.set(id, resolve); Native[method](id, ...args); }); }
const vpnWaiters = [];
window.__nativeEvent = (type, json) => {
  let v = null; try { v = JSON.parse(json); } catch { v = {}; }
  if (type === 'vpn') { onVpnEvent(v); for (const w of vpnWaiters.splice(0)) w(v); }
  if (type === 'back') { if (typeof window.__back === 'function') window.__back(); }
  if (type === 'resume') syncFromNative();
};
function push(type, payload) { for (const l of listeners) { try { l(type, payload); } catch (e) { console.error(e); } } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(url, { proxyPort = 0, timeout = 8000, headers = {} } = {}) {
  const t0 = Date.now();
  const r = await call('http', url, proxyPort, JSON.stringify(headers), timeout);
  if (!r || r.error) throw new Error((r && r.error) || 'request failed');
  return { status: r.status, headers: r.headers || {}, body: r.body || '', ms: Date.now() - t0 };
}

// ---------- store ----------
const store = { settings: Object.assign({}, DEFAULT_SETTINGS, { directDns: 'auto', mode: 'vpn' }), profiles: [], subs: [], selectedId: null, state: {} };
(function load() {
  try {
    const j = JSON.parse(Native.readFile('config.json') || '{}');
    Object.assign(store.settings, j.settings || {});
    store.profiles = Array.isArray(j.profiles) ? j.profiles.filter((p) => p && p.id && p.protocol) : [];
    store.subs = Array.isArray(j.subs) ? j.subs : [];
    store.selectedId = j.selectedId || null; store.state = j.state || {};
  } catch { /* first run */ }
  store.settings.mode = 'vpn';
})();
let saveTimer = null;
function saveNow() { clearTimeout(saveTimer); saveTimer = null; Native.writeFile('config.json', JSON.stringify({ settings: store.settings, profiles: store.profiles, subs: store.subs, selectedId: store.selectedId, state: store.state })); }
function save() { if (!saveTimer) saveTimer = setTimeout(saveNow, 400); }
const usage = new Usage('');

// ---------- state ----------
let status = { state: 'disconnected', profileId: null, core: null, mode: 'vpn', since: 0, error: null, port: 0, killSwitch: false, ipInfo: null, delay: 0 };
function setStatus(patch) { Object.assign(status, patch); push('status', Object.assign({}, status)); }
const findProfile = (id) => store.profiles.find((p) => p.id === id);
function publicProfile(p) {
  let core = null; let supported = true;
  try { core = resolveCore(p, store.settings).core; } catch { supported = false; }
  return {
    id: p.id, name: String(p.name || '').replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, '').replace(/^[\s|·\-_]+/, '').trim() || p.name, protocol: p.protocol, address: p.address, port: p.port, desc: parser.describe(p), subId: p.subId || null,
    favorite: !!p.favorite, country: p.country || null, ping: p.ping === undefined ? null : p.ping, core, supported,
    insecure: p.protocol !== 'custom' && genX.needsRelay(p), transport: p.transport && p.transport.type, security: p.tls && p.tls.type,
  };
}
function snapshot() {
  return {
    settings: store.settings, profiles: store.profiles.map(publicProfile), subs: store.subs, selectedId: store.selectedId,
    status: Object.assign({}, status), admin: true, platform: 'android', versions: info.versions || {}, appVersion: info.version, dataDir: info.dataDir, coresDir: info.geoDir,
    cores: { xray: true, singbox: true },
  };
}
function pushData() { push('data', snapshot()); }

function fillCountries(list) {
  let changed = false;
  for (const p of list) { const c = geo.fromName(p.name); if (c && (p.country !== c || p.countrySrc !== 'name')) { p.country = c; p.countrySrc = 'name'; changed = true; } }
  if (changed) { save(); pushData(); }
}
function addProfiles(list, subId) {
  const existing = new Set(store.profiles.filter((p) => (p.subId || null) === (subId || null)).map((p) => p.raw));
  let added = 0; let dup = 0;
  for (const p of list) {
    if (p.raw && existing.has(p.raw)) { dup++; continue; }
    if (subId) p.subId = subId;
    store.profiles.push(p); existing.add(p.raw); added++;
  }
  if (!store.selectedId && store.profiles.length) store.selectedId = store.profiles[0].id;
  save(); fillCountries(list);
  return { added, dup };
}
async function importText(text) {
  const t = String(text || '').trim();
  if (!t) return { added: 0, errors: [], dup: 0 };
  if (parser.isSubscriptionUrl(t)) return { subscriptionUrl: t };
  const { profiles, errors } = parser.parseMany(t);
  const r = addProfiles(profiles, null);
  pushData();
  return { added: r.added, dup: r.dup, errors: errors.slice(0, 20), firstId: profiles[0] && profiles[0].id };
}

// ---------- subscriptions ----------
function parseUserInfo(h) {
  if (!h) return null; const out = {};
  for (const part of String(h).split(';')) { const m = /^\s*(\w+)\s*=\s*(\d+)/.exec(part); if (m) out[m[1].toLowerCase()] = Number(m[2]); }
  if (!Object.keys(out).length) return null;
  return { upload: out.upload || 0, download: out.download || 0, total: out.total || 0, expire: out.expire || 0 };
}
function decodeTitle(h) {
  if (!h) return ''; let t = String(h).trim();
  if (/^base64:/i.test(t)) { try { t = parser.b64decode(t.slice(7)); } catch { /* keep */ } } else { try { t = decodeURIComponent(t); } catch { /* keep */ } }
  return t.trim().slice(0, 80);
}
async function fetchSub(url) {
  const headers = { 'User-Agent': 'v2rayNG/1.10.0 Simorgh/1.0', Accept: '*/*' };
  const attempts = status.state === 'connected' ? [status.port, 0] : [0];
  let last = null;
  for (const port of attempts) {
    try {
      const r = await http(url, { proxyPort: port, timeout: 20000, headers });
      if (r.status !== 200) { last = new Error('HTTP ' + r.status); continue; }
      const { profiles, errors } = parser.parseMany(r.body);
      return { profiles, errors, info: parseUserInfo(r.headers['subscription-userinfo']), title: decodeTitle(r.headers['profile-title']), webUrl: String(r.headers['profile-web-page-url'] || '').slice(0, 300) };
    } catch (e) { last = e; }
  }
  throw last || new Error('fetch failed');
}
async function updateSub(sub) {
  const res = await fetchSub(sub.url);
  if (!res.profiles.length) throw Object.assign(new Error('empty'), { code: 'SUB_EMPTY' });
  const old = store.profiles.filter((p) => p.subId === sub.id);
  const byRaw = new Map(old.map((p) => [p.raw, p]));
  const selectedOld = old.find((p) => p.id === store.selectedId);
  for (const p of res.profiles) {
    const o = byRaw.get(p.raw) || old.find((x) => x.name === p.name && x.address === p.address && x.port === p.port);
    if (o) { p.id = o.id; p.favorite = o.favorite; p.ping = o.ping; p.country = o.country; p.countrySrc = o.countrySrc; }
    p.subId = sub.id;
  }
  store.profiles = store.profiles.filter((p) => p.subId !== sub.id).concat(res.profiles);
  if (selectedOld && !res.profiles.find((p) => p.id === selectedOld.id)) store.selectedId = res.profiles[0].id;
  if (!store.selectedId) store.selectedId = res.profiles[0].id;
  sub.info = res.info || null; sub.updatedAt = Date.now(); sub.count = res.profiles.length; sub.error = null;
  if (res.title && (!sub.name || sub.autoName)) { sub.name = res.title; sub.autoName = true; }
  if (res.webUrl) sub.webUrl = res.webUrl;
  save(); fillCountries(res.profiles);
  return { count: res.profiles.length };
}

// ---------- connection ----------
function effectiveSettings() {
  const s = Object.assign({}, store.settings);
  // an exec'd core has no Android resolver config: use the network's own DNS servers for direct lookups
  if (!s.directDns || s.directDns === 'auto' || s.directDns === 'local') s.directDns = (info.dns && info.dns[0]) || (JSON.parse(Native.info()).dns || [])[0] || '8.8.8.8';
  return s;
}
function buildConfig(profile, s, core, ports) {
  if (core === 'xray') return genX.buildXray(profile, s, { mixedPort: ports.mixed, metricsPort: 0, relayPort: ports.relay, listen: '127.0.0.1', dnsHijack: true });
  return genS.buildSingbox(profile, s, { mixedPort: ports.mixed, clashPort: 0, tun: false, ruleSetDir: info.geoDir + '/rule-sets', serverDomains: [profile.address], listen: '127.0.0.1', noAutoDetect: true });
}
function waitVpn(timeoutMs) { return new Promise((resolve) => { const t = setTimeout(() => resolve({ state: 'timeout' }), timeoutMs); const w = (v) => { if (v.state === 'connected' || v.state === 'error') { clearTimeout(t); resolve(v); } else vpnWaiters.push(w); }; vpnWaiters.push(w); }); }
let opId = 0; let statTimer = null; let last = { up: 0, down: 0, t: 0, since: 0 };

async function doConnect(id) {
  const p = findProfile(id || store.selectedId) || store.profiles[0];
  if (!p) return { ok: false, code: 'NO_PROFILE' };
  if (store.selectedId !== p.id) { store.selectedId = p.id; save(); pushData(); }
  const my = ++opId;
  if (status.state !== 'disconnected') { Native.stopVpn(); await sleep(600); }
  const s = effectiveSettings();
  let pick;
  try { pick = resolveCore(p, s); } catch { setStatus({ state: 'disconnected', error: { code: 'UNSUPPORTED' } }); return { ok: false, code: 'UNSUPPORTED' }; }
  setStatus({ state: 'connecting', profileId: p.id, core: pick.core, error: null, fallback: pick.fallback, ipInfo: null, delay: 0, since: 0, stage: 'core', attempt: 1 });
  try {
    const ports = { mixed: Native.freePort(), relay: Native.freePort() };
    const cfg = buildConfig(p, s, pick.core, ports);
    const apps = (s.splitApps || []).map((a) => a.pkg).filter(Boolean);
    const started = waitVpn(45000);
    Native.startVpn(JSON.stringify({ core: pick.core, config: JSON.stringify(cfg), socksPort: ports.mixed, profileId: p.id, profileName: publicProfile(p).name, mtu: 8500, ipv6: !!s.ipv6, splitMode: apps.length ? (s.splitMode || 'off') : 'off', splitApps: apps, logLevel: s.logLevel || 'warning' }));
    const ev = await started;
    if (my !== opId) return { ok: false, code: 'CANCELLED' };
    if (ev.state !== 'connected') {
      const code = ev.code || (ev.state === 'timeout' ? 'START_FAILED' : 'START_FAILED');
      Native.stopVpn();
      setStatus({ state: 'disconnected', error: { code, detail: ev.detail || '' }, since: 0 });
      return { ok: false, code, detail: ev.detail || '' };
    }
    usage.session({ id: p.id, name: p.name, country: p.country });
    afterConnect(p.id);
    return { ok: true };
  } catch (e) {
    setStatus({ state: 'disconnected', error: { code: 'ERROR', detail: e.message }, since: 0 });
    return { ok: false, code: 'ERROR', detail: e.message };
  }
}
function onVpnEvent(v) {
  if (v.state === 'connected') {
    setStatus({ state: 'connected', since: v.since || Date.now(), port: v.socksPort || status.port, profileId: v.profileId || status.profileId, core: v.core || status.core, error: null });
    startStats();
  } else if (v.state === 'idle' || v.state === 'error') {
    stopStats();
    if (status.state === 'connected' || status.state === 'disconnecting') setStatus({ state: 'disconnected', since: 0, ipInfo: null, delay: 0, port: 0, error: v.state === 'error' ? { code: v.code || 'CORE_EXIT', detail: v.detail || '' } : null });
  } else if (v.state === 'starting' && v.stage) setStatus({ stage: v.stage });
}
function startStats() {
  stopStats();
  const tick = () => {
    if (status.state !== 'connected') return;
    let st; try { st = JSON.parse(Native.vpnState()); } catch { return; }
    if (st.state !== 'connected') { onVpnEvent({ state: 'idle' }); return; }
    const now = Date.now();
    if (last.since !== st.since || st.up < last.up || st.down < last.down) {
      // first tick of this UI session: pick up what the service counted while the UI was closed
      const seen = store.state.seen && store.state.seen.since === st.since ? store.state.seen : { up: 0, down: 0 };
      last = { up: seen.up, down: seen.down, t: now, since: st.since };
    }
    const dUp = Math.max(0, st.up - last.up); const dDown = Math.max(0, st.down - last.down); const dt = Math.max(0.2, (now - last.t) / 1000);
    const p = findProfile(status.profileId);
    if (p) usage.add({ id: p.id, name: p.name, country: p.country }, dUp, dDown, Math.min(5, dt));
    if (last.t !== now) push('stats', { up: dUp / dt, down: dDown / dt, totalUp: st.up, totalDown: st.down });
    last = { up: st.up, down: st.down, t: now, since: st.since };
    store.state.seen = { since: st.since, up: st.up, down: st.down };
  };
  statTimer = setInterval(tick, 1000); tick();
}
function stopStats() { if (statTimer) clearInterval(statTimer); statTimer = null; usage.flush(); if (store.state.seen) saveNow(); }

async function afterConnect(profileId) {
  const since = status.since; const port = status.port;
  const same = () => status.state === 'connected' && status.since === since;
  (async () => {
    let d = -1;
    for (let i = 0; i < 2 && d < 0; i++) { try { const r = await http(store.settings.testUrl || 'http://www.gstatic.com/generate_204', { proxyPort: port, timeout: 7000 }); if (r.status >= 200 && r.status < 400) d = r.ms; } catch { /* retry */ } }
    if (!same()) return;
    setStatus({ delay: d });
    const p = findProfile(profileId); if (p) { p.ping = d; save(); push('ping', { id: p.id, ms: d }); }
  })();
  (async () => {
    const providers = [
      ['http://ip-api.com/json/?fields=status,country,countryCode,city,isp,query', (j) => (j.status === 'success' ? { ip: j.query, countryCode: j.countryCode, city: j.city, isp: j.isp } : null)],
      ['https://ipwho.is/', (j) => (j.success !== false && j.ip ? { ip: j.ip, countryCode: j.country_code, city: j.city, isp: j.connection && j.connection.isp } : null)],
      ['https://api.ip.sb/geoip', (j) => (j.ip ? { ip: j.ip, countryCode: j.country_code, city: j.city, isp: j.isp || j.organization } : null)],
    ];
    for (const [url, parse] of providers) {
      try {
        const r = await http(url, { proxyPort: port, timeout: 7000 });
        if (r.status !== 200) continue;
        const x = parse(JSON.parse(r.body));
        if (x && x.ip) {
          if (!same()) return;
          const ipInfo = { ip: String(x.ip), countryCode: String(x.countryCode || '').toUpperCase(), city: x.city || '', isp: x.isp || '' };
          setStatus({ ipInfo });
          const p = findProfile(profileId);
          if (p && ipInfo.countryCode && p.countrySrc !== 'name' && ipInfo.countryCode !== 'IR' && p.country !== ipInfo.countryCode) { p.country = ipInfo.countryCode; p.countrySrc = 'exit'; save(); pushData(); }
          return;
        }
      } catch { /* next provider */ }
    }
  })();
}
async function doDisconnect() {
  opId++;
  if (status.state === 'disconnected') return { ok: true };
  setStatus({ state: 'disconnecting' });
  Native.stopVpn();
  for (let i = 0; i < 40; i++) { let st = {}; try { st = JSON.parse(Native.vpnState()); } catch { /* ignore */ } if (st.state === 'idle') break; await sleep(100); }
  stopStats();
  setStatus({ state: 'disconnected', since: 0, error: null, ipInfo: null, delay: 0, port: 0 });
  return { ok: true };
}
function syncFromNative() {
  let st; try { st = JSON.parse(Native.vpnState()); } catch { return; }
  if (st.state === 'connected' && status.state !== 'connected') { onVpnEvent(st); afterConnect(st.profileId); } else if (st.state === 'idle' && status.state === 'connected') onVpnEvent({ state: 'idle' });
}

// ---------- latency tests ----------
let pingAbort = null;
async function pool(items, limit, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) await fn(items[i++]); })); }
async function measure(port, url, timeout) { try { const r = await http(url, { proxyPort: port, timeout }); return r.status >= 200 && r.status < 400 ? r.ms : -1; } catch { return -1; } }
async function realChunk(kind, chunk, s, onResult, signal, depth) {
  const items = chunk.map((p) => ({ profile: p, port: Native.freePort(), relayPort: Native.freePort() }));
  const cfg = kind === 'xray' ? genX.buildXrayBatch(items, s) : genS.buildSingboxBatch(items, s);
  // a non-root process may not open netlink sockets on Android, so sing-box must not watch interfaces
  if (kind !== 'xray') { cfg.dns = { servers: [{ tag: 'dns-direct', type: 'udp', server: s.directDns }] }; cfg.route.auto_detect_interface = false; }
  const tag = 'test-' + kind + '-' + items[0].port;
  Native.startCore(tag, kind, JSON.stringify(cfg));
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { const r = await call('tcpPing', '127.0.0.1', items[items.length - 1].port, 300); up = r && r.ms > 0; if (!up) await sleep(150); }
    if (!up) {
      Native.stopCore(tag);
      if (chunk.length > 1 && (depth || 0) < 4) { const mid = Math.ceil(chunk.length / 2); await realChunk(kind, chunk.slice(0, mid), s, onResult, signal, (depth || 0) + 1); await realChunk(kind, chunk.slice(mid), s, onResult, signal, (depth || 0) + 1); } else for (const p of chunk) onResult(p.id, -1);
      return;
    }
    const url = s.testUrl || 'http://www.gstatic.com/generate_204';
    await pool(items, 8, async (it) => { if (signal.aborted) return; let ms = await measure(it.port, url, 7000); if (ms > 0) { const m2 = await measure(it.port, url, 5000); if (m2 > 0) ms = Math.min(ms, m2); } onResult(it.profile.id, ms); });
  } finally { Native.stopCore(tag); }
}
async function testProfiles(list, onResult, signal) {
  const s = effectiveSettings(); const mode = s.pingMode || 'real';
  const tcp = []; const groups = { xray: [], singbox: [] };
  for (const p of list) {
    let core; try { core = resolveCore(p, Object.assign({}, s, { core: 'auto' })).core; } catch { onResult(p.id, -2); continue; }
    if (mode === 'tcp' && !UDP_ONLY.includes(p.protocol) && p.protocol !== 'custom') tcp.push(p); else groups[core].push(p);
  }
  const jobs = [pool(tcp, 12, async (p) => { let r = await call('tcpPing', p.address, p.port, 4000); if (!(r && r.ms > 0)) r = await call('tcpPing', p.address, p.port, 4000); onResult(p.id, r && r.ms > 0 ? r.ms : -1); })];
  for (const kind of ['xray', 'singbox']) jobs.push((async () => { const l = groups[kind]; for (let i = 0; i < l.length; i += 20) { if (signal.aborted) break; await realChunk(kind, l.slice(i, i + 20), s, onResult, signal, 0); } })());
  await Promise.all(jobs);
}

// ---------- channel handlers ----------
const LIVE = ['core', 'splitMode', 'splitApps', 'bypassIran', 'bypassLan', 'blockAds', 'blockQuic', 'directDomains', 'proxyDomains', 'blockDomains', 'remoteDns', 'directDns', 'ipv6', 'sniffing', 'fragment', 'fragmentLength', 'fragmentDelay', 'mux', 'fingerprint', 'allowInsecure', 'logLevel'];
const handlers = {
  'state:get': async () => snapshot(),
  'settings:set': async (patch) => {
    const before = Object.assign({}, store.settings);
    for (const k of Object.keys(patch || {})) if (k in DEFAULT_SETTINGS) store.settings[k] = patch[k];
    store.settings.mode = 'vpn'; save(); pushData();
    const needs = LIVE.some((k) => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(before[k]));
    if (needs && status.state === 'connected') { const r = await doConnect(status.profileId); return { ok: true, reconnected: true, connect: r }; }
    return { ok: true };
  },
  'import:text': importText,
  'import:clipboard': async () => importText(Native.clipRead()),
  'import:qrCamera': async () => { const r = await call('scanQr'); if (!r || r.canceled) return { canceled: true }; if (!r.text) return { notFound: true }; return importText(r.text); },
  'clipboard:peek': async () => {
    const t = String(Native.clipRead() || '').trim();
    if (!t || t.length > 200000) return null;
    if (parser.isSubscriptionUrl(t)) return { kind: 'sub', url: t };
    const { profiles } = parser.parseMany(t.slice(0, 50000));
    if (!profiles.length) return null;
    const p = profiles[0];
    return { kind: 'config', count: profiles.length, name: p.name, desc: parser.describe(p), country: geo.fromName(p.name), address: p.address + ':' + p.port };
  },
  'clipboard:write': async (text) => { Native.clipWrite(String(text == null ? '' : text)); return true; },
  'clipboard:read': async () => String(Native.clipRead() || '').slice(0, 500000),
  'profiles:select': async (id) => {
    if (!findProfile(id)) return { ok: false };
    store.selectedId = id; save(); pushData();
    if (['connected', 'connecting'].includes(status.state) && status.profileId !== id) return doConnect(id);
    return { ok: true };
  },
  'profiles:delete': async (ids) => {
    const set = new Set(ids || []);
    if (status.profileId && set.has(status.profileId) && status.state !== 'disconnected') await doDisconnect();
    store.profiles = store.profiles.filter((p) => !set.has(p.id));
    if (set.has(store.selectedId)) store.selectedId = store.profiles[0] ? store.profiles[0].id : null;
    save(); pushData(); return { ok: true };
  },
  'profiles:favorite': async (id, fav) => { const p = findProfile(id); if (p) { p.favorite = !!fav; save(); pushData(); } return { ok: true }; },
  'profiles:raw': async (id) => { const p = findProfile(id); return p ? { name: p.name, raw: p.protocol === 'custom' ? JSON.stringify(JSON.parse(p.raw), null, 2) : p.raw, custom: p.protocol === 'custom' } : null; },
  'profiles:edit': async (id, { name, raw }) => {
    const p = findProfile(id); if (!p) return { ok: false };
    const idx = store.profiles.indexOf(p); let np = p;
    if (raw && raw.trim() !== (p.raw || '').trim()) {
      try { if (raw.trim().startsWith('{') || raw.trim().startsWith('[')) { np = parser.parseCustomJson(raw.trim()); np.raw = raw.trim(); } else np = parser.parseLink(raw.trim()); } catch (e) { return { ok: false, error: e.message }; }
      np.id = p.id; np.subId = p.subId; np.favorite = p.favorite; np.country = null;
    }
    const nm = String(name || '').trim();
    if (nm && nm !== np.name) { np.name = nm.slice(0, 120); np.raw = parser.renameRaw(np, np.name); }
    store.profiles[idx] = np; save(); pushData(); fillCountries([np]);
    if (status.state === 'connected' && status.profileId === id) await doConnect(id);
    return { ok: true };
  },
  'profiles:export': async (ids) => { const set = new Set(ids || []); Native.clipWrite(store.profiles.filter((p) => set.has(p.id)).map((p) => p.raw).filter(Boolean).join('\n')); return { ok: true, count: set.size }; },
  'profiles:qr': async (id) => {
    const p = findProfile(id); if (!p || !p.raw) return null;
    if (p.raw.length > 2200 || !window.QRCode) return { tooLong: true };
    const svg = await window.QRCode.toString(p.raw, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    return { dataUrl: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'), name: p.name };
  },
  'subs:add': async ({ url, name }) => {
    url = String(url || '').trim();
    if (!parser.isSubscriptionUrl(url)) return { ok: false, code: 'BAD_URL' };
    if (store.subs.find((s) => s.url === url)) return { ok: false, code: 'DUP' };
    const sub = { id: parser.newId(), url, name: String(name || '').trim().slice(0, 60), autoName: !name, createdAt: Date.now(), updatedAt: 0, count: 0, info: null };
    try {
      await updateSub(sub);
      if (!sub.name) { try { sub.name = new URL(url).hostname; } catch { sub.name = 'Subscription'; } }
      store.subs.push(sub); save(); pushData();
      return { ok: true, count: sub.count, id: sub.id };
    } catch (e) { store.profiles = store.profiles.filter((p) => p.subId !== sub.id); return { ok: false, code: e.code || 'FETCH', detail: e.message }; }
  },
  'subs:update': async (id) => {
    const list = id ? store.subs.filter((s) => s.id === id) : store.subs; const results = [];
    for (const sub of list) { try { const r = await updateSub(sub); results.push({ id: sub.id, ok: true, count: r.count }); } catch (e) { sub.error = e.code || e.message; results.push({ id: sub.id, ok: false, detail: e.message }); } }
    save(); pushData(); return { results };
  },
  'subs:edit': async (id, { name, url }) => {
    const s = store.subs.find((x) => x.id === id); if (!s) return { ok: false };
    if (name !== undefined) { s.name = String(name).trim().slice(0, 60) || s.name; s.autoName = false; }
    if (url !== undefined && parser.isSubscriptionUrl(url)) s.url = String(url).trim();
    save(); pushData(); return { ok: true };
  },
  'subs:delete': async (id) => {
    const cur = findProfile(status.profileId);
    if (cur && cur.subId === id && status.state !== 'disconnected') await doDisconnect();
    store.subs = store.subs.filter((s) => s.id !== id); store.profiles = store.profiles.filter((p) => p.subId !== id);
    if (!findProfile(store.selectedId)) store.selectedId = store.profiles[0] ? store.profiles[0].id : null;
    save(); pushData(); return { ok: true };
  },
  'conn:connect': async (id) => doConnect(id),
  'conn:disconnect': async () => doDisconnect(),
  'conn:releaseKs': async () => ({ ok: true }),
  'ping:run': async (ids) => {
    if (pingAbort) pingAbort.aborted = true;
    const signal = { aborted: false }; pingAbort = signal;
    const set = ids && ids.length ? new Set(ids) : null;
    const list = store.profiles.filter((p) => !set || set.has(p.id));
    push('pingState', { running: true, ids: list.map((p) => p.id) });
    try { await testProfiles(list, (pid, ms) => { if (signal.aborted) return; const p = findProfile(pid); if (p) p.ping = ms; push('ping', { id: pid, ms }); }, signal); } catch (e) { console.error(e); }
    if (!signal.aborted) { pingAbort = null; save(); push('pingState', { running: false }); }
    return { ok: true };
  },
  'ping:stop': async () => { if (pingAbort) pingAbort.aborted = true; pingAbort = null; push('pingState', { running: false }); return { ok: true }; },
  'apps:list': async () => (await call('listApps')) || [],
  'apps:pick': async () => [],
  'logs:get': async () => { try { return JSON.parse(Native.logs()); } catch { return []; } },
  'logs:clear': async () => { Native.clearLogs(); return true; },
  'admin:relaunch': async () => ({ ok: false, error: 'dev' }),
  'open:external': async (url) => { if (/^https?:\/\//i.test(String(url))) Native.openUrl(String(url)); return true; },
  'open:dataDir': async () => true,
  'vpn:settings': async () => { Native.openVpnSettings(); return true; },
  'win:minimize': async () => true, 'win:close': async () => true, 'app:quit': async () => true,
  'data:reset': async () => { await doDisconnect(); store.profiles = []; store.subs = []; store.selectedId = null; save(); pushData(); return { ok: true }; },
  'usage:get': async () => { const names = {}; for (const p of store.profiles) names[p.id] = { name: publicProfile(p).name, country: p.country || null }; return { days: usage.data.days, hours: usage.data.hours, profiles: usage.data.profiles, names, now: Date.now() }; },
  'usage:reset': async () => { usage.reset(); return true; },
  'usage:export': async () => { Native.shareText('simorgh-usage.csv', usage.csv()); return { canceled: true }; },
  'tun:repair': async () => ({ ok: true }), 'tun:diagnose': async () => '',
};

window.api = {
  invoke: async (channel, ...args) => { const h = handlers[channel]; if (!h) throw new Error('unknown channel ' + channel); return h(...args); },
  on: (cb) => { listeners.push(cb); },
};
window.addEventListener('pagehide', () => { usage.flush(); saveNow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { usage.flush(); saveNow(); } else syncFromNative(); });
fillCountries(store.profiles);
setTimeout(() => { syncFromNative(); push('boot', true); if (store.settings.autoConnect && status.state === 'disconnected' && store.profiles.length && info.vpnPrepared) doConnect(); }, 300);
module.exports = { handlers, store, snapshot };
