'use strict';
const { run, isWin, isAdmin } = require('./winutil');

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const NAME = 'Simorgh';
const TASK = 'Simorgh Autostart';

// Elevated sessions register a "highest privileges" logon task so TUN / kill switch can
// start at boot without a UAC prompt; otherwise a plain per-user Run entry is used.
async function enable(exe) {
  if (!isWin) return { ok: false };
  await disable();
  if (await isAdmin()) {
    const r = await run('schtasks', ['/Create', '/TN', TASK, '/TR', `"${exe}" --hidden`, '/SC', 'ONLOGON', '/RL', 'HIGHEST', '/F'], { timeout: 15000 });
    if (r.code === 0) return { ok: true, kind: 'task' };
  }
  const r = await run('reg', ['add', RUN_KEY, '/v', NAME, '/t', 'REG_SZ', '/d', `"${exe}" --hidden`, '/f'], { timeout: 10000 });
  return { ok: r.code === 0, kind: 'run' };
}
async function disable() {
  if (!isWin) return { ok: true };
  await run('reg', ['delete', RUN_KEY, '/v', NAME, '/f'], { timeout: 10000 });
  await run('schtasks', ['/Delete', '/TN', TASK, '/F'], { timeout: 10000 });
  return { ok: true };
}
module.exports = { enable, disable };
