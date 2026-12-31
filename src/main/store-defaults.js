'use strict';
const DEFAULT_SETTINGS = {
  language: 'fa', theme: 'dark', reduceMotion: false,
  mode: 'proxy', core: 'auto', mixedPort: 10808, allowLan: false,
  share: false, sharePort: 10810, shareAuth: false, shareUser: 'paradis', sharePass: '', startHidden: false,
  killSwitch: false, ksAllowLan: true,
  splitMode: 'off', splitApps: [],
  bypassIran: true, bypassLan: true, blockAds: false, blockQuic: false,
  directDomains: [], proxyDomains: [], blockDomains: [],
  remoteDns: 'https://1.1.1.1/dns-query', directDns: 'local',
  ipv6: false, sniffing: true, fragment: false, fragmentLength: '100-200', fragmentDelay: '10-20',
  mux: false, muxConcurrency: 8, fingerprint: '', allowInsecure: false,
  tunStack: 'mixed', tunMtu: 9000, strictRoute: true,
  logLevel: 'warning',
  autoConnect: false, autoStart: false, minimizeToTray: true, autoReconnect: true, autoFailover: true,
  pingMode: 'real', testUrl: 'http://www.gstatic.com/generate_204', subAutoUpdateHours: 12, autoPingOnOpen: false, connLog: true, connNames: false,
};

module.exports = { DEFAULT_SETTINGS };
