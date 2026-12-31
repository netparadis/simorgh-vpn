'use strict';
const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog, shell, screen, desktopCapturer, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..', '..');
const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const packaged = app.isPackaged;
const exeDir = packaged ? path.dirname(process.execPath) : root;
const argv = process.argv.slice(1);
const flag = (n) => { const a = argv.find((x) => x === '--' + n || x.startsWith('--' + n + '=')); return a ? (a.includes('=') ? a.slice(a.indexOf('=') + 1) : true) : null; };

// ---- portable data directory: everything lives next to the executable
function pickDataDir() {
  const forced = process.env.SIMORGH_DATA || flag('data-dir');
  // macOS: the app lives in a signed bundle in /Applications; its data belongs in Application Support
  const candidates = [typeof forced === 'string' ? forced : null, isMac && packaged ? null : path.join(exeDir, 'data')].filter(Boolean);
  for (const d of candidates) {
    try { fs.mkdirSync(d, { recursive: true }); fs.accessSync(d, fs.constants.W_OK); const t = path.join(d, '.w'); fs.writeFileSync(t, ''); fs.unlinkSync(t); return d; } catch { /* next */ }
  }
  return path.join(app.getPath('appData'), 'Paradis');
}
const dataDir = pickDataDir();
app.setPath('userData', path.join(dataDir, 'browser'));
app.setName('Paradis');
if (isWin) app.setAppUserModelId('com.simorgh.client');
if (process.platform === 'linux') app.commandLine.appendSwitch('no-sandbox');

const { Store } = require('./store');
const { Engine, resolveCore } = require('./engine');
const parser = require('./parser');
const linkbuild = require('./linkbuild');
const { fetchSubscription } = require('./subscription');
const { testProfiles } = require('./ping');
const netinfo = require('./netinfo');
const nu = require('./netutil');
const geo = require('./geo');
const autostart = require('./autostart');
const { isAdmin, relaunchAsAdmin } = require('./winutil');
const genX = require('./gen-xray');
const clip = require('./clip');
const share = require('./share');
const leak = require('./leak');

const assetsDir = path.join(__dirname, '..', 'renderer', 'assets');
const coresDir = process.env.SIMORGH_CORES || (isMac && packaged ? path.join(process.resourcesPath, 'cores') : path.join(exeDir, 'cores'));
const runDir = path.join(dataDir, 'run');
geo.init({ countries: path.join(assetsDir, 'countries.json'), mmdb: path.join(assetsDir, 'geo', 'country-ipv4.mmdb') });

const store = new Store(dataDir);
// macOS has no TUN mode in this build: a setting carried over from Windows falls back to the system proxy
if (isMac && store.settings.mode === 'tun') store.settings.mode = 'proxy';
const engine = new Engine({ coresDir, runDir, appExeName: packaged ? path.basename(process.execPath) : '' }, () => store.settings, { get: (k) => store.getState(k), set: (k, v) => store.setState(k, v) });
const { Usage } = require('./usage');
const usage = new Usage(dataDir);

let booted = false; let win = null; let tray = null; let quitting = false; let pingAbort = null; let admin = false; let versions = {};
const T = {
  fa: { show: 'نمایش پارادیس', connect: 'اتصال', disconnect: 'قطع اتصال', quit: 'خروج', on: 'متصل', off: 'قطع' },
  en: { show: 'Show Paradis', connect: 'Connect', disconnect: 'Disconnect', quit: 'Quit', on: 'Connected', off: 'Disconnected' },
};
const tr = (k) => (T[store.settings.language] || T.fa)[k];

function push(type, payload) { if (win && !win.isDestroyed()) win.webContents.send('push', type, payload); }
const cleanName = (n) => String(n || '').replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, '').replace(/^[\s|·\-_]+/, '').trim() || n;
function publicProfile(p) {
  let core = null; let supported = true; const front = p.via ? findProfile(p.via) : null;
  try { core = resolveCore(p, store.settings, front).core; } catch { supported = false; }
  return {
    id: p.id, name: cleanName(p.name), protocol: p.protocol, address: p.address, port: p.port, desc: parser.describe(p), subId: p.subId || null,
    favorite: !!p.favorite, country: p.country || null, ping: p.ping === undefined ? null : p.ping, core, supported,
    via: p.via || null, viaName: front ? cleanName(front.name) : null,
    insecure: p.protocol !== 'custom' && genX.needsRelay(p), transport: p.transport && p.transport.type, security: p.tls && p.tls.type,
  };
}
function snapshot() {
  return {
    settings: store.settings, profiles: store.data.profiles.map(publicProfile), subs: store.data.subs, selectedId: store.data.selectedId,
    status: engine.getStatus(), admin, platform: process.platform, versions, appVersion: app.getVersion(), dataDir, coresDir,
    cores: { xray: engine.hasCore('xray'), singbox: engine.hasCore('singbox') },
  };
}
function pushData() { push('data', snapshot()); updateTray(); }
const findProfile = (id) => store.data.profiles.find((p) => p.id === id);

// ---- country detection (async, never blocks imports)
async function fillCountries(list) {
  let changed = false;
  for (const p of list) {
    const c = geo.fromName(p.name);
    if (c) { if (p.country !== c || p.countrySrc !== 'name') { p.country = c; p.countrySrc = 'name'; changed = true; } } else if (p.countrySrc === 'name') { p.countrySrc = null; }
  }
  if (changed) { store.save(); pushData(); changed = false; }
  const pending = list.filter((p) => !p.country && p.address);
  let n = 0;
  await Promise.all(Array.from({ length: Math.min(8, pending.length) }, async () => {
    while (n < pending.length) {
      const p = pending[n++];
      const c = await geo.fromAddress(p.address).catch(() => null);
      if (c) { p.country = c; p.countrySrc = 'addr'; changed = true; }
    }
  }));
  if (changed) { store.save(); pushData(); }
}

function addProfiles(list, subId) {
  const existing = new Set(store.data.profiles.filter((p) => (p.subId || null) === (subId || null)).map((p) => p.raw));
  let added = 0; let dup = 0;
  for (const p of list) {
    if (p.raw && existing.has(p.raw)) { dup++; continue; }
    if (subId) p.subId = subId;
    store.data.profiles.push(p); existing.add(p.raw); added++;
  }
  if (!store.data.selectedId && store.data.profiles.length) store.data.selectedId = store.data.profiles[0].id;
  store.save();
  fillCountries(list);
  return { added, dup };
}

async function updateSub(sub) {
  const st = engine.getStatus();
  const res = await fetchSubscription(sub.url, st.state === 'connected' ? st.port : 0);
  if (!res.profiles.length) throw Object.assign(new Error('empty'), { code: 'SUB_EMPTY' });
  const old = store.data.profiles.filter((p) => p.subId === sub.id);
  const byRaw = new Map(old.map((p) => [p.raw, p]));
  const selectedOld = old.find((p) => p.id === store.data.selectedId);
  for (const p of res.profiles) {
    const o = byRaw.get(p.raw) || old.find((x) => x.name === p.name && x.address === p.address && x.port === p.port);
    if (o) { p.id = o.id; p.favorite = o.favorite; p.ping = o.ping; p.country = o.country; p.countrySrc = o.countrySrc; if (o.via) p.via = o.via; }
    p.subId = sub.id;
  }
  store.data.profiles = store.data.profiles.filter((p) => p.subId !== sub.id).concat(res.profiles);
  if (selectedOld && !res.profiles.find((p) => p.id === selectedOld.id)) store.data.selectedId = res.profiles[0].id;
  if (!store.data.selectedId) store.data.selectedId = res.profiles[0].id;
  sub.info = res.info || null; sub.updatedAt = Date.now(); sub.count = res.profiles.length; sub.error = null;
  if (res.title && (!sub.name || sub.autoName)) { sub.name = res.title; sub.autoName = true; }
  if (res.supportUrl) sub.supportUrl = res.supportUrl;
  if (res.webUrl) sub.webUrl = res.webUrl;
  store.save();
  fillCountries(res.profiles);
  return { count: res.profiles.length };
}

// ---- fastest config, automatic failover, speed test, backup
let bestBusy = false;
/** Tests the given configs and returns the one with the lowest real latency (or null). */
async function fastestOf(list) {
  const res = new Map();
  if (pingAbort) pingAbort.aborted = true;
  const signal = { aborted: false }; pingAbort = signal;
  push('pingState', { running: true, ids: list.map((p) => p.id) });
  try {
    await testProfiles({ coresDir, runDir, find: findProfile }, list, Object.assign({}, store.settings, { pingMode: 'real' }), (pid, ms) => {
      if (signal.aborted) return;
      res.set(pid, ms); const p = findProfile(pid); if (p) p.ping = ms; push('ping', { id: pid, ms });
    }, signal);
  } catch (e) { engine.log('app', 'ping error: ' + e.message); }
  if (signal.aborted) return null;
  pingAbort = null; store.save(); push('pingState', { running: false });
  let best = null;
  for (const p of list) { const ms = res.get(p.id); if (ms > 0 && (!best || ms < res.get(best.id))) best = p; }
  return best;
}
const failedOver = new Set(); let failingOver = false;
/** The server stopped answering while the internet itself works: move to the fastest healthy config of the same group. */
async function maybeFailover(st) {
  if (store.settings.autoFailover === false || failingOver || bestBusy) return;
  failingOver = true;
  try {
    const cur = findProfile(st.profileId); if (!cur) return;
    failedOver.add(cur.id);
    const group = store.data.profiles.filter((p) => (p.subId || '') === (cur.subId || '') && !failedOver.has(p.id)).slice(0, 60);
    if (!group.length) return;
    engine.log('app', `failover: "${cur.name}" is not responding, testing ${group.length} other configs`);
    const best = await fastestOf(group);
    const now = engine.getStatus();
    if (!best || now.state !== 'connected' || now.since !== st.since || now.profileId !== cur.id) return;
    engine.log('app', `failover: switching to "${best.name}"`);
    push('notice', { kind: 'info', key: 'failoverTo', name: best.name });
    await doConnect(best.id);
  } catch (e) { engine.log('app', 'failover error: ' + e.message); } finally { failingOver = false; }
}
let speedBusy = false;
/** Downloads for a few seconds (through the VPN when connected) and reports the average rate after a short warm-up. */
async function speedTest(ms = 7000) {
  if (speedBusy) return { ok: false, code: 'BUSY' };
  speedBusy = true;
  const st = engine.getStatus(); const port = st.state === 'connected' ? st.port : 0;
  // several independent hosts: each connection starts with a different one and moves on when one refuses or runs out
  const sources = ['https://speed.cloudflare.com/__down?bytes=50000000', 'https://cachefly.cachefly.net/100mb.test', 'https://proof.ovh.net/files/100Mb.dat', 'http://speedtest.tele2.net/100MB.zip'];
  let bytes = 0; let warmBytes = -1; const t0 = Date.now(); const warm = 1500;
  const rate = () => { const el = Date.now() - t0; return warmBytes >= 0 && el > warm + 400 ? (bytes - warmBytes) / ((el - warm) / 1000) : bytes / Math.max(0.3, el / 1000); };
  const tick = setInterval(() => { if (warmBytes < 0 && Date.now() - t0 >= warm) warmBytes = bytes; push('speed', { running: true, bps: rate(), bytes, progress: Math.min(1, (Date.now() - t0) / ms) }); }, 250);
  try {
    const worker = async (k) => {
      for (let i = 0; i < 8 && Date.now() - t0 < ms - 300; i++) {
        const u = sources[(k + i) % sources.length];
        try { const r = await nu.request(u, { proxyPort: port, timeout: ms - (Date.now() - t0), onData: (n) => { bytes += n; } }); if (r.status >= 300) engine.log('app', `speed test: HTTP ${r.status} from ${new URL(u).host}`); } catch (e) { if (Date.now() - t0 < ms - 300) engine.log('app', `speed test: ${new URL(u).host}: ${e.message}`); }
      }
    };
    await Promise.all([0, 1, 2].map(worker));
  } finally { clearInterval(tick); speedBusy = false; }
  const out = { ok: bytes > 20000, bps: rate(), bytes, vpn: !!port, delay: st.state === 'connected' ? st.delay : 0 };
  push('speed', Object.assign({ running: false, progress: 1 }, out));
  return out;
}
const BACKUP_LOCAL = ['mode', 'splitMode', 'splitApps', 'killSwitch', 'ksAllowLan', 'autoStart', 'startHidden', 'minimizeToTray', 'tunStack', 'tunMtu', 'mixedPort', 'allowLan', 'strictRoute', 'directDns', 'share', 'sharePort', 'shareAuth', 'shareUser', 'sharePass'];
const PLATFORM = isMac ? 'mac' : 'windows';
function backupData() {
  return { app: 'paradis', format: 1, platform: PLATFORM, created: new Date().toISOString(), settings: store.settings,
    subs: store.data.subs.map((s) => ({ id: s.id, url: s.url, name: s.name })),
    profiles: store.data.profiles.filter((p) => p.raw).map((p) => ({ raw: p.raw, favorite: !!p.favorite, sub: p.subId || '', via: (p.via && (findProfile(p.via) || {}).raw) || undefined })) };
}
/** Merges a backup into the current data: nothing existing is removed, duplicates are skipped. */
function restoreBackup(b) {
  if (!b || b.app !== 'paradis' || !Array.isArray(b.profiles)) return { ok: false, code: 'BAD_FILE' };
  if (b.settings && typeof b.settings === 'object') {
    for (const k of Object.keys(store.settings)) {
      if (!(k in b.settings) || b.settings[k] == null || typeof b.settings[k] !== typeof store.settings[k]) continue;
      if (b.platform !== PLATFORM && BACKUP_LOCAL.includes(k)) continue; // these mean something else on another kind of device
      store.settings[k] = b.settings[k];
    }
  }
  const map = {}; let subs = 0; let added = 0;
  for (const s of Array.isArray(b.subs) ? b.subs : []) {
    if (!s || !parser.isSubscriptionUrl(s.url)) continue;
    if (store.data.subs.find((x) => x.url === s.url)) { map[s.id] = null; continue; }
    const sub = { id: parser.newId(), url: s.url, name: String(s.name || 'Subscription').slice(0, 60), autoName: false, createdAt: Date.now(), updatedAt: 0, count: 0, info: null };
    store.data.subs.push(sub); map[s.id] = sub; subs++;
  }
  const fresh = []; const chains = [];
  for (const x of b.profiles) {
    if (!x || typeof x.raw !== 'string') continue;
    const sub = x.sub ? map[x.sub] : undefined;
    if (x.sub && !sub) continue; // its subscription already exists here (or is unknown): the next update brings its configs
    const p = parser.parseMany(x.raw).profiles[0]; if (!p) continue;
    const sid = sub ? sub.id : undefined;
    if (store.data.profiles.some((q) => q.raw === p.raw && (q.subId || undefined) === sid)) continue;
    if (sid) { p.subId = sid; sub.count++; }
    if (x.favorite) p.favorite = true;
    if (typeof x.via === 'string' && x.via) chains.push([p, x.via]);
    store.data.profiles.push(p); fresh.push(p); added++;
  }
  for (const [p, raw] of chains) { const f = store.data.profiles.find((q) => q.raw === raw && q !== p); if (f) p.via = f.id; }
  if (!store.data.selectedId && store.data.profiles.length) store.data.selectedId = store.data.profiles[0].id;
  store.save(); pushData(); fillCountries(fresh);
  return { ok: true, added, subs };
}

global.__paradis = { backupData, restoreBackup, speedTest, fastestOf };

// ---- connection health: is it my internet, or the server? Kept current while the window is open.
let health = ''; let healthFails = 0; let healthTimer = null; let healthBusy = false;
function setHealth(h) { if (h !== health) { health = h; engine.setStatus({ health: h }); } }
/** Is the internet reachable without the proxy? Through the core's direct door when there is one (needed in TUN mode). */
async function directOk(viaPort) {
  if (viaPort) {
    const tries = ['http://cp.cloudflare.com/generate_204', 'http://www.gstatic.com/generate_204', 'http://www.aparat.com/'].map((u) => nu.request(u, { proxyPort: viaPort, timeout: 3500, maxBytes: 65536 }).then((r) => { if (!(r.status > 0 && r.status < 500)) throw new Error('bad'); return true; }));
    return Promise.any(tries).catch(() => false);
  }
  const tries = [['1.1.1.1', 443], ['8.8.8.8', 53], ['9.9.9.9', 53], ['178.22.122.100', 53]].map(([h, p]) => nu.tcpPing(h, p, 2500).then((ms) => { if (!(ms > 0)) throw new Error('down'); return true; }));
  return Promise.any(tries).catch(() => false);
}
async function tunnelDelay(port) {
  for (const u of [store.settings.testUrl || 'http://www.gstatic.com/generate_204', 'https://www.google.com/generate_204']) {
    try { const r = await nu.request(u, { proxyPort: port, timeout: 4000 }); if (r.status >= 200 && r.status < 400) return r.ms; } catch { /* next */ }
  }
  return -1;
}
async function checkHealth() {
  if (healthBusy) return; healthBusy = true;
  try {
    const st = engine.getStatus();
    if (st.state === 'connected') {
      const d = await tunnelDelay(st.port);
      const now = engine.getStatus(); if (now.state !== 'connected' || now.since !== st.since) return;
      if (d > 0) { healthFails = 0; setHealth(''); if (!failingOver) failedOver.clear(); if (Math.abs((now.delay || 0) - d) > 15 || now.delay <= 0) engine.setStatus({ delay: d }); return; }
      if (++healthFails < 2) return;
      const ok = await directOk(engine.directPort || 0);
      const again = engine.getStatus(); if (again.state !== 'connected' || again.since !== st.since) return;
      setHealth(ok ? 'server' : 'offline');
      if (ok) maybeFailover(st);
    } else if (st.state === 'disconnected') {
      healthFails = 0;
      // with the kill switch holding the network, "no internet" is expected and already explained
      if (st.killSwitch) { setHealth(''); return; }
      setHealth(await directOk(0) ? '' : 'offline');
    }
  } catch { /* try again next round */ } finally { healthBusy = false; scheduleHealth(); }
}
function scheduleHealth(soon) {
  clearTimeout(healthTimer);
  const visible = win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
  healthTimer = setTimeout(checkHealth, soon ? 600 : health || healthFails ? 3500 : visible ? 10000 : 60000);
}

async function afterConnect() {
  const st = engine.getStatus();
  if (st.state !== 'connected') return;
  const port = st.port; const since = st.since;
  const same = () => { const s = engine.getStatus(); return s.state === 'connected' && s.since === since; };
  netinfo.delay(port, store.settings.testUrl).then((d) => {
    if (!same()) return;
    engine.setStatus({ delay: d });
    const p = findProfile(st.profileId); if (p) { p.ping = d; store.save(); push('ping', { id: p.id, ms: d }); }
  });
  netinfo.ipInfo(port).then((info) => {
    if (!same() || !info) return;
    engine.setStatus({ ipInfo: info });
    // The exit country only fills in for configs whose name says nothing about the country,
    // and never with the user's own country (GeoIP often mislabels resold IP ranges).
    const p = findProfile(st.profileId);
    const cc = info.countryCode;
    if (p && cc && p.countrySrc !== 'name' && cc !== homeCountry() && p.country !== cc) { p.country = cc; p.countrySrc = 'exit'; store.save(); pushData(); }
  });
}

function homeCountry() {
  try { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; if (tz === 'Asia/Tehran') return 'IR'; } catch { /* ignore */ }
  try { return String(app.getLocaleCountryCode() || '').toUpperCase(); } catch { return ''; }
}

async function doConnect(id) {
  for (let i = 0; i < 100 && !booted; i++) await new Promise((r) => setTimeout(r, 100));
  const p = findProfile(id || store.data.selectedId) || store.data.profiles[0];
  if (!p) return { ok: false, code: 'NO_PROFILE' };
  if (store.data.selectedId !== p.id) { store.data.selectedId = p.id; store.save(); pushData(); }
  const front = p.via ? findProfile(p.via) : null;
  if (p.via && !front) return { ok: false, code: 'CHAIN_MISSING' };
  try { await engine.connect(p, { front }); usage.session({ id: p.id, name: p.name, country: p.country }); afterConnect(); return { ok: true }; } catch (e) { return { ok: false, code: e.code || 'ERROR', detail: e.detail || e.message, diagnostics: e.diagnostics || '' }; }
}

// ---- QR helpers
function scanBitmap(img) {
  const jsQR = require('jsqr');
  const { width, height } = img.getSize();
  if (!width || !height) return null;
  const buf = img.toBitmap();
  const data = new Uint8ClampedArray(buf.length);
  for (let i = 0; i < buf.length; i += 4) { data[i] = buf[i + 2]; data[i + 1] = buf[i + 1]; data[i + 2] = buf[i]; data[i + 3] = 255; }
  const r = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
  return r && r.data ? r.data : null;
}
function scanImage(img) {
  if (!img || img.isEmpty()) return null;
  let r = scanBitmap(img);
  if (!r) { const { width, height } = img.getSize(); if (width > 1400) r = scanBitmap(img.resize({ width: Math.round(width / 2), height: Math.round(height / 2), quality: 'best' })); }
  return r;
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

let warpBusy = false;
const handlers = {
  'state:get': async () => snapshot(),
  'settings:set': async (patch) => {
    const before = Object.assign({}, store.settings);
    const allowed = Object.keys(require('./store').DEFAULT_SETTINGS);
    for (const k of Object.keys(patch || {})) if (allowed.includes(k)) store.settings[k] = patch[k];
    store.save();
    if ('autoStart' in patch && patch.autoStart !== before.autoStart && packaged) { const r = await autostart.sync(!!patch.autoStart, process.execPath); engine.log('app', `start with the computer ${patch.autoStart ? 'on' : 'off'}: ${JSON.stringify(r)}`); }
    // sharing needs a password the first time protection is asked for
    if (store.settings.shareAuth && !store.settings.sharePass) { store.settings.sharePass = share.newPassword(); store.save(); }
    if (isMac && store.settings.mode === 'tun') store.settings.mode = 'proxy';
    if ('theme' in patch && win) win.setBackgroundColor(bgColor());
    pushData();
    // settings that change the running tunnel need a reconnect
    const live = ['mode', 'core', 'mixedPort', 'allowLan', 'share', 'sharePort', 'shareAuth', 'shareUser', 'sharePass', 'killSwitch', 'ksAllowLan', 'splitMode', 'splitApps', 'bypassIran', 'bypassLan', 'blockAds', 'blockQuic', 'directDomains', 'proxyDomains', 'blockDomains', 'remoteDns', 'directDns', 'ipv6', 'sniffing', 'fragment', 'fragmentLength', 'fragmentDelay', 'mux', 'fingerprint', 'allowInsecure', 'tunStack', 'tunMtu', 'strictRoute', 'logLevel'];
    const needs = live.some((k) => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(before[k]));
    const st = engine.getStatus();
    if (needs && st.state === 'connected') { const r = await doConnect(st.profileId); return { ok: true, reconnected: true, connect: r }; }
    // switched off (or left TUN mode) while it is holding the network: let go
    if (needs && st.state === 'disconnected' && st.killSwitch && !engine.ksWanted(store.settings)) { const k = await engine.releaseKillSwitch(); return { ok: true, ksRelease: k }; }
    return { ok: true };
  },
  'import:text': importText,
  'import:clipboard': async () => {
    const text = await clip.readText();
    if (text.trim()) { const r = await importText(text); if (r.added || r.dup || r.subscriptionUrl) return r; }
    const img = await clip.readImage();
    if (img) { const q = scanImage(img); if (q) return importText(q); if (!text.trim()) return { notFound: true }; }
    return importText(text);
  },
  'clipboard:peek': async () => {
    const t = (await clip.readText()).trim();
    if (!t || t.length > 200000) return null;
    if (parser.isSubscriptionUrl(t)) return { kind: 'sub', url: t };
    const { profiles } = parser.parseMany(t.slice(0, 50000));
    if (!profiles.length) return null;
    const p = profiles[0];
    return { kind: 'config', count: profiles.length, name: p.name, desc: parser.describe(p), country: geo.fromName(p.name), address: p.address + ':' + p.port };
  },
  'clipboard:write': async (text) => clip.writeText(text),
  'clipboard:read': async () => (await clip.readText()).slice(0, 500000),
  'import:qrImage': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'gif'] }] });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    const q = scanImage(nativeImage.createFromPath(r.filePaths[0]));
    if (!q) return { notFound: true };
    return importText(q);
  },
  'import:qrScreen': async () => {
    const displays = screen.getAllDisplays();
    const max = displays.reduce((m, d) => ({ width: Math.max(m.width, Math.round(d.size.width * d.scaleFactor)), height: Math.max(m.height, Math.round(d.size.height * d.scaleFactor)) }), { width: 0, height: 0 });
    if (win) win.setOpacity(0);
    await new Promise((r) => setTimeout(r, 250));
    let found = null;
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: max });
      for (const s of sources) { found = scanImage(s.thumbnail); if (found) break; }
    } catch { /* capture unavailable */ }
    if (win) win.setOpacity(1);
    if (!found) return { notFound: true };
    return importText(found);
  },
  'import:file': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Config', extensions: ['json', 'txt', 'conf'] }, { name: 'All', extensions: ['*'] }] });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    const st = fs.statSync(r.filePaths[0]);
    if (st.size > 5 * 1024 * 1024) return { added: 0, errors: [{ line: '', error: 'file too large' }] };
    return importText(fs.readFileSync(r.filePaths[0], 'utf8'));
  },
  'profiles:select': async (id) => {
    if (!findProfile(id)) return { ok: false };
    store.data.selectedId = id; store.save(); pushData();
    const st = engine.getStatus();
    if (['connected', 'connecting'].includes(st.state) && st.profileId !== id) return doConnect(id);
    return { ok: true };
  },
  'profiles:delete': async (ids) => {
    const set = new Set(ids || []);
    const st = engine.getStatus();
    if (st.profileId && set.has(st.profileId) && st.state !== 'disconnected') await engine.disconnect();
    store.data.profiles = store.data.profiles.filter((p) => !set.has(p.id));
    if (set.has(store.data.selectedId)) store.data.selectedId = store.data.profiles[0] ? store.data.profiles[0].id : null;
    store.save(); pushData(); return { ok: true };
  },
  // chain: reach this server through another one first ('' removes the chain)
  'profiles:via': async (id, via) => {
    const p = findProfile(id); if (!p) return { ok: false };
    if (via) { const f = findProfile(via); if (!f || f === p) return { ok: false }; try { resolveCore(p, store.settings, f); } catch (e) { return { ok: false, code: e.code || 'CHAIN_UNSUPPORTED' }; } p.via = via; } else delete p.via;
    delete p.ping; store.save(); pushData();
    const st = engine.getStatus(); if (st.state === 'connected' && st.profileId === id) return doConnect(id);
    return { ok: true };
  },
  'conns:get': async () => engine.connections(),
  'conns:clear': async () => { engine.conns.reset(); return true; },
  // free Cloudflare WARP config: register once, then find an endpoint that works on this network
  'warp:add': async () => {
    if (warpBusy) return { ok: false, code: 'BUSY' };
    warpBusy = true;
    try {
      const warp = require('./warp'); const st = engine.getStatus();
      let acc = store.getState('warp');
      if (!acc || !acc.privateKey) {
        push('warp', { stage: 'register' });
        try { acc = await warp.register(st.state === 'connected' ? st.port : 0); } catch (e) { engine.log('app', 'WARP registration failed: ' + e.message); return { ok: false, code: 'WARP_REGISTER', detail: e.message }; }
        store.setState('warp', acc);
      }
      const best = await warp.findEndpoint({ coresDir, runDir }, acc, store.settings, (i, n) => push('warp', { stage: 'scan', i, n }));
      engine.log('app', best ? `WARP: ${best.host}:${best.port} answers in ${best.ms} ms` : 'WARP: no endpoint answered on this network');
      const old = store.data.profiles.find((p) => p.wg && p.wg.privateKey === acc.privateKey);
      const np = best || !old ? warp.profileFor(acc, best ? best.host : '162.159.192.1', best ? best.port : 2408) : old;
      np.ping = best ? best.ms : -1;
      if (old && np !== old) { np.id = old.id; np.via = old.via; np.favorite = old.favorite; np.country = old.country; np.countrySrc = old.countrySrc; store.data.profiles[store.data.profiles.indexOf(old)] = np; } else if (!old) store.data.profiles.push(np);
      if (!store.data.selectedId) store.data.selectedId = np.id;
      store.save(); pushData();
      return { ok: true, id: np.id, works: !!best, ms: best ? best.ms : -1 };
    } finally { warpBusy = false; }
  },
  'profiles:favorite': async (id, fav) => { const p = findProfile(id); if (p) { p.favorite = !!fav; store.save(); pushData(); } return { ok: true }; },
  'profiles:raw': async (id) => { const p = findProfile(id); return p ? { name: p.name, raw: p.protocol === 'custom' ? JSON.stringify(JSON.parse(p.raw), null, 2) : p.raw, custom: p.protocol === 'custom' } : null; },
  'profiles:edit': async (id, { name, raw }) => {
    const p = findProfile(id); if (!p) return { ok: false };
    const idx = store.data.profiles.indexOf(p);
    let np = p;
    if (raw && raw.trim() !== (p.raw || '').trim()) {
      try {
        if (raw.trim().startsWith('{') || raw.trim().startsWith('[')) { np = parser.parseCustomJson(raw.trim()); np.raw = raw.trim(); } else np = parser.parseLink(raw.trim());
      } catch (e) { return { ok: false, error: e.message }; }
      np.id = p.id; np.via = p.via; np.subId = p.subId; np.favorite = p.favorite; np.country = null;
    }
    const nm = String(name || '').trim();
    if (nm && nm !== np.name) { np.name = nm.slice(0, 120); np.raw = parser.renameRaw(np, np.name); if (np === p) np.country = geo.fromName(np.name) || p.country; }
    store.data.profiles[idx] = np; store.save(); pushData(); fillCountries([np]);
    const st = engine.getStatus(); if (st.state === 'connected' && st.profileId === id) await doConnect(id);
    return { ok: true };
  },
  // field-by-field editor: the flat form of a config, and saving it back
  'profiles:fields': async (id) => { const p = findProfile(id); return p && p.protocol !== 'custom' ? { fields: linkbuild.toFlat(p), sub: !!p.subId } : null; },
  'profiles:editFields': async (id, fields) => {
    const p = findProfile(id); if (!p) return { ok: false };
    let np; let before = '';
    try { np = linkbuild.applyFlat(p, fields || {}); } catch (e) { return { ok: false, error: e.message }; }
    try { before = linkbuild.applyFlat(p, linkbuild.toFlat(p)).raw; } catch { /* compare as changed */ }
    if (np.raw === before) return { ok: true, code: 'SAME' };
    if (p.via) np.via = p.via;
    const idx = store.data.profiles.indexOf(p);
    // a config from a subscription would be overwritten by the next update: keep the edit as a manual copy
    if (p.subId) { np.id = parser.newId(); store.data.profiles.splice(idx + 1, 0, np); store.save(); pushData(); fillCountries([np]); return { ok: true, code: 'COPIED', id: np.id }; }
    np.favorite = p.favorite; np.country = np.address === p.address ? p.country : (geo.fromName(np.name) || null); np.countrySrc = np.address === p.address ? p.countrySrc : undefined;
    store.data.profiles[idx] = np; store.save(); pushData(); fillCountries([np]);
    const st = engine.getStatus(); if (st.state === 'connected' && st.profileId === id) await doConnect(id);
    return { ok: true, code: '' };
  },
  'profiles:export': async (ids) => {
    const set = new Set(ids || []);
    const text = store.data.profiles.filter((p) => set.has(p.id)).map((p) => p.raw).filter(Boolean).join('\n');
    await clip.writeText(text); return { ok: true, count: set.size };
  },
  'profiles:qr': async (id) => {
    const p = findProfile(id); if (!p || !p.raw) return null;
    if (p.raw.length > 2200) return { tooLong: true };
    const QR = require('qrcode');
    return { dataUrl: await QR.toDataURL(p.raw, { margin: 2, width: 560, errorCorrectionLevel: 'M' }), name: p.name };
  },
  'subs:add': async ({ url, name }) => {
    url = String(url || '').trim();
    if (!parser.isSubscriptionUrl(url)) return { ok: false, code: 'BAD_URL' };
    if (store.data.subs.find((s) => s.url === url)) return { ok: false, code: 'DUP' };
    const sub = { id: parser.newId(), url, name: String(name || '').trim().slice(0, 60), autoName: !name, createdAt: Date.now(), updatedAt: 0, count: 0, info: null };
    try {
      await updateSub(sub);
      if (!sub.name) { try { sub.name = new URL(url).hostname; } catch { sub.name = 'Subscription'; } }
      store.data.subs.push(sub); store.save(); pushData();
      return { ok: true, count: sub.count, id: sub.id };
    } catch (e) {
      store.data.profiles = store.data.profiles.filter((p) => p.subId !== sub.id);
      return { ok: false, code: e.code || 'FETCH', detail: e.message };
    }
  },
  'subs:update': async (id) => {
    const list = id ? store.data.subs.filter((s) => s.id === id) : store.data.subs;
    const results = [];
    for (const sub of list) {
      try { const r = await updateSub(sub); results.push({ id: sub.id, ok: true, count: r.count }); } catch (e) { sub.error = e.code || e.message; results.push({ id: sub.id, ok: false, detail: e.message }); }
    }
    store.save(); pushData();
    return { results };
  },
  'subs:edit': async (id, { name, url }) => {
    const s = store.data.subs.find((x) => x.id === id); if (!s) return { ok: false };
    if (name !== undefined) { s.name = String(name).trim().slice(0, 60) || s.name; s.autoName = false; }
    if (url !== undefined && parser.isSubscriptionUrl(url)) s.url = String(url).trim();
    store.save(); pushData(); return { ok: true };
  },
  'subs:delete': async (id) => {
    const st = engine.getStatus(); const cur = findProfile(st.profileId);
    if (cur && cur.subId === id && st.state !== 'disconnected') await engine.disconnect();
    store.data.subs = store.data.subs.filter((s) => s.id !== id);
    store.data.profiles = store.data.profiles.filter((p) => p.subId !== id);
    if (!findProfile(store.data.selectedId)) store.data.selectedId = store.data.profiles[0] ? store.data.profiles[0].id : null;
    store.save(); pushData(); return { ok: true };
  },
  'conn:connect': async (id) => { failedOver.clear(); return doConnect(id); },
  // test the given configs and connect to the fastest one
  'conn:best': async (ids) => {
    if (bestBusy) return { ok: false, code: 'BUSY' };
    const set = ids && ids.length ? new Set(ids) : null;
    const list = store.data.profiles.filter((p) => !set || set.has(p.id));
    if (!list.length) return { ok: false, code: 'NO_PROFILE' };
    bestBusy = true; push('bestState', { running: true });
    try {
      const best = await fastestOf(list);
      if (!best) return { ok: false, code: 'NONE_WORKING' };
      failedOver.clear();
      const r = await doConnect(best.id);
      return Object.assign({ id: best.id, name: best.name, ms: best.ping }, r);
    } finally { bestBusy = false; push('bestState', { running: false }); }
  },
  'speed:run': async () => speedTest(),
  'backup:export': async () => {
    const r = await dialog.showSaveDialog(win, { defaultPath: 'paradis-backup.json', filters: [{ name: 'Paradis backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return { canceled: true };
    fs.writeFileSync(r.filePath, JSON.stringify(backupData(), null, 1)); return { ok: true, path: r.filePath, count: store.data.profiles.length };
  },
  'backup:import': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Paradis backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    try { return restoreBackup(JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8').replace(/^\uFEFF/, ''))); } catch (e) { return { ok: false, code: 'BAD_FILE' }; }
  },
  'conn:disconnect': async () => { await engine.disconnect(); return { ok: true }; },
  'conn:releaseKs': async () => engine.releaseKillSwitch(),
  'ping:run': async (ids) => {
    if (pingAbort) pingAbort.aborted = true;
    const signal = { aborted: false }; pingAbort = signal;
    const set = ids && ids.length ? new Set(ids) : null;
    const list = store.data.profiles.filter((p) => !set || set.has(p.id));
    push('pingState', { running: true, ids: list.map((p) => p.id) });
    try {
      await testProfiles({ coresDir, runDir, find: findProfile }, list, store.settings, (pid, ms) => {
        if (signal.aborted) return;
        const p = findProfile(pid); if (p) p.ping = ms;
        push('ping', { id: pid, ms });
      }, signal);
    } catch (e) { engine.log('app', 'ping error: ' + e.message); }
    if (!signal.aborted) { pingAbort = null; store.save(); push('pingState', { running: false }); }
    return { ok: true };
  },
  'ping:stop': async () => { if (pingAbort) pingAbort.aborted = true; pingAbort = null; push('pingState', { running: false }); return { ok: true }; },
  'apps:pick': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: isWin ? [{ name: 'Programs', extensions: ['exe'] }] : [] });
    if (r.canceled) return [];
    return r.filePaths.map((f) => ({ name: path.basename(f), path: f }));
  },
  'logs:get': async () => engine.logs.slice(-600),
  'logs:clear': async () => { engine.logs.length = 0; return true; },
  'admin:relaunch': async (connectAfter) => {
    if (!packaged) return { ok: false, error: 'dev' };
    app.releaseSingleInstanceLock();
    const r = await relaunchAsAdmin(process.execPath, connectAfter ? ['--elevated', '--connect'] : ['--elevated']);
    if (r.ok) { quitting = true; await engine.disconnect({ keepKs: true }).catch(() => {}); app.exit(0); return { ok: true }; }
    app.requestSingleInstanceLock();
    return r;
  },
  'usage:get': async () => { const names = {}; for (const p of store.data.profiles) names[p.id] = { name: publicProfile(p).name, country: p.country || null }; return { days: usage.data.days, hours: usage.data.hours, profiles: usage.data.profiles, names, now: Date.now() }; },
  'usage:reset': async () => { usage.reset(); return true; },
  'usage:export': async () => {
    const r = await dialog.showSaveDialog(win, { defaultPath: 'paradis-usage.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (r.canceled || !r.filePath) return { canceled: true };
    fs.writeFileSync(r.filePath, usage.csv()); return { ok: true, path: r.filePath };
  },
  // ---- sharing with other devices
  'share:info': async () => {
    const s = store.settings; const st = engine.getStatus();
    const port = st.state === 'connected' && st.sharePort ? st.sharePort : Number(s.sharePort) || 10810;
    const addrs = share.lanAddresses();
    const auth = !!(s.shareAuth && s.sharePass);
    const host = addrs[0] ? addrs[0].address : '';
    const linkText = host ? share.link(host, port, auth ? s.shareUser || 'paradis' : '', auth ? s.sharePass : '', 'Paradis') : '';
    let qr = '';
    if (linkText) { try { qr = await require('qrcode').toDataURL(linkText, { margin: 2, width: 440, errorCorrectionLevel: 'M' }); } catch { /* no picture */ } }
    const fw = s.share ? await share.fwStatus(port) : { needed: isWin, ok: false };
    return { on: !!s.share, active: st.state === 'connected' && !!st.sharePort, port, addrs, auth, user: s.shareUser || 'paradis', pass: s.sharePass || '', link: linkText, qr, fw, admin, connected: st.state === 'connected' };
  },
  'share:fw': async () => { const st = engine.getStatus(); return share.fwAllow(st.sharePort || Number(store.settings.sharePort) || 10810); },
  'share:newpass': async () => { store.settings.sharePass = share.newPassword(); store.save(); pushData(); const st = engine.getStatus(); if (st.state === 'connected' && store.settings.share && store.settings.shareAuth) await doConnect(st.profileId); return { ok: true }; },
  // ---- leak test
  'leak:run': async () => {
    const st = engine.getStatus();
    if (st.state !== 'connected') return { ok: false, code: 'NOT_CONNECTED' };
    const { net } = require('electron');
    const sysFetch = isMac ? async (url) => { const r = await net.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(7000) }); if (!r.ok) throw new Error('status ' + r.status); return r.text(); } : null;
    const r = await leak.run({ connected: true, mode: st.mode || store.settings.mode, port: st.port, directPort: engine.directPort || 0, sysFetch, countryOf: (ip) => geo.lookupIp(ip) });
    engine.log('app', `leak test (${r.road}): address ${r.ip.state}, IPv6 ${r.v6.state}, DNS ${r.dns.state}`);
    return Object.assign({ ok: true, mode: st.mode || store.settings.mode }, r);
  },
  'tun:diagnose': async () => require('./tunwin').diagnose(),
  'tun:repair': async () => { await engine.disconnect(); return require('./tunwin').repair(); },
  'open:external': async (url) => { if (/^https?:\/\//i.test(String(url))) shell.openExternal(String(url)); return true; },
  'open:dataDir': async () => { shell.openPath(dataDir); return true; },
  'win:minimize': async () => { if (win) win.minimize(); return true; },
  'win:close': async () => { closeOrHide(); return true; },
  'app:quit': async () => { quitApp(); return true; },
  'data:reset': async () => {
    await engine.disconnect();
    store.data.profiles = []; store.data.subs = []; store.data.selectedId = null; store.save(); pushData(); return { ok: true };
  },
};

ipcMain.handle('app', async (_e, channel, ...args) => {
  const h = handlers[channel];
  if (!h) throw new Error('unknown channel ' + channel);
  try { return await h(...args); } catch (e) { engine.log('app', `error in ${channel}: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`); throw e; }
});

// ---- window / tray
function bgColor() { const t = store.settings.theme; const dark = t === 'dark' || (t === 'system' && nativeTheme.shouldUseDarkColors); return dark ? '#0b1020' : '#eef1fb'; }
function iconPath(name) { return path.join(__dirname, '..', 'renderer', 'img', name); }

function createWindow() {
  const wa = screen.getPrimaryDisplay().workAreaSize;
  const height = Math.min(880, wa.height - 24);
  const b = store.getState('bounds2');
  win = new BrowserWindow({
    width: 504, height, minWidth: 400, minHeight: Math.min(640, height), maxWidth: 760,
    x: b && Number.isFinite(b.x) ? b.x : undefined, y: b && Number.isFinite(b.y) ? b.y : undefined,
    frame: false, show: false, backgroundColor: bgColor(), resizable: true, maximizable: false, fullscreenable: false,
    title: 'Paradis', icon: iconPath('icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: true },
  });
  if (b && b.height) { try { win.setSize(Math.min(760, Math.max(400, b.width || 504)), Math.min(b.height, wa.height)); } catch { /* ignore */ } }
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (!startHidden() && !flag('screenshots')) win.show(); });
  win.on('show', () => { updateTray(); scheduleHealth(true); });
  win.on('restore', () => scheduleHealth(true));
  win.on('focus', () => { if (health) scheduleHealth(true); });
  win.on('close', (e) => {
    try { store.setState('bounds2', win.getBounds()); } catch { /* ignore */ }
    if (!quitting && store.settings.minimizeToTray && tray) { e.preventDefault(); win.hide(); }
  });
  win.on('closed', () => { win = null; if (!quitting) quitApp(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // right-click menu for text fields and selected text (Electron has none by default)
  win.webContents.on('context-menu', (_e, p) => {
    const fa = store.settings.language !== 'en';
    const L = fa ? { cut: 'برش', copy: 'کپی', paste: 'چسباندن', all: 'انتخاب همه' } : { cut: 'Cut', copy: 'Copy', paste: 'Paste', all: 'Select all' };
    const items = [];
    if (p.isEditable) items.push({ label: L.cut, role: 'cut', enabled: p.editFlags.canCut }, { label: L.copy, role: 'copy', enabled: p.editFlags.canCopy }, { label: L.paste, role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { label: L.all, role: 'selectAll' });
    else if (p.selectionText && p.selectionText.trim()) items.push({ label: L.copy, role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
}
// Started by the computer: the window opens unless the user asked for a quiet start in the tray.
function startHidden() { return !!flag('hidden') || (!!flag('autostart') && !!store.settings.startHidden && !!store.settings.minimizeToTray); }
function showWindow() { if (!win) createWindow(); else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } }
function closeOrHide() { if (store.settings.minimizeToTray && tray && win) win.hide(); else quitApp(); }

function updateTray() {
  if (!tray) return;
  const st = engine.getStatus();
  const on = st.state === 'connected';
  // status light: green = connected, amber = working, red = not connected
  const light = on ? 'on' : (st.state === 'connecting' || st.state === 'disconnecting') ? 'busy' : 'off';
  try { tray.setImage(trayImage(light)); } catch { /* ignore */ }
  // the same light on the taskbar button, so it is visible while the window is minimized
  try { if (win && !win.isDestroyed() && isWin) win.setOverlayIcon(nativeImage.createFromPath(iconPath(`dot-${light}.png`)), on ? tr('on') : tr('off')); } catch { /* ignore */ }
  const p = findProfile(st.profileId || store.data.selectedId);
  tray.setToolTip(`Paradis — ${on ? tr('on') : tr('off')}${on && p ? ' · ' + p.name.slice(0, 40) : ''}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: tr('show'), click: showWindow },
    { type: 'separator' },
    on || st.state === 'connecting' ? { label: tr('disconnect'), click: () => engine.disconnect() } : { label: tr('connect'), click: () => doConnect(), enabled: store.data.profiles.length > 0 },
    { type: 'separator' },
    { label: tr('quit'), click: quitApp },
  ]));
}
// macOS draws menu-bar icons at 18 points; give it both a normal and a retina picture
function trayImage(light) {
  const img = nativeImage.createFromPath(iconPath(`tray-${light}.png`));
  if (!isMac) return img;
  const out = nativeImage.createEmpty();
  out.addRepresentation({ scaleFactor: 1, width: 18, height: 18, buffer: img.resize({ width: 18, height: 18, quality: 'best' }).toPNG() });
  out.addRepresentation({ scaleFactor: 2, width: 36, height: 36, buffer: img.resize({ width: 36, height: 36, quality: 'best' }).toPNG() });
  return out;
}
// Without an Edit menu, copy and paste shortcuts do nothing on macOS.
function setMacMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Paradis', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { label: tr('quit'), accelerator: 'Cmd+Q', click: () => quitApp() }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'close' }] },
  ]));
}
function createTray() {
  try {
    tray = new Tray(trayImage('off'));
    if (!isMac) { tray.on('click', showWindow); tray.on('double-click', showWindow); }
    updateTray();
  } catch (e) { tray = null; }
}

async function quitApp() {
  if (quitting) return;
  quitting = true;
  try { await Promise.race([engine.disconnect(), new Promise((r) => setTimeout(r, 6000))]); } catch { /* ignore */ }
  usage.flush(); store.saveNow();
  app.exit(0);
}

// Sharing needs a firewall rule on Windows; with administrator rights it is added without asking.
async function ensureShareFirewall(st) {
  if (!isWin || !admin || !st.sharePort) return;
  try { const f = await share.fwStatus(st.sharePort); if (!f.ok) { const r = await share.fwAllow(st.sharePort); engine.log('app', `sharing: firewall rule for port ${st.sharePort} ${r.ok ? 'added' : 'could not be added'}`); } } catch { /* the page offers a button */ }
}
let lastState = '';
engine.on('status', (st) => {
  if (st.state === 'connected' && lastState !== 'connected') ensureShareFirewall(st); push('status', st); updateTray(); if (st.state !== lastState) { lastState = st.state; healthFails = 0; if (st.state !== 'connected' && st.state !== 'disconnected') setHealth(''); scheduleHealth(true); store.setState('status', st.state); } });
let usageRef = { since: 0, up: 0, down: 0, t: 0 };
engine.on('stats', (x) => {
  push('stats', x);
  const st = engine.getStatus();
  if (st.state !== 'connected') return;
  const now = Date.now();
  if (usageRef.since !== st.since || x.totalUp < usageRef.up || x.totalDown < usageRef.down) usageRef = { since: st.since, up: 0, down: 0, t: now };
  const p = findProfile(st.profileId);
  if (p) usage.add({ id: p.id, name: p.name, country: p.country }, x.totalUp - usageRef.up, x.totalDown - usageRef.down, Math.min(5, Math.max(0, (now - usageRef.t) / 1000)));
  usageRef.up = x.totalUp; usageRef.down = x.totalDown; usageRef.t = now;
  push('usage', { today: usage.today() });
});
engine.on('log', (l) => push('log', l));

// ---- periodic subscription refresh
function scheduleSubs() {
  setInterval(async () => {
    const hours = Number(store.settings.subAutoUpdateHours) || 0;
    if (!hours) return;
    let changed = false;
    for (const sub of store.data.subs) {
      if (Date.now() - (sub.updatedAt || 0) < hours * 3600 * 1000) continue;
      try { await updateSub(sub); changed = true; } catch { sub.updatedAt = Date.now() - (hours - 1) * 3600 * 1000; }
    }
    if (changed) pushData();
  }, 10 * 60 * 1000);
}

if (!app.requestSingleInstanceLock() && !flag('elevated')) {
  app.quit();
} else {
  app.on('second-instance', (_e, args) => { if (!(args || []).some((a) => a === '--autostart' || a === '--hidden')) showWindow(); });
  app.on('activate', () => showWindow());
  app.on('window-all-closed', () => { /* stay in tray */ });
  app.on('before-quit', (e) => { if (!quitting) { e.preventDefault(); quitApp(); } });
  app.whenReady().then(async () => {
    if (flag('elevated')) { for (let i = 0; i < 20 && !app.requestSingleInstanceLock(); i++) await new Promise((r) => setTimeout(r, 250)); }
    if (isMac) setMacMenu();
    createWindow();
    createTray();
    admin = await isAdmin();
    pushData();
    await engine.cleanupStale();
    // A kill switch left armed by a crash or a power cut must not keep the computer offline:
    // unless the app is about to connect by itself, opening it restores the internet.
    const willConnect = (store.settings.autoConnect || flag('connect')) && store.data.profiles.length && engine.ksWanted(store.settings);
    engine.syncKillSwitch().then((active) => { if (active && !willConnect && engine.getStatus().state === 'disconnected') return engine.releaseKillSwitch(); return null; }).catch(() => {});
    engine.versions().then((v) => { versions = v; pushData(); });
    // older versions could store the user's own country from a mislabelled exit IP: drop those
    for (const p of store.data.profiles) if (!p.countrySrc && p.country && p.country === homeCountry()) p.country = null;
    fillCountries(store.data.profiles);
    scheduleSubs();
    booted = true; push('boot', true);
    // the entry that starts the app with the computer holds a full path: keep it pointing at this copy
    if (packaged && !flag('screenshots')) setTimeout(() => { autostart.sync(!!store.settings.autoStart, process.execPath).then((r) => { if (r.changed) engine.log('app', `start with the computer repaired: ${JSON.stringify(r)}`); }).catch(() => {}); }, 4000);
    if (flag('screenshots')) { require('./screenshots').run({ usage, win, engine, store, dir: String(flag('screenshots')), pushData, app }); return; }
    if ((store.settings.autoConnect || flag('connect')) && store.data.profiles.length) {
      setTimeout(async () => {
        const r = await doConnect();
        // a failed automatic connection must not stay invisible in the tray
        if (!r.ok) { showWindow(); setTimeout(() => push('connError', r), 600); }
      }, 900);
    }
  });
}
