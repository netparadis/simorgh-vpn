'use strict';
// Connection engine: picks a core, writes its config, runs/monitors the processes,
// applies system proxy / TUN / kill switch and reports traffic statistics.
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const genX = require('./gen-xray');
const genS = require('./gen-singbox');
const nu = require('./netutil');
const sysproxy = require('./sysproxy');
const { option: shareOpt } = require('./share');
const killswitch = require('./killswitch');
const { isAdmin, run, isWin, ps } = require('./winutil');
const tunwin = require('./tunwin');
const crypto = require('crypto');

const TUN_NAME = 'simorgh-tun';

const { resolveCore } = require('./coresel');
const { ConnLog } = require('./connlog');

class Engine extends EventEmitter {
  /**
   * @param ctx { coresDir, runDir, appExeName }
   * @param getSettings () => settings
   * @param persist { get(key), set(key, value) } tiny state store for crash recovery
   */
  constructor(ctx, getSettings, persist) {
    super();
    this.ctx = ctx;
    this.getSettings = getSettings;
    this.persist = persist || { get: () => undefined, set: () => {} };
    this.procs = [];
    this.logs = [];
    this.status = { state: 'disconnected', profileId: null, core: null, mode: null, since: 0, error: null, port: 0, killSwitch: !!this.persist.get('ksActive'), ipInfo: null, delay: 0 };
    this.statsTimer = null;
    this.last = null;
    this.userStop = false;
    this.retries = 0;
    this.opId = 0;
    this.conns = new ConnLog();
  }

  exe(name) { return path.join(this.ctx.coresDir, name + (isWin ? '.exe' : '')); }
  coreNames() { return ['xray', 'sing-box'].map((n) => n + (isWin ? '.exe' : '')); }
  hasCore(name) { return fs.existsSync(this.exe(name === 'singbox' ? 'sing-box' : name)); }

  log(src, line) {
    const text = String(line).replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
    if (!text) return;
    const item = { t: Date.now(), src, text };
    this.logs.push(item);
    if (this.logs.length > 1500) this.logs.splice(0, 300);
    this.emit('log', item);
  }

  setStatus(patch) {
    Object.assign(this.status, patch);
    this.emit('status', this.getStatus());
  }
  getStatus() { return Object.assign({}, this.status); }

  spawnCore(kind, cfg) {
    const name = kind === 'xray' ? 'xray' : 'sing-box';
    const file = path.join(this.ctx.runDir, (kind === 'xray' ? 'xray' : 'singbox') + '-' + (cfg.__role || 'main') + '.json');
    const role = cfg.__role || 'main'; delete cfg.__role;
    fs.mkdirSync(this.ctx.runDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
    const args = kind === 'xray' ? ['run', '-c', file] : ['run', '-c', file, '-D', this.ctx.runDir, '--disable-color'];
    const env = Object.assign({}, process.env, { XRAY_LOCATION_ASSET: this.ctx.coresDir, ENABLE_DEPRECATED_LEGACY_DNS_SERVERS: 'true' });
    for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) delete env[k];
    const child = cp.spawn(this.exe(name), args, { cwd: this.ctx.coresDir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const rec = { kind, role, child, exited: false, started: false, tail: [] };
    // sing-box runs at info level for start-up detection; show only what the user asked for
    const RANK = { TRACE: 0, DEBUG: 1, INFO: 2, WARN: 3, ERROR: 4, FATAL: 5, PANIC: 5 };
    const want = { debug: 1, info: 2, warning: 3, error: 4, none: 4 }[this.getSettings().logLevel || 'warning'] || 3;
    const joined = kind === 'xray' && this.getSettings().mode === 'tun';
    const onData = (buf) => {
      for (const line of String(buf).split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (kind === 'xray' && this.getSettings().connLog !== false) this.conns.access(line, joined);
        if (/sing-box started|Xray .* started/.test(line)) rec.started = true;
        let rank = 3;
        if (kind !== 'xray') { const m = /\b(TRACE|DEBUG|INFO|WARN|ERROR|FATAL|PANIC)\b/.exec(line.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 60)); if (m) rank = RANK[m[1]]; }
        if (rank >= 3) { rec.tail.push(line.replace(/\x1b\[[0-9;]*m/g, '')); if (rec.tail.length > 30) rec.tail.shift(); }
        if (rank >= want) this.log(name, line);
      }
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.on('error', (e) => { rec.exited = true; rec.tail.push(String(e.message)); this.log(name, 'spawn error: ' + e.message); });
    child.on('exit', (code) => { rec.exited = true; rec.code = code; this.log('app', `${name} exited (code ${code})`); this.onProcExit(rec); });
    this.procs.push(rec);
    this.savePids();
    return rec;
  }

  savePids() { this.persist.set('pids', this.procs.filter((p) => !p.exited && p.child.pid).map((p) => ({ pid: p.child.pid, name: p.kind === 'xray' ? 'xray' : 'sing-box' }))); }

  async killProcs() {
    const list = this.procs; this.procs = [];
    await Promise.all(list.map((rec) => new Promise((resolve) => {
      if (rec.exited) { resolve(); return; }
      rec.expected = true;
      const t = setTimeout(() => { try { rec.child.kill('SIGKILL'); } catch { /* gone */ } resolve(); }, 3000);
      rec.child.once('exit', () => { clearTimeout(t); resolve(); });
      try { rec.child.kill(); } catch { clearTimeout(t); resolve(); }
    })));
    this.persist.set('pids', []);
  }

  // Kill core processes left behind by a crashed previous session.
  async cleanupStale() {
    const pids = this.persist.get('pids') || [];
    for (const p of pids) {
      if (!p || !p.pid) continue;
      if (isWin) await run('taskkill', ['/F', '/PID', String(p.pid), '/FI', `IMAGENAME eq ${p.name}.exe`], { timeout: 8000 });
      else { try { const cmd = fs.readFileSync(`/proc/${p.pid}/cmdline`, 'utf8'); if (cmd.includes(this.ctx.coresDir)) process.kill(p.pid); } catch { /* not running */ } }
    }
    // also stop any orphaned core that was started from this app's own cores folder
    if (isWin) {
      const dir = this.ctx.coresDir.replace(/'/g, "''");
      await ps(`Get-Process -Name xray,sing-box -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith('${dir}', [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue`, { timeout: 15000 });
    }
    this.persist.set('pids', []);
    const sp = this.persist.get('sysProxyPrev');
    if (sp !== undefined && sp !== null) { await sysproxy.restore(sp); this.persist.set('sysProxyPrev', null); }
  }

  onProcExit(rec) {
    this.savePids();
    if (rec.expected) return;
    if (!['connected'].includes(this.status.state)) return;
    // a core died while connected
    const tail = rec.tail.slice(-4).join('\n');
    this.log('app', 'core stopped unexpectedly');
    const s = this.getSettings();
    const profile = this.last && this.last.profile; const front = this.last && this.last.front;
    this.teardown(false).then(() => {
      this.setStatus({ state: 'disconnected', error: { code: 'CORE_EXIT', detail: tail }, since: 0, ipInfo: null, delay: 0 });
      if (s.autoReconnect !== false && profile && !this.userStop && this.retries < 3) {
        this.retries++;
        setTimeout(() => { if (this.status.state === 'disconnected' && !this.userStop) this.connect(profile, { retry: true, front }).catch(() => {}); }, 1500 * this.retries);
      }
    });
  }

  async pickPort(pref) {
    const listen = this.getSettings().allowLan ? '0.0.0.0' : '127.0.0.1';
    if (pref && await nu.isPortFree(pref, listen) && !(await nu.canConnect(pref))) return pref;
    return nu.getFreePort();
  }

  /** Requirements check, so the UI can ask for elevation before trying. Only TUN mode needs elevation. */
  async needsAdmin(s) {
    s = s || this.getSettings();
    return s.mode === 'tun' && !(await isAdmin());
  }

  /**
   * The kill switch belongs to TUN mode: only there does all traffic (and all DNS) pass through the
   * tunnel, so blocking everything else is both safe and complete. In proxy / port-only mode other
   * programs are meant to use the network directly, so it is not applied.
   */
  ksWanted(s) { return isWin && !!s.killSwitch && s.mode === 'tun'; }

  /** Aligns the remembered state with the real firewall (after a crash, a reboot, or an older version). */
  async syncKillSwitch() {
    if (!isWin) return false;
    const active = await killswitch.isActive().catch(() => !!this.persist.get('ksActive'));
    if (active !== !!this.persist.get('ksActive')) this.persist.set('ksActive', active);
    if (!active) this.persist.set('ksPrev', null);
    if (this.status.killSwitch !== active) this.setStatus({ killSwitch: active });
    return active;
  }

  async connect(profile, opts = {}) {
    const my = ++this.opId;
    if (this.status.state !== 'disconnected') await this.disconnect({ keepKs: true, internal: true });
    if (my !== this.opId) return this.getStatus();
    let s = this.getSettings();
    this.userStop = false;
    if (!opts.retry) this.retries = 0;
    const front = opts.front || null;
    this.last = { profile, front };
    this.conns.reset(); this.connSrc = 0;
    let pick;
    try { pick = resolveCore(profile, s, front); } catch (e) { this.setStatus({ state: 'disconnected', error: { code: e.code || 'UNSUPPORTED' } }); throw e; }
    const tun = s.mode === 'tun';
    this.setStatus({ state: 'connecting', profileId: profile.id, core: pick.core, mode: s.mode, error: null, fallback: pick.fallback, ipInfo: null, delay: 0, since: 0, attempt: 1 });
    try {
      if (!this.hasCore(pick.core) || (tun && !this.hasCore('singbox'))) { const e = new Error('core binary missing'); e.code = 'CORE_MISSING'; throw e; }
      if (await this.needsAdmin(s)) { const e = new Error('administrator rights required'); e.code = 'NEED_ADMIN'; throw e; }
      // TUN start-up can fail on some Windows machines (slow driver install, a ghost adapter
      // from a crash, an unsupported MTU/stack). Retry with a fresh adapter and safe options.
      const rnd = () => crypto.randomBytes(2).toString('hex');
      const variants = tun
        ? [{ tunName: TUN_NAME, tunMtu: s.tunMtu || 9000, tunStack: process.env.SIMORGH_TEST_TUN_FAIL ? 'broken' : (s.tunStack || 'mixed') }, { tunName: 'simorgh-' + rnd(), tunMtu: 1500, tunStack: 'gvisor' }, { tunName: 'simorgh-' + rnd(), tunMtu: 1500, tunStack: 'gvisor' }]
        : [{}];
      // never reuse an address that some other adapter (another VPN, a ghost device) already owns
      let usedAddrs = []; const triedAddrs = [];
      if (tun) usedAddrs = await tunwin.usedAddresses().catch(() => []);
      if (tun && isWin) await tunwin.cleanupGhosts();
      // With the kill switch the Windows DNS client is cut off from the physical network, so the cores
      // must ask the network's resolver themselves for names that are routed "direct".
      let dnsGuard = false;
      if (this.ksWanted(s)) {
        const d = String(s.directDns || '').trim();
        if (!d || /^(local|localhost|system|auto)$/i.test(d)) {
          const ip = await killswitch.systemDns().catch(() => null);
          if (ip) { s = Object.assign({}, s, { directDns: ip }); dnsGuard = true; this.log('app', 'kill switch: direct DNS ' + ip); } else this.log('app', 'kill switch: no DNS server found on the physical network; DNS guard is off');
        } else dnsGuard = true;
      }
      let mixedPort = 0;
      for (let i = 0; i < variants.length; i++) {
        try {
          if (tun) {
            variants[i].tunAddr4 = process.env.SIMORGH_TEST_TUN_ADDR || tunwin.pickTunAddress(usedAddrs, triedAddrs); triedAddrs.push(variants[i].tunAddr4.split('/')[0]);
            variants[i].tunAddr6 = `fd${rnd().slice(0, 2)}:${rnd()}:${rnd()}::1/126`;
          }
          mixedPort = await this.startCores(profile, s, pick, variants[i], my, front);
          break;
        } catch (e) {
          if (e.code === 'TUN_FAILED' && i === variants.length - 1 && isWin) {
            const d = await tunwin.diagnose().catch(() => '');
            if (d) { this.log('app', '===== TUN diagnostics ====='); for (const line of d.split(/\r?\n/)) this.log('diag', line); e.diagnostics = d; }
          }
          if (e.code !== 'TUN_FAILED' || i === variants.length - 1 || my !== this.opId) throw e;
          this.log('app', `TUN start failed (attempt ${i + 1}): ${String(e.detail || '').split('\n').pop()} -- retrying with a fresh adapter`);
          await this.killProcs();
          if (isWin) await tunwin.cleanupGhosts();
          await nu.sleep(800);
          if (my !== this.opId) return this.getStatus();
          this.setStatus({ attempt: i + 2 });
        }
      }
      if (mixedPort === -1) return this.getStatus();
      if (my !== this.opId) return this.getStatus();
      if (s.mode === 'proxy') {
        this.setStatus({ stage: 'proxy' });
        const r = await sysproxy.set(mixedPort);
        if (r.prev) this.persist.set('sysProxyPrev', r.prev);
        this.sysProxySet = true;
      }
      if (this.ksWanted(s)) {
        this.setStatus({ stage: 'ks' });
        await killswitch.waitForAdapter(this.tunName || TUN_NAME, 15000);
        const keep = this.persist.get('ksActive') ? this.persist.get('ksPrev') : null;
        const r = await killswitch.enable({ programs: [this.exe('xray'), this.exe('sing-box')], tunAlias: this.tunName || TUN_NAME, allowLan: s.ksAllowLan !== false, blockDns: dnsGuard, prev: keep });
        if (!r.ok) { this.persist.set('ksActive', false); const e = new Error('kill switch failed'); e.code = 'KS_FAILED'; e.detail = r.error; throw e; }
        this.persist.set('ksPrev', r.prev);
        this.persist.set('ksActive', true);
        this.log('app', `kill switch armed (DNS guard ${r.dnsGuard ? 'on' : 'off'}, restore task ${r.tasks ? 'registered' : 'missing'})${r.notes ? ' ' + r.notes : ''}`);
        this.ksInfo = { dnsGuard: !!r.dnsGuard, tasks: !!r.tasks };
      } else if (this.persist.get('ksActive')) {
        await this.releaseKillSwitch();
      }
      this.setStatus({ state: 'connected', since: Date.now(), port: mixedPort, sharePort: this.sharePort || 0, killSwitch: !!this.persist.get('ksActive'), error: null });
      this.startStats();
      return this.getStatus();
    } catch (e) {
      if (my === this.opId) {
        await this.teardown(false);
        this.setStatus({ state: 'disconnected', error: { code: e.code || 'ERROR', detail: e.detail || e.message }, since: 0, killSwitch: !!this.persist.get('ksActive') });
      }
      throw e;
    }
  }

  /** Starts the core process(es) for one attempt; resolves with the local proxy port. */
  async startCores(profile, s0, pick, variant, my, front) {
    const tun = s0.mode === 'tun';
    // strict routing is what keeps Windows from sending DNS (and IPv6) around the tunnel: always on there
    const s = Object.assign({}, s0, tun ? { tunMtu: variant.tunMtu, tunStack: variant.tunStack } : {}, tun && isWin ? { strictRoute: true } : {});
    this.tunName = tun ? variant.tunName : null;
    if (tun) this.log('app', `TUN adapter ${variant.tunName}, address ${variant.tunAddr4}, mtu ${variant.tunMtu}, stack ${variant.tunStack}`);
      this.setStatus({ stage: 'core' });
      const mixedPort = await this.pickPort(s.mixedPort || 10808);
      const [apiPort, relayPort, clash2, directPort, relayPort2] = await nu.getFreePorts(5);
      this.directPort = directPort;
      // sharing with other devices: its own door, on the wanted port when that is free
      let share = null;
      if (s.share) {
        const want = Number(s.sharePort) || 10810;
        const port = want !== mixedPort && await nu.isPortFree(want, '0.0.0.0') ? want : await nu.getFreePort();
        share = shareOpt(s, port);
      }
      this.sharePort = share ? share.port : 0;
      const directProcesses = [...this.coreNames(), this.ctx.appExeName].filter(Boolean);
      const serverDomains = [(front || profile).address];
      const common = { ruleSetDir: path.join(this.ctx.coresDir, 'rule-sets'), directProcesses, serverDomains, tunName: this.tunName || TUN_NAME, tunAddr4: variant.tunAddr4, tunAddr6: variant.tunAddr6 };
      let mainRec; let tunRec = null; let tunApiPort = 0;
      if (pick.core === 'xray') {
        const cfg = genX.buildXray(profile, s, { mixedPort, metricsPort: apiPort, relayPort, relayPort2, directPort, front, share });
        mainRec = this.spawnCore('xray', cfg);
        if (tun) {
          const c2 = genS.buildSingbox(null, s, Object.assign({ tun: true, chainSocksPort: mixedPort, clashPort: clash2 }, common));
          c2.__role = 'tun';
          tunRec = this.spawnCore('singbox', c2); tunApiPort = clash2;
        }
        this.statsSrc = { type: 'xray', port: apiPort };
      } else {
        const cfg = genS.buildSingbox(profile, s, Object.assign({ mixedPort, clashPort: apiPort, tun, directPort, front, share }, common));
        mainRec = this.spawnCore('singbox', cfg);
        if (tun) { tunRec = mainRec; tunApiPort = apiPort; }
        this.statsSrc = { type: 'singbox', port: apiPort };
      }
      const dead = () => mainRec.exited || (tunRec && tunRec.exited) || my !== this.opId;
      const up = await nu.waitForPort(mixedPort, { timeout: 15000, isDead: dead });
      if (my !== this.opId) return -1;
      if (!up) { const rec = mainRec.exited ? mainRec : (tunRec && tunRec.exited ? tunRec : mainRec); const e = new Error('core failed to start'); e.code = (tunRec && tunRec.exited) ? 'TUN_FAILED' : 'START_FAILED'; e.detail = rec.tail.slice(-5).join('\n'); throw e; }
      if (tunRec) {
        this.setStatus({ stage: 'tun' });
        const end = Date.now() + 45000; const t0 = Date.now();
        while (!tunRec.started && !tunRec.exited && Date.now() < end) {
          await nu.sleep(150);
          // safety net: a live process that already serves its API after a while is up, whatever it logged
          if (Date.now() - t0 > 15000 && tunApiPort && await nu.canConnect(tunApiPort)) { tunRec.started = true; this.log('app', 'TUN considered started (API reachable)'); }
        }
        if (!tunRec.started) { const e = new Error('TUN failed to start'); e.code = 'TUN_FAILED'; e.detail = tunRec.tail.slice(-5).join('\n'); throw e; }
      }
    this.connSrc = pick.core === 'singbox' ? apiPort : tunApiPort;
    return mixedPort;
  }

  /** Recent and open connections (asks the core only when called, so nothing runs while the page is closed). */
  async connections() {
    if (this.getSettings().connLog === false) { this.conns.reset(); return { connected: this.status.state === 'connected', live: false, off: true, rows: [] }; }
    if (this.status.state === 'connected' && this.connSrc) {
      try { this.conns.live(JSON.parse((await nu.request(`http://127.0.0.1:${this.connSrc}/connections`, { timeout: 1500 })).body.toString('utf8'))); } catch { /* core busy */ }
    }
    return { connected: this.status.state === 'connected', live: !!this.connSrc, rows: this.conns.list() };
  }

  async teardown(releaseKs) {
    this.stopStats();
    if (this.sysProxySet) {
      await sysproxy.restore(this.persist.get('sysProxyPrev'));
      this.persist.set('sysProxyPrev', null);
      this.sysProxySet = false;
    }
    await this.killProcs();
    if (releaseKs && this.persist.get('ksActive')) await this.releaseKillSwitch();
  }

  /** Restores normal internet access. Reports failure instead of pretending: { ok, via, error }. */
  async releaseKillSwitch() {
    const r = await killswitch.release(this.persist.get('ksPrev'));
    if (r.ok) {
      this.persist.set('ksActive', false); this.persist.set('ksPrev', null);
      this.log('app', 'kill switch released (' + r.via + ')');
    } else this.log('app', 'kill switch could not be released: ' + (r.error || ''));
    this.setStatus({ killSwitch: !r.ok });
    return r;
  }

  async disconnect(opts = {}) {
    if (!opts.internal) { this.opId++; this.userStop = true; }
    if (this.status.state === 'disconnected' && !this.procs.length) {
      if (!opts.keepKs && this.persist.get('ksActive')) await this.releaseKillSwitch();
      return this.getStatus();
    }
    this.setStatus({ state: 'disconnecting' });
    await this.teardown(!opts.keepKs);
    this.setStatus({ state: 'disconnected', since: 0, error: null, ipInfo: null, delay: 0, port: 0, killSwitch: !!this.persist.get('ksActive') });
    return this.getStatus();
  }

  // ---- traffic statistics
  startStats() {
    this.stopStats();
    let prev = null;
    const tick = async () => {
      if (this.status.state !== 'connected' || !this.statsSrc) return;
      try {
        let up; let down;
        if (this.statsSrc.type === 'xray') {
          const r = await nu.request(`http://127.0.0.1:${this.statsSrc.port}/debug/vars`, { timeout: 1500 });
          const j = JSON.parse(r.body.toString('utf8'));
          const ob = (j.stats && j.stats.outbound) || {};
          up = 0; down = 0;
          if (ob.proxy) { up = ob.proxy.uplink || 0; down = ob.proxy.downlink || 0; }
        } else {
          const r = await nu.request(`http://127.0.0.1:${this.statsSrc.port}/connections`, { timeout: 1500 });
          const j = JSON.parse(r.body.toString('utf8'));
          up = j.uploadTotal || 0; down = j.downloadTotal || 0;
        }
        const now = Date.now();
        if (prev) {
          const dt = Math.max(0.2, (now - prev.t) / 1000);
          this.emit('stats', { up: Math.max(0, (up - prev.up) / dt), down: Math.max(0, (down - prev.down) / dt), totalUp: up, totalDown: down });
        }
        prev = { t: now, up, down };
      } catch { /* core busy; skip this tick */ }
    };
    this.statsTimer = setInterval(tick, 1000);
    tick();
  }
  stopStats() { if (this.statsTimer) clearInterval(this.statsTimer); this.statsTimer = null; }

  async versions() {
    const out = {};
    for (const [key, name, args] of [['xray', 'xray', ['version']], ['singbox', 'sing-box', ['version']]]) {
      if (!fs.existsSync(this.exe(name))) { out[key] = null; continue; }
      const r = await run(this.exe(name), args, { timeout: 8000, cwd: this.ctx.coresDir });
      const m = /(?:Xray|version)\s+v?(\d+\.\d+\.\d+[\w.-]*)/i.exec(r.out || '');
      out[key] = m ? m[1] : 'unknown';
    }
    return out;
  }
}

module.exports = { Engine, resolveCore, TUN_NAME };
