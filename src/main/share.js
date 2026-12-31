'use strict';
// Sharing the tunnel with other devices on the same network (TV, console, phone):
// a second local proxy door that listens on every interface, optionally behind a user name and password.
const os = require('os');
const crypto = require('crypto');
const { run, ps, psq, isWin, isAdmin } = require('./winutil');

const RULE = 'Paradis Share';

/** Addresses other devices can reach this computer at, the most likely one first. */
function lanAddresses(ifaces) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces || os.networkInterfaces())) for (const a of list || []) {
    if (a.family !== 'IPv4' && a.family !== 4) continue;
    if (a.internal || /^169\.254\./.test(a.address) || /^127\./.test(a.address)) continue;
    // our own tunnel adapter is not a way in
    if (/^172\.(19|18)\.0\.1$/.test(a.address) || /simorgh|paradis|wintun|utun|tun\d/i.test(name)) continue;
    out.push({ name, address: a.address });
  }
  const rank = (ip) => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return out.sort((x, y) => rank(x.address) - rank(y.address));
}

/** A password that is easy to type on a TV remote: lower-case letters and digits without look-alikes. */
function newPassword(n = 8) {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const b = crypto.randomBytes(n); let s = '';
  for (let i = 0; i < n; i++) s += abc[b[i] % abc.length];
  return s;
}

/** A link other proxy apps (and Paradis on a phone) can import by scanning. */
function link(host, port, user, pass, name) {
  const auth = user ? Buffer.from(`${user}:${pass || ''}`).toString('base64').replace(/=+$/, '') + '@' : '';
  return `socks://${auth}${host}:${port}#${encodeURIComponent(name || 'Paradis')}`;
}

/** The part of the settings the config generators need: null when sharing is off. */
function option(s, port) {
  if (!s || !s.share) return null;
  const o = { port: port || Number(s.sharePort) || 10810 };
  if (s.shareAuth && s.sharePass) { o.user = String(s.shareUser || 'paradis'); o.pass = String(s.sharePass); }
  return o;
}

// ---- Windows firewall: incoming connections need a rule, or other devices get no answer
async function fwStatus(port) {
  if (!isWin) return { needed: false, ok: true };
  const r = await run('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=' + RULE], { timeout: 10000 });
  const ports = [...String(r.out || '').matchAll(/LocalPort:\s*(\d+)/gi)].map((m) => Number(m[1]));
  return { needed: true, ok: r.code === 0 && ports.includes(Number(port)) };
}
function fwCommands(port) {
  return [
    ['advfirewall', 'firewall', 'delete', 'rule', 'name=' + RULE],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=' + RULE, 'dir=in', 'action=allow', 'protocol=TCP', 'localport=' + Number(port), 'profile=private,domain,public'],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=' + RULE, 'dir=in', 'action=allow', 'protocol=UDP', 'localport=' + Number(port), 'profile=private,domain,public'],
  ];
}
/** Adds the rule; without rights this shows the Windows consent prompt. */
async function fwAllow(port) {
  if (!isWin) return { ok: true };
  if (await isAdmin()) {
    for (const c of fwCommands(port)) await run('netsh', c, { timeout: 10000 });
  } else {
    const q = (a) => (/\s/.test(a) ? `"${a}"` : a);
    const line = fwCommands(port).map((c) => 'netsh ' + c.map(q).join(' ')).join(' & ');
    const r = await ps(`try { Start-Process -FilePath cmd.exe -ArgumentList ${psq('/c ' + line)} -Verb RunAs -WindowStyle Hidden -Wait -ErrorAction Stop; exit 0 } catch { exit 5 }`, { timeout: 120000 });
    if (r.code !== 0) return { ok: false, cancelled: true };
  }
  return { ok: (await fwStatus(port)).ok };
}
async function fwRemove() {
  if (!isWin) return { ok: true };
  if (!(await fwStatus(0)).needed) return { ok: true };
  if (await isAdmin()) await run('netsh', ['advfirewall', 'firewall', 'delete', 'rule', 'name=' + RULE], { timeout: 10000 });
  return { ok: true };
}

module.exports = { lanAddresses, newPassword, link, option, fwStatus, fwAllow, fwRemove, RULE };
