'use strict';
// Which sites are being used right now, and by which route. sing-box is asked for its open connections only
// while the page is open; Xray has no such list, so its access lines (which it prints anyway) are read instead.
// Connections to the same place by the same route are one row.
const MAX = 300;
const CORES = /^(xray|sing-box)(\.exe)?$/i;

/** One Xray access line -> { host, port, net, route } or null when it is not an app's connection. */
function parseAccess(line) {
  const m = / accepted (\S+) \[(\S+) (?:->|>>|==) (\S+)\]/.exec(line);
  if (!m || m[2] !== 'mixed-in' || !['proxy', 'direct', 'block'].includes(m[3])) return null;
  let to = m[1]; let net = 'tcp'; let def = 0;
  const a = /^(tcp|udp):(.*)$/.exec(to); if (a) { net = a[1]; to = a[2]; } else if (/^http:\/\//i.test(to)) { to = to.slice(7); def = 80; } else if (/^https:\/\//i.test(to)) { to = to.slice(8); def = 443; } else to = to.replace(/^\/\//, '');
  to = to.split('/')[0];
  const b = /^(.*):(\d+)$/.exec(to); const port = b ? parseInt(b[2], 10) : def; const host = (b ? b[1] : to).replace(/^\[|\]$/g, '').toLowerCase();
  return host && port && port !== 53 ? { host, port, net, route: m[3] } : null;
}

class ConnLog {
  constructor() { this.reset(); }
  reset() { this.rows = new Map(); this.ids = new Map(); this.routes = new Map(); }
  touch(c, now) {
    const key = c.host + ':' + c.port + '|' + c.route + '|' + (c.proc || '');
    let r = this.rows.get(key);
    if (r) this.rows.delete(key); else r = { host: c.host, port: c.port, net: c.net, route: c.route, proc: c.proc || '', n: 0, live: 0, up: 0, down: 0, last: 0 };
    r.last = now; this.rows.set(key, r); // newest at the end
    if (this.rows.size > MAX) this.rows.delete(this.rows.keys().next().value);
    return r;
  }
  /** @param joined the TUN process reports the same connection with more detail, so only the route is needed */
  access(line, joined, now = Date.now()) {
    if (!line.includes(' accepted ')) return;
    const c = parseAccess(line); if (!c) return;
    if (joined) { const k = c.host + ':' + c.port; this.routes.delete(k); this.routes.set(k, c.route); if (this.routes.size > 1000) this.routes.delete(this.routes.keys().next().value); return; }
    this.touch(c, now).n++;
  }
  /** Takes sing-box's /connections answer. */
  live(json, now = Date.now()) {
    for (const r of this.rows.values()) r.live = 0;
    const seen = new Set();
    for (const c of (json && json.connections) || []) {
      const m = c.metadata || {}; const port = parseInt(m.destinationPort, 10) || 0;
      if (/direct-in$/.test(m.type || '') || port === 53) continue;
      const proc = String(m.processPath || '').split(/[\\/]/).pop().replace(/ \(.*\)$/, ''); if (CORES.test(proc)) continue;
      const host = String(m.host || m.destinationIP || '').toLowerCase(); if (!host) continue;
      seen.add(c.id);
      let route = (c.chains || []).includes('direct') ? 'direct' : 'proxy';
      if (route === 'proxy') route = this.routes.get(m.destinationIP + ':' + port) || this.routes.get(host + ':' + port) || route;
      const old = this.ids.get(c.id); const r = this.touch({ host, port, net: m.network || 'tcp', route, proc }, now);
      if (!old) r.n++;
      r.live++; r.up += Math.max(0, (c.upload || 0) - (old ? old.up : 0)); r.down += Math.max(0, (c.download || 0) - (old ? old.down : 0));
      this.ids.set(c.id, { up: c.upload || 0, down: c.download || 0 });
    }
    for (const id of this.ids.keys()) if (!seen.has(id)) this.ids.delete(id);
  }
  list() { return [...this.rows.values()].reverse(); }
}

module.exports = { ConnLog, parseAccess };
