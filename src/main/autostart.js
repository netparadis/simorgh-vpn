'use strict';
// Starting with the computer.
//
// Windows: an elevated session registers a logon task ("highest privileges") so TUN / kill switch can
// start at boot without a UAC prompt; otherwise a plain per-user Run entry is used. The task is written
// from XML because the defaults of `schtasks /Create` are wrong for a VPN client: they refuse to start on
// battery, stop the program after three days and run it at low priority.
//
// The entry holds the full path of the executable, and this is a portable app that gets moved and
// replaced: sync() runs at every start and repairs an entry that is missing or points somewhere else.
//
// macOS: a LaunchAgent in ~/Library/LaunchAgents (works for unsigned apps too).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { run, ps, psq, isWin, isAdmin } = require('./winutil');

const isMac = process.platform === 'darwin';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const NAME = 'Simorgh';
const TASK = 'Simorgh Autostart';
const ARG = '--autostart';
const AGENT = 'com.paradis.client';

const xe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const same = (a, b) => path.normalize(String(a || '')).toLowerCase() === path.normalize(String(b || '')).toLowerCase();
const runValue = (exe, arg) => `"${exe}" ${arg}`;
/** `"C:\dir\app.exe" --flag` -> { exe, args } */
function splitCommand(cmd) {
  const m = /^\s*"([^"]+)"\s*(.*)$/.exec(String(cmd || '')) || /^\s*(\S+)\s*(.*)$/.exec(String(cmd || ''));
  return m ? { exe: m[1], args: m[2].trim() } : { exe: '', args: '' };
}

function taskXml(exe, arg, user) {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Paradis</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xe(user)}</UserId><Delay>PT3S</Delay></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${xe(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>4</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xe(exe)}</Command><Arguments>${xe(arg)}</Arguments><WorkingDirectory>${xe(path.dirname(exe))}</WorkingDirectory></Exec></Actions>
</Task>
`;
}

/** What is registered right now: { run: {exe,args}|null, task: {exe,args,enabled}|null } */
async function current(names) {
  const n = Object.assign({ name: NAME, task: TASK }, names);
  if (isMac) {
    try {
      const x = fs.readFileSync(agentFile(n.agent), 'utf8');
      const arr = (/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(x) || [])[1] || '';
      const all = [...arr.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
      return { run: all.length ? { exe: all[0], args: all.slice(1).join(' ') } : null, task: null };
    } catch { return { run: null, task: null }; }
  }
  if (!isWin) return { run: null, task: null };
  // answers are sent as base64 so paths with non-Latin letters survive the console code page
  const r = await ps(`
$o=@{run='';cmd='';args='';enabled=''}
try { $o.run=[string](Get-ItemPropertyValue -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name ${psq(n.name)} -ErrorAction Stop) } catch {}
try { $t=Get-ScheduledTask -TaskName ${psq(n.task)} -ErrorAction Stop; $a=$t.Actions | Select-Object -First 1; $o.cmd=[string]$a.Execute; $o.args=[string]$a.Arguments; $o.enabled=[string]$t.Settings.Enabled } catch {}
$b={ param($s) [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$s)) }
Write-Output ("{0}|{1}|{2}|{3}" -f (& $b $o.run),(& $b $o.cmd),(& $b $o.args),$o.enabled)
`, { timeout: 20000 });
  const line = String(r.out || '').trim().split(/\r?\n/).pop() || '';
  const [a, b, c, en] = line.split('|');
  const d = (x) => Buffer.from(x || '', 'base64').toString('utf8');
  const runCmd = d(a); const cmd = d(b);
  return {
    run: runCmd ? splitCommand(runCmd) : null,
    task: cmd ? { exe: cmd.replace(/^"|"$/g, ''), args: d(c), enabled: !/false/i.test(en || '') } : null,
  };
}

function agentFile(label) { return path.join(os.homedir(), 'Library', 'LaunchAgents', (label || AGENT) + '.plist'); }
function agentPlist(exe, arg, label) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${xe(label || AGENT)}</string>
  <key>ProgramArguments</key><array><string>${xe(exe)}</string><string>${xe(arg)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Interactive</string>
</dict></plist>
`;
}

async function createTask(exe, arg, n) {
  const user = (process.env.USERDOMAIN ? process.env.USERDOMAIN + '\\' : '') + (process.env.USERNAME || os.userInfo().username);
  const file = path.join(os.tmpdir(), `paradis-task-${process.pid}.xml`);
  try {
    fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(taskXml(exe, arg, user), 'utf16le')]));
    const r = await run('schtasks', ['/Create', '/TN', n.task, '/XML', file, '/F'], { timeout: 20000 });
    return r.code === 0;
  } catch { return false; } finally { try { fs.unlinkSync(file); } catch { /* gone */ } }
}

/**
 * Registers the app to start at logon. Returns { ok, kind: 'task' | 'run' | 'agent' }.
 * @param exe full path of the executable
 * @param o { arg, name, task, agent, forceRun } - other names (and forcing the plain entry) are only used by the tests
 */
async function enable(exe, o) {
  const n = Object.assign({ name: NAME, task: TASK, arg: ARG }, o);
  if (isMac) {
    try {
      fs.mkdirSync(path.dirname(agentFile(n.agent)), { recursive: true });
      fs.writeFileSync(agentFile(n.agent), agentPlist(exe, n.arg, n.agent));
      return { ok: true, kind: 'agent' };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  }
  if (!isWin) return { ok: false };
  if (!n.forceRun && await isAdmin()) {
    if (await createTask(exe, n.arg, n)) {
      const st = await current(n);
      if (st.task && same(st.task.exe, exe)) {
        // the task starts the app with full rights; a second, plain start would only race it
        await run('reg', ['delete', RUN_KEY, '/v', n.name, '/f'], { timeout: 10000 });
        return { ok: true, kind: 'task' };
      }
    }
  }
  // a task left by an earlier elevated session may point at an old copy: remove it if Windows lets us
  await run('schtasks', ['/Delete', '/TN', n.task, '/F'], { timeout: 10000 });
  const r = await run('reg', ['add', RUN_KEY, '/v', n.name, '/t', 'REG_SZ', '/d', runValue(exe, n.arg), '/f'], { timeout: 10000 });
  return { ok: r.code === 0, kind: 'run' };
}

async function disable(o) {
  const n = Object.assign({ name: NAME, task: TASK }, o);
  if (isMac) { try { fs.unlinkSync(agentFile(n.agent)); } catch { /* not there */ } return { ok: true }; }
  if (!isWin) return { ok: true };
  await run('reg', ['delete', RUN_KEY, '/v', n.name, '/f'], { timeout: 10000 });
  await run('schtasks', ['/Delete', '/TN', n.task, '/F'], { timeout: 10000 });
  return { ok: true };
}

const good = (e, exe, arg) => !!e && same(e.exe, exe) && String(e.args || '').trim() === arg && e.enabled !== false;

/**
 * Called at every start: makes what is registered match the setting and the place the app runs from now.
 * Returns { ok, changed, kind }.
 */
async function sync(want, exe, o) {
  const n = Object.assign({ name: NAME, task: TASK, arg: ARG }, o);
  if (!isWin && !isMac) return { ok: false, changed: false };
  const st = await current(n);
  if (!want) {
    if (st.run || st.task) { await disable(n); return { ok: true, changed: true, kind: 'none' }; }
    return { ok: true, changed: false, kind: 'none' };
  }
  const taskOk = good(st.task, exe, n.arg); const runOk = good(st.run, exe, n.arg);
  if (isMac) { if (runOk) return { ok: true, changed: false, kind: 'agent' }; return Object.assign({ changed: true }, await enable(exe, n)); }
  const admin = await isAdmin();
  // elevated: the task is the better entry, make sure it is the one in place
  if (admin) { if (taskOk && !st.run) return { ok: true, changed: false, kind: 'task' }; return Object.assign({ changed: true }, await enable(exe, n)); }
  // not elevated: a task made earlier cannot be rewritten from here, a Run entry can
  if (taskOk) return { ok: true, changed: false, kind: 'task' };
  if (runOk) return { ok: true, changed: false, kind: 'run' };
  return Object.assign({ changed: true }, await enable(exe, n));
}

module.exports = { enable, disable, sync, current, taskXml, agentPlist, splitCommand, ARG };
