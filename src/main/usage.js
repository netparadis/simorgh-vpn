'use strict';
// Traffic usage history: per day, per hour (recent days) and per config.
const fs = require('fs');
const path = require('path');

const p2 = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const hourKey = (d) => `${dayKey(d)}T${p2(d.getHours())}`;

class Usage {
  constructor(dir) {
    this.file = path.join(dir, 'usage.json');
    this.data = { days: {}, hours: {}, profiles: {} };
    this.timer = null; this.dirty = false;
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (j && typeof j === 'object') this.data = { days: j.days || {}, hours: j.hours || {}, profiles: j.profiles || {} };
    } catch { /* first run */ }
  }

  /** @param profile {id,name,country}  bytes are deltas, secs is connected time */
  add(profile, up, down, secs, now = new Date()) {
    if (!profile || (!up && !down && !secs)) return;
    const dk = dayKey(now); const hk = hourKey(now); const id = profile.id;
    const day = this.data.days[dk] || (this.data.days[dk] = { up: 0, down: 0, secs: 0, by: {} });
    day.up += up; day.down += down; day.secs += secs;
    const b = day.by[id] || (day.by[id] = { up: 0, down: 0, secs: 0 });
    b.up += up; b.down += down; b.secs += secs;
    const h = this.data.hours[hk] || (this.data.hours[hk] = { up: 0, down: 0 });
    h.up += up; h.down += down;
    const pr = this.data.profiles[id] || (this.data.profiles[id] = { up: 0, down: 0, secs: 0, sessions: 0, first: now.getTime() });
    pr.up += up; pr.down += down; pr.secs += secs; pr.last = now.getTime();
    pr.name = profile.name; pr.country = profile.country || pr.country || null;
    this.dirty = true;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 15000);
  }

  /** Bytes used today (upload + download). */
  today(now = new Date()) { const d = this.data.days[dayKey(now)]; return d ? d.up + d.down : 0; }

  session(profile) {
    if (!profile) return;
    const pr = this.data.profiles[profile.id] || (this.data.profiles[profile.id] = { up: 0, down: 0, secs: 0, sessions: 0, first: Date.now() });
    pr.sessions = (pr.sessions || 0) + 1; pr.name = profile.name; pr.country = profile.country || pr.country || null; pr.last = Date.now();
    this.dirty = true; this.flush();
  }

  prune(now = new Date()) {
    const dayLimit = dayKey(new Date(now.getTime() - 400 * 86400000));
    for (const k of Object.keys(this.data.days)) if (k < dayLimit) delete this.data.days[k];
    const hourLimit = hourKey(new Date(now.getTime() - 3 * 86400000));
    for (const k of Object.keys(this.data.hours)) if (k < hourLimit) delete this.data.hours[k];
  }

  flush() {
    clearTimeout(this.timer); this.timer = null;
    if (!this.dirty) return;
    this.dirty = false; this.prune();
    try { const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.data)); fs.renameSync(tmp, this.file); } catch { /* disk full / read-only: keep in memory */ }
  }

  reset() { this.data = { days: {}, hours: {}, profiles: {} }; this.dirty = true; this.flush(); }

  csv() {
    const rows = ['date,download_bytes,upload_bytes,connected_seconds'];
    for (const k of Object.keys(this.data.days).sort()) { const d = this.data.days[k]; rows.push(`${k},${Math.round(d.down)},${Math.round(d.up)},${Math.round(d.secs)}`); }
    rows.push('', 'config,download_bytes,upload_bytes,connected_seconds,sessions');
    for (const pr of Object.values(this.data.profiles).sort((a, b) => (b.up + b.down) - (a.up + a.down))) rows.push(`"${String(pr.name || '').replace(/"/g, '""')}",${Math.round(pr.down)},${Math.round(pr.up)},${Math.round(pr.secs)},${pr.sessions || 0}`);
    return '\uFEFF' + rows.join('\r\n') + '\r\n';
  }
}

module.exports = { Usage, dayKey, hourKey };
