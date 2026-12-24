'use strict';
// Small helpers around PowerShell / elevation. Everything is a no-op off Windows.
const cp = require('child_process');
const isWin = process.platform === 'win32';

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    let out = ''; let err = '';
    let child;
    try { child = cp.spawn(cmd, args, Object.assign({ windowsHide: true }, opts)); } catch (e) { resolve({ code: -1, out: '', err: String(e.message || e) }); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, opts.timeout || 30000);
    if (child.stdout) child.stdout.on('data', (d) => { out += d; });
    if (child.stderr) child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: err + String(e.message || e) }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

function ps(script, opts = {}) {
  if (!isWin) return Promise.resolve({ code: 0, out: '', err: '' });
  const full = "$ProgressPreference='SilentlyContinue'\n" + script;
  const enc = Buffer.from(full, 'utf16le').toString('base64');
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], opts);
}
function psq(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }

let adminCache = null;
async function isAdmin() {
  if (adminCache !== null) return adminCache;
  if (!isWin) { adminCache = typeof process.getuid === 'function' && process.getuid() === 0; return adminCache; }
  const r = await run('fltmc.exe', [], { timeout: 8000 });
  adminCache = r.code === 0;
  return adminCache;
}

async function relaunchAsAdmin(exe, args) {
  if (!isWin) return { ok: false, error: 'not supported' };
  const argList = (args || []).length ? ' -ArgumentList ' + args.map(psq).join(',') : '';
  const r = await ps(`try { Start-Process -FilePath ${psq(exe)}${argList} -Verb RunAs -ErrorAction Stop; exit 0 } catch { exit 5 }`, { timeout: 120000 });
  return { ok: r.code === 0, error: r.code === 0 ? '' : 'cancelled' };
}

module.exports = { run, ps, psq, isAdmin, relaunchAsAdmin, isWin };
