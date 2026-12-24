'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  language: 'fa', theme: 'dark', reduceMotion: false,
  mode: 'proxy', core: 'auto', mixedPort: 10808, allowLan: false,
  killSwitch: false, ksAllowLan: true,
  splitMode: 'off', splitApps: [],
  bypassIran: true, bypassLan: true, blockAds: false, blockQuic: false,
  directDomains: [], proxyDomains: [], blockDomains: [],
  remoteDns: 'https://1.1.1.1/dns-query', directDns: 'local',
  ipv6: false, sniffing: true, fragment: false, fragmentLength: '100-200', fragmentDelay: '10-20',
  mux: false, muxConcurrency: 8, fingerprint: '', allowInsecure: false,
  tunStack: 'mixed', tunMtu: 9000, strictRoute: true,
  logLevel: 'warning',
  autoConnect: false, autoStart: false, minimizeToTray: true, autoReconnect: true,
  pingMode: 'real', testUrl: 'http://www.gstatic.com/generate_204', subAutoUpdateHours: 12, autoPingOnOpen: false,
};

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'config.json');
    this.data = { settings: Object.assign({}, DEFAULT_SETTINGS), profiles: [], subs: [], selectedId: null, state: {} };
    this.timer = null;
    fs.mkdirSync(dir, { recursive: true });
    this.load();
  }
  load() {
    for (const f of [this.file, this.file + '.bak']) {
      try {
        const j = JSON.parse(fs.readFileSync(f, 'utf8'));
        this.data.settings = Object.assign({}, DEFAULT_SETTINGS, j.settings || {});
        this.data.profiles = Array.isArray(j.profiles) ? j.profiles.filter((p) => p && p.id && p.protocol) : [];
        this.data.subs = Array.isArray(j.subs) ? j.subs : [];
        this.data.selectedId = j.selectedId || null;
        this.data.state = j.state && typeof j.state === 'object' ? j.state : {};
        return;
      } catch { /* try backup / defaults */ }
    }
  }
  saveNow() {
    clearTimeout(this.timer); this.timer = null;
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      try { if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file + '.bak'); } catch { /* best effort */ }
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('save failed', e.message); }
  }
  save() { if (!this.timer) this.timer = setTimeout(() => this.saveNow(), 400); }
  get settings() { return this.data.settings; }
  getState(k) { return this.data.state[k]; }
  setState(k, v) { this.data.state[k] = v; this.saveNow(); }
}

module.exports = { Store, DEFAULT_SETTINGS };
