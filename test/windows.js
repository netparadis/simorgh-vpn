'use strict';
// Windows-only integration test (needs an elevated shell): system proxy, TUN mode with
// both cores, split tunneling and the firewall kill switch — against a local Xray server.
const fs = require('fs');
const os = require('os');
const path = require('path');
const dns = require('dns').promises;
const cp = require('child_process');

if (process.platform !== 'win32') { console.log('windows test skipped on ' + process.platform); process.exit(0); }
const root = path.join(__dirname, '..');
const coresDir = process.env.SIMORGH_CORES || path.join(root, 'cores');
const { parseLink } = require('../src/main/parser');
const { Engine, TUN_NAME } = require('../src/main/engine');
const nu = require('../src/main/netutil');
const sysproxy = require('../src/main/sysproxy');
const killswitch = require('../src/main/killswitch');
const netinfo = require('../src/main/netinfo');
const { ps, isAdmin } = require('../src/main/winutil');

const U = '8f3a1b2c-1111-4222-8333-444455556666';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simorgh-win-'));
const URL204 = 'http://www.gstatic.com/generate_204';
let pass = 0; let fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + name + (extra ? '  ' + extra : '')); } else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); } return cond; };
const tryReq = async (url, opts) => { try { return await nu.request(url, Object.assign({ timeout: 8000 }, opts)); } catch (e) { return { status: 0, error: e.message }; } };
const adapterExists = async (name) => (await ps(`if (Get-NetAdapter -Name '${name || TUN_NAME}' -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }`)).code === 0;

async function main() {
  const admin = await isAdmin();
  console.log('administrator:', admin);
  const [SP] = await nu.getFreePorts(1);
  fs.writeFileSync(path.join(tmp, 'server.json'), JSON.stringify({ log: { loglevel: 'info' }, inbounds: [{ listen: '127.0.0.1', port: SP, protocol: 'vless', settings: { clients: [{ id: U }], decryption: 'none' }, streamSettings: { network: 'ws', wsSettings: { path: '/ws' } } }], outbounds: [{ protocol: 'freedom' }] }));
  const server = cp.spawn(path.join(coresDir, 'xray.exe'), ['run', '-c', path.join(tmp, 'server.json')], { cwd: coresDir, env: Object.assign({}, process.env, { XRAY_LOCATION_ASSET: coresDir }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: false });
  let slog = ''; server.stdout.on('data', (d) => { slog += d; }); server.stderr.on('data', (d) => { slog += d; });
  // the config file is written right after spawn; restart if xray raced us
  await nu.sleep(300);
  let srv = server;
  if (!(await nu.waitForPort(SP, { timeout: 6000, isDead: () => srv.exitCode !== null }))) {
    srv = cp.spawn(path.join(coresDir, 'xray.exe'), ['run', '-c', path.join(tmp, 'server.json')], { cwd: coresDir, env: Object.assign({}, process.env, { XRAY_LOCATION_ASSET: coresDir }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    srv.stdout.on('data', (d) => { slog += d; }); srv.stderr.on('data', (d) => { slog += d; });
    if (!(await nu.waitForPort(SP, { timeout: 10000, isDead: () => srv.exitCode !== null }))) { console.log(slog); throw new Error('local server did not start'); }
  }
  const accepted = () => (slog.match(/ accepted /g) || []).length;
  const profile = parseLink(`vless://${U}@127.0.0.1:${SP}?type=ws&path=%2Fws#local`);
  const settings = { mode: 'proxy', core: 'xray', mixedPort: 0, bypassLan: true, bypassIran: true, blockAds: false, sniffing: true, logLevel: 'warning', autoReconnect: false, remoteDns: 'https://1.1.1.1/dns-query', directDns: 'local', killSwitch: false, ksAllowLan: true, splitMode: 'off', splitApps: [], tunStack: 'mixed', tunMtu: 9000, strictRoute: true };
  const state = {};
  const engine = new Engine({ coresDir, runDir: path.join(tmp, 'run'), appExeName: '' }, () => settings, { get: (k) => state[k], set: (k, v) => { state[k] = v; } });
  // sharing is on for the whole run: the extra door must work in every mode
  Object.assign(settings, { share: true, sharePort: 10810, shareAuth: false });
  const leak = require('../src/main/leak');
  const lan = (require('../src/main/share').lanAddresses()[0] || { address: '127.0.0.1' }).address;
  const viaShare = (port) => new Promise((resolve) => { const rq = require('http').get({ host: lan, port, path: URL204, agent: false, timeout: 8000 }, (r) => { r.resume(); resolve(r.statusCode); }); rq.on('timeout', () => rq.destroy(new Error('timeout'))); rq.on('error', (e) => resolve(e.message)); });
  // Iranian destinations must stay out of the tunnel, asked by address or by a name that is hosted there
  const IR = '79.175.185.115'; const IRNAME = IR + '.sslip.io';
  const irResolvable = await require('dns').promises.resolve4(IRNAME).then((a) => a.includes(IR), () => false);
  const sawIran = (from) => slog.slice(from).split('\n').filter((l) => / accepted /.test(l) && l.includes(IR)).length;
  const dump = () => console.log(engine.logs.slice(-14).map((l) => '       ' + l.text).join('\n'));

  try {
    // ---- A. system proxy
    const before = await sysproxy.get();
    const s1 = await sysproxy.set(23456); const now = await sysproxy.get();
    ok('system proxy set', s1.ok && now.enable === 1 && now.server === '127.0.0.1:23456', JSON.stringify(now));
    await sysproxy.restore(s1.prev); const after = await sysproxy.get();
    ok('system proxy restore', after.enable === before.enable && (after.server || '') === (before.enable ? before.server : ''), JSON.stringify(after));

    // ---- A2. start with the computer: the entry must survive spaces, Persian letters and '&' in the path,
    //          really start the program, and repair itself when the app is moved
    {
      const autostart = require('../src/main/autostart');
      const names = { name: 'ParadisCiTest', task: 'Paradis CI Autostart' };
      const mk = (sub) => { const d = path.join(tmp, sub); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, 'Paradis Test.cmd'); fs.writeFileSync(f, '@echo off\r\necho started %1> "%~dp0started.txt"\r\n'); return { dir: d, exe: f, mark: path.join(d, 'started.txt') }; };
      const one = mk('برنامه های من & co'); const two = mk('moved here');
      const started = async (x) => { for (let i = 0; i < 40; i++) { if (fs.existsSync(x.mark)) return fs.readFileSync(x.mark, 'utf8').trim(); await nu.sleep(250); } return ''; };
      await autostart.disable(names);
      if (admin) {
        const e1 = await autostart.enable(one.exe, names); const c1 = await autostart.current(names);
        ok('autostart: logon task registered', e1.ok && e1.kind === 'task' && !!c1.task && c1.task.exe === one.exe && c1.task.args === '--autostart' && !c1.run, JSON.stringify([e1, c1]));
        const xml = await ps(`[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Export-ScheduledTask -TaskName '${names.task}')`);
        ok('autostart: task is not held back by battery, time limit or priority', /<DisallowStartIfOnBatteries>false</.test(xml.out) && /<ExecutionTimeLimit>PT0S</.test(xml.out) && /<Priority>4</.test(xml.out) && /<RunLevel>HighestAvailable</.test(xml.out) && /<LogonTrigger>/.test(xml.out), xml.out.length + ' chars');
        const r1 = cp.spawnSync('schtasks', ['/Run', '/TN', names.task], { encoding: 'utf8' });
        ok('autostart: the task really starts the program', r1.status === 0 && (await started(one)) === 'started --autostart', JSON.stringify([r1.status, await started(one)]));
        const same = await autostart.sync(true, one.exe, names);
        ok('autostart: nothing to repair when the entry is right', same.ok && same.changed === false && same.kind === 'task', JSON.stringify(same));
        const moved = await autostart.sync(true, two.exe, names); const c2 = await autostart.current(names);
        ok('autostart: repaired after the app was moved', moved.ok && moved.changed === true && c2.task && c2.task.exe === two.exe, JSON.stringify([moved, c2]));
        cp.spawnSync('schtasks', ['/Run', '/TN', names.task]);
        ok('autostart: the repaired task starts the new copy', (await started(two)) === 'started --autostart');
        await autostart.disable(names);
      }
      // the plain per-user entry (what a session without administrator rights gets)
      const e2 = await autostart.enable(one.exe, Object.assign({ forceRun: true }, names)); const c3 = await autostart.current(names);
      ok('autostart: Run entry registered', e2.ok && e2.kind === 'run' && !!c3.run && c3.run.exe === one.exe && c3.run.args === '--autostart', JSON.stringify([e2, c3]));
      try { fs.unlinkSync(one.mark); } catch { /* none */ }
      const val = (await ps(`[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-ItemPropertyValue -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name '${names.name}'`)).out.trim();
      // Windows starts Run entries by handing the stored line to the shell, exactly like this
      cp.spawnSync('cmd.exe', ['/d', '/s', '/c', '"' + val + '"'], { windowsVerbatimArguments: true, windowsHide: true });
      ok('autostart: the Run entry really starts the program', (await started(one)) === 'started --autostart', val);
      // an entry written by an older version (other flag) counts as out of date
      cp.spawnSync('reg', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', names.name, '/t', 'REG_SZ', '/d', `"${one.exe}" --hidden`, '/f']);
      const old = await autostart.sync(true, one.exe, names); const c4 = await autostart.current(names);
      ok('autostart: an entry from an older version is rewritten', old.changed === true && ((c4.task && c4.task.args === '--autostart') || (c4.run && c4.run.args === '--autostart')), JSON.stringify([old, c4]));
      const off = await autostart.sync(false, one.exe, names); const c5 = await autostart.current(names);
      ok('autostart: switched off removes every entry', off.ok && !c5.run && !c5.task, JSON.stringify(c5));
    }

    // ---- A3. sharing: the firewall rule that lets other devices in
    if (admin) {
      const share = require('../src/main/share');
      const f0 = await share.fwStatus(45678);
      const f1 = await share.fwAllow(45678); const f2 = await share.fwStatus(45678); const f3 = await share.fwStatus(45679);
      await share.fwRemove(); const f4 = await share.fwStatus(45678);
      ok('sharing: firewall rule added, checked by port, removed', !f0.ok && f1.ok && f2.ok && !f3.ok && !f4.ok, JSON.stringify([f0, f1, f2, f3, f4]));
    }

    // ---- B. proxy mode through the engine
    for (const core of ['xray', 'singbox']) {
      settings.mode = 'proxy'; settings.core = core;
      try {
        const st = await engine.connect(profile);
        const reg = await sysproxy.get();
        ok(`proxy mode [${core}] registry`, reg.enable === 1 && reg.server === '127.0.0.1:' + st.port, reg.server);
        const r = await tryReq(URL204, { proxyPort: st.port });
        ok(`proxy mode [${core}] request`, r.status === 204, 'status ' + r.status + ' ' + (r.ms || r.error));
        const h = await tryReq('https://www.cloudflare.com/cdn-cgi/trace', { proxyPort: st.port });
        ok(`proxy mode [${core}] https`, h.status === 200, 'status ' + h.status);
        if (core === 'xray') { const info = await netinfo.ipInfo(st.port); ok('exit IP lookup', !!(info && info.ip), info ? `${info.countryCode} ${info.isp}` : 'null'); }
        const sh = await viaShare(st.sharePort);
        ok(`proxy mode [${core}] shared door on ${lan}:${st.sharePort}`, st.sharePort > 0 && sh === 204, 'status ' + sh);
        {
          const m = slog.length;
          await tryReq(`http://${IR}/`, { proxyPort: st.port, timeout: 4000 }); if (irResolvable) await tryReq(`http://${IRNAME}/`, { proxyPort: st.port, timeout: 4000 });
          // the way a browser does it: a separate program that follows the system proxy
          cp.spawnSync('powershell', ['-NoProfile', '-Command', `try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 4 -Uri 'http://${irResolvable ? IRNAME : IR}/' | Out-Null } catch {}`], { windowsHide: true });
          const a2 = accepted(); await tryReq(URL204, { proxyPort: st.port }); await nu.sleep(500);
          ok(`proxy mode [${core}] Iranian destinations go direct (by address${irResolvable ? ' and by name' : ', name not resolvable here'})`, sawIran(m) === 0 && accepted() > a2, `seen by the server: ${sawIran(m)}`);
        }
        // leak test on the road ordinary programs take: a separate process that follows the system proxy
        const a0 = accepted(); let lk = await leak.run({ connected: true, mode: 'proxy', port: st.port, directPort: engine.directPort });
        if (!lk.dns.servers.length) lk = await leak.run({ connected: true, mode: 'proxy', port: st.port, directPort: engine.directPort });
        await nu.sleep(400);
        ok(`proxy mode [${core}] leak test runs through the system`, lk.road === 'system' && !!lk.ip.seen && lk.dns.servers.length > 0 && accepted() > a0, JSON.stringify({ road: lk.road, ip: lk.ip, v6: lk.v6.state, dns: lk.dns, accepted: accepted() - a0 }));
      } catch (e) { ok(`proxy mode [${core}] connect`, false, (e.detail || e.message)); dump(); }
      await engine.disconnect();
      const reg2 = await sysproxy.get();
      ok(`proxy mode [${core}] cleanup`, reg2.enable === before.enable, JSON.stringify(reg2));
    }

    if (!admin) { console.log('  (not elevated: skipping TUN / kill switch tests)'); return; }

    // ---- C. TUN mode with both cores
    for (const core of ['xray', 'singbox']) {
      settings.mode = 'tun'; settings.core = core;
      try {
        const a0 = accepted();
        const st = await engine.connect(profile);
        ok(`tun [${core}] connected`, st.state === 'connected');
        ok(`tun [${core}] adapter`, await adapterExists(engine.tunName));
        let r = null; for (let i = 0; i < 4; i++) { r = await tryReq(URL204); if (r.status === 204) break; await nu.sleep(1500); }
        ok(`tun [${core}] direct request via tunnel`, r.status === 204, 'status ' + r.status + ' ' + (r.ms || r.error));
        const h = await tryReq('https://www.cloudflare.com/cdn-cgi/trace');
        ok(`tun [${core}] dns + https`, h.status === 200, 'status ' + h.status + ' ' + (h.error || ''));
        await nu.sleep(500);
        ok(`tun [${core}] traffic reached the server`, accepted() > a0, `accepted +${accepted() - a0}`);
        const sh = await viaShare(st.sharePort);
        ok(`tun [${core}] shared door on ${lan}:${st.sharePort}`, st.sharePort > 0 && sh === 204, 'status ' + sh);
        {
          const m = slog.length;
          for (const h of irResolvable ? [IR, IRNAME] : [IR]) cp.spawnSync('curl.exe', ['-s', '-o', 'NUL', '--max-time', '4', `http://${h}/`], { windowsHide: true });
          await tryReq(`http://${IR}/`, { proxyPort: st.port, timeout: 4000 }); if (irResolvable) await tryReq(`http://${IRNAME}/`, { proxyPort: st.port, timeout: 4000 });
          await nu.sleep(500);
          ok(`tun [${core}] Iranian destinations go direct (every program, and the local port)`, sawIran(m) === 0, `seen by the server: ${sawIran(m)}`);
        }
        const a1 = accepted(); let lk = await leak.run({ connected: true, mode: 'tun', port: st.port, directPort: engine.directPort });
        if (!lk.dns.servers.length) lk = await leak.run({ connected: true, mode: 'tun', port: st.port, directPort: engine.directPort });
        await nu.sleep(400);
        ok(`tun [${core}] leak test runs through the tunnel`, lk.road === 'system' && !!lk.ip.seen && lk.dns.servers.length > 0 && accepted() > a1, JSON.stringify({ ip: lk.ip, v6: lk.v6.state, dns: lk.dns, accepted: accepted() - a1 }));
        if (r.status !== 204) dump();
      } catch (e) { ok(`tun [${core}] connect`, false, (e.detail || e.message)); dump(); }
      await engine.disconnect();
      await nu.sleep(1500);
      const r2 = await tryReq(URL204);
      ok(`tun [${core}] network restored after disconnect`, r2.status === 204, 'status ' + r2.status);
    }

    // ---- C0. another adapter already owns the classic 172.19.0.1 tunnel address (as other VPN clients leave behind)
    let other = null;
    try {
      // "another VPN client": a separate sing-box holding 172.19.0.1/30 on its own adapter (no routes)
      fs.writeFileSync(path.join(tmp, 'other.json'), JSON.stringify({ log: { level: 'info' }, inbounds: [{ type: 'tun', tag: 'tun-in', interface_name: 'other-vpn', address: ['172.19.0.1/30'], auto_route: false, stack: 'gvisor' }], outbounds: [{ type: 'direct', tag: 'direct' }] }));
      other = cp.spawn(path.join(coresDir, 'sing-box.exe'), ['run', '-c', path.join(tmp, 'other.json'), '-D', tmp], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let olog = ''; other.stdout.on('data', (d) => { olog += d; }); other.stderr.on('data', (d) => { olog += d; });
      for (let i = 0; i < 60 && !/sing-box started/.test(olog) && other.exitCode === null; i++) await nu.sleep(500);
      const add = { code: /sing-box started/.test(olog) ? 0 : 1 };
      if (add.code) console.log(olog);
      const tunwin = require('../src/main/tunwin');
      const used = await tunwin.usedAddresses();
      ok('address conflict: 172.19.0.1 on another adapter is detected', add.code === 0 && used.includes('172.19.0.1'), 'addresses seen: ' + used.join(' '));
      // the old fixed address must reproduce the reported failure...
      process.env.SIMORGH_TEST_TUN_ADDR = '172.19.0.1/30'; settings.mode = 'tun'; settings.core = 'singbox';
      let oldErr = null; try { await engine.connect(profile); } catch (e) { oldErr = e; }
      delete process.env.SIMORGH_TEST_TUN_ADDR;
      ok('address conflict: fixed 172.19.0.1 reproduces "object already exists"', !!oldErr && oldErr.code === 'TUN_FAILED' && /already exists/i.test(oldErr.detail || ''), oldErr ? String(oldErr.detail).split('\n').pop().slice(-90) : 'connected?!');
      ok('address conflict: diagnostics attached to the error', !!(oldErr && oldErr.diagnostics && /172\.19\.0\.1/.test(oldErr.diagnostics)));
      await engine.disconnect().catch(() => {}); await nu.sleep(800);
      // ...and the automatic address selection must avoid it
      for (const core of ['xray', 'singbox']) {
        settings.mode = 'tun'; settings.core = core;
        const st = await engine.connect(profile);
        let r = null; for (let i = 0; i < 4; i++) { r = await tryReq(URL204); if (r.status === 204) break; await nu.sleep(1500); }
        ok(`address conflict: TUN [${core}] connects on the first attempt`, st.state === 'connected' && st.attempt === 1 && r.status === 204, `attempt ${st.attempt}, status ${r.status}`);
        await engine.disconnect(); await nu.sleep(1000);
      }
      const diag = await tunwin.diagnose();
      ok('diagnostics report', /--- adapters/.test(diag) && /172\.19\.0\.1/.test(diag), diag.length + ' chars');
    } catch (e) { ok('address conflict', false, e.detail || e.message); dump(); }
    await engine.disconnect().catch(() => {});
    if (other) { try { other.kill(); } catch { /* gone */ } }
    await nu.sleep(800);

    // ---- C2. recovery: first TUN attempt fails, the engine retries with a fresh adapter
    try {
      process.env.SIMORGH_TEST_TUN_FAIL = '1';
      settings.mode = 'tun'; settings.core = 'xray';
      const st = await engine.connect(profile);
      ok('tun retry: connected after a failed first attempt', st.state === 'connected' && st.attempt === 2, 'attempt ' + st.attempt + ', adapter ' + engine.tunName);
      ok('tun retry: fallback adapter exists', engine.tunName !== TUN_NAME && await adapterExists(engine.tunName));
      const r = await tryReq(URL204);
      ok('tun retry: traffic flows', r.status === 204, 'status ' + r.status);
    } catch (e) { ok('tun retry', false, e.detail || e.message); dump(); }
    delete process.env.SIMORGH_TEST_TUN_FAIL;
    await engine.disconnect(); await nu.sleep(1000);

    // ---- C3. driver repair must leave the machine able to connect again
    try {
      const tunwin = require('../src/main/tunwin');
      const rep = await tunwin.repair();
      ok('tun repair: runs', rep.ok, JSON.stringify(rep));
      settings.core = 'singbox';
      const st = await engine.connect(profile);
      const r = await tryReq(URL204);
      ok('tun repair: TUN works after driver reinstall', st.state === 'connected' && r.status === 204, 'status ' + r.status + ', attempt ' + st.attempt);
    } catch (e) { ok('tun repair', false, e.detail || e.message); dump(); }
    await engine.disconnect(); await nu.sleep(1000);

    // ---- C4. switching servers and settings while connected
    try {
      settings.mode = 'proxy'; settings.core = 'auto';
      const p2 = parseLink(`vless://${U}@127.0.0.1:${SP}?type=ws&path=%2Fws#second`);
      await engine.connect(profile);
      const st2 = await engine.connect(p2);
      const r = await tryReq(URL204, { proxyPort: st2.port });
      ok('switch server while connected', st2.state === 'connected' && st2.profileId === p2.id && r.status === 204 && engine.procs.filter((x) => !x.exited).length === 1, 'status ' + r.status);
      settings.mode = 'manual';
      const st3 = await engine.connect(p2);
      const reg = await sysproxy.get();
      const r3 = await tryReq(URL204, { proxyPort: st3.port });
      ok('port-only mode leaves the system proxy untouched', reg.enable === before.enable && r3.status === 204, JSON.stringify(reg.enable));
      settings.mode = 'tun';
      const st4 = await engine.connect(p2);
      const r4 = await tryReq(URL204);
      ok('switch proxy -> TUN while connected', st4.state === 'connected' && r4.status === 204, 'status ' + r4.status);
      settings.mode = 'proxy';
      const st5 = await engine.connect(p2);
      await nu.sleep(800);
      const r5 = await tryReq(URL204, { proxyPort: st5.port }); const r6 = await tryReq(URL204);
      ok('switch TUN -> proxy while connected', r5.status === 204 && r6.status === 204 && !(await adapterExists(engine.tunName || TUN_NAME)), `proxy ${r5.status}, direct ${r6.status}`);
    } catch (e) { ok('switching', false, e.detail || e.message); dump(); }
    await engine.disconnect(); await nu.sleep(800);

    // ---- D. split tunneling: curl.exe bypasses the tunnel, node does not
    try {
      const ips = await dns.resolve4('example.com');
      const hits = () => ips.reduce((n, ip) => n + (slog.split(ip + ':80').length - 1), 0);
      settings.mode = 'tun'; settings.core = 'singbox'; settings.splitMode = 'exclude'; settings.splitApps = [{ name: 'curl.exe' }];
      await engine.connect(profile);
      const h0 = hits();
      const c = cp.spawnSync('curl.exe', ['-s', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '10', '--resolve', `example.com:80:${ips[0]}`, 'http://example.com/'], { encoding: 'utf8' });
      await nu.sleep(700);
      const h1 = hits();
      ok('split tunneling: excluded app works', /^(200|30\d)$/.test((c.stdout || '').trim()), 'http ' + (c.stdout || '').trim());
      ok('split tunneling: excluded app bypassed the tunnel', h1 === h0, `server hits +${h1 - h0}`);
      const viaNode = await new Promise((resolve) => { const req = require('http').get({ host: ips[0], port: 80, path: '/', headers: { Host: 'example.com' }, timeout: 8000 }, (res) => { res.resume(); resolve(res.statusCode); }); req.on('error', () => resolve(0)); req.on('timeout', () => { req.destroy(); resolve(0); }); });
      await nu.sleep(700);
      ok('split tunneling: other apps still use the tunnel', viaNode > 0 && hits() > h1, `http ${viaNode}, server hits +${hits() - h1}`);
    } catch (e) { ok('split tunneling', false, e.detail || e.message); dump(); }
    await engine.disconnect();
    settings.splitMode = 'off'; settings.splitApps = [];
    await nu.sleep(1000);

    // ---- E. kill switch (TUN mode: the CI runner itself keeps working through the tunnel while it is armed)
    const policy0 = await killswitch.readPolicy();
    const watchdog = setTimeout(() => { killswitch.disable(policy0); }, 240000);
    const count = async (what) => parseInt((await ps(what)).out.trim(), 10) || 0;
    const ruleCount = (name) => count(`@(Get-NetFirewallRule -DisplayName '${name}' -ErrorAction SilentlyContinue).Count`);
    const taskCount = () => count(`@(Get-ScheduledTask -TaskName 'Simorgh KillSwitch*' -ErrorAction SilentlyContinue).Count`);
    // a fresh lookup through the Windows DNS client (the cache is cleared first)
    const dnsWorks = async () => (await ps("Clear-DnsClientCache; try { Resolve-DnsName -Name www.gstatic.com -Type A -DnsOnly -ErrorAction Stop | Out-Null; exit 0 } catch { exit 1 }", { timeout: 40000 })).code === 0;
    const online = async () => { let r = null; for (let i = 0; i < 5; i++) { r = await tryReq(URL204); if (r.status === 204) break; await nu.sleep(1500); } return r; };
    const crash = async () => { for (const p of engine.procs) { try { p.child.kill(); } catch { /* gone */ } } await nu.sleep(2500); };
    try {
      // not applied outside TUN mode, and no elevation is asked for there
      settings.mode = 'proxy'; settings.core = 'xray'; settings.killSwitch = true;
      ok('kill switch: proxy mode does not need elevation', (await engine.needsAdmin(settings)) === false && engine.ksWanted(settings) === false);
      let st = await engine.connect(profile);
      ok('kill switch: not armed in proxy mode', st.killSwitch === false && (await ruleCount(killswitch.PREFIX + '*')) === 0 && JSON.stringify(await killswitch.readPolicy()) === JSON.stringify(policy0));
      await engine.disconnect();

      settings.mode = 'tun'; settings.core = 'singbox';
      st = await engine.connect(profile);
      ok('kill switch: armed', st.killSwitch === true && (await killswitch.isActive()));
      const pol = await killswitch.readPolicy();
      ok('kill switch: outbound policy is Block', pol.length > 0 && pol.every((p) => p.out === 'Block'), JSON.stringify(pol));
      ok('kill switch: allow rules created', (await ruleCount(killswitch.PREFIX + '*')) >= 4);
      ok('kill switch: DNS guard rules created', (await ruleCount(killswitch.PREFIX + ' dns*')) >= 2 && engine.ksInfo.dnsGuard, 'rules ' + (await ruleCount(killswitch.PREFIX + ' dns*')) + ' ' + JSON.stringify(engine.ksInfo) + ' ' + engine.logs.filter((l) => /kill switch/.test(l.text)).map((l) => l.text).join(' | '));
      ok('kill switch: restore tasks registered', (await taskCount()) === 2 && engine.ksInfo.tasks, 'tasks ' + (await taskCount()));
      let r = await online();
      ok('kill switch: traffic flows while connected', r.status === 204, 'status ' + r.status + ' ' + (r.error || ''));
      ok('kill switch: names resolve through the tunnel', await dnsWorks());

      // the core crashes: nothing may leave, not even a DNS query
      await crash();
      let blocked = await tryReq(URL204, { timeout: 5000 });
      ok('kill switch: internet blocked after core crash', blocked.status === 0, 'status ' + blocked.status + ' ' + (blocked.error || ''));
      ok('kill switch: DNS blocked after core crash (no leak to the network resolver)', !(await dnsWorks()));
      ok('kill switch: still reported active', engine.getStatus().killSwitch === true && engine.getStatus().state === 'disconnected');

      // reconnecting while everything is blocked must work
      st = await engine.connect(profile);
      r = await online();
      ok('kill switch: reconnect while blocked', st.state === 'connected' && st.killSwitch === true && r.status === 204, st.state + ' status ' + r.status);

      // the app is gone (crash, power cut): the scheduled task alone restores the internet
      await crash();
      blocked = await tryReq(URL204, { timeout: 5000 });
      ok('kill switch: blocked again', blocked.status === 0);
      const t = cp.spawnSync('schtasks.exe', ['/Run', '/TN', killswitch.TASK_RESTORE], { encoding: 'utf8' });
      let gone = false; for (let i = 0; i < 30 && !gone; i++) { await nu.sleep(700); gone = !(await killswitch.isActive()); }
      ok('kill switch: restore task releases it without the app', t.status === 0 && gone, 'schtasks ' + t.status + ' ' + String(t.stderr || t.stdout || '').trim().slice(0, 160));
      ok('kill switch: restore task restored the firewall policy', JSON.stringify(await killswitch.readPolicy()) === JSON.stringify(policy0), JSON.stringify(await killswitch.readPolicy()));
      ok('kill switch: restore task removed itself', (await taskCount()) === 0, 'tasks ' + (await taskCount()));
      r = await online();
      ok('kill switch: internet and DNS back after the task', r.status === 204 && await dnsWorks(), 'status ' + r.status);
      ok('kill switch: the app notices the released state', (await engine.syncKillSwitch()) === false && engine.getStatus().killSwitch === false);

      // Xray core (TUN through sing-box): arm, use, and a normal disconnect releases everything
      settings.core = 'xray';
      st = await engine.connect(profile);
      r = await online();
      ok('kill switch (xray): armed and traffic flows', st.killSwitch === true && r.status === 204 && await dnsWorks(), 'status ' + r.status);
      await engine.disconnect();
      await nu.sleep(1000);
      r = await online();
      ok('kill switch: a normal disconnect restores the internet', r.status === 204 && !(await killswitch.isActive()), 'status ' + r.status);
      ok('kill switch: firewall policy restored', JSON.stringify(await killswitch.readPolicy()) === JSON.stringify(policy0), JSON.stringify(await killswitch.readPolicy()));
      ok('kill switch: rules and tasks removed', (await ruleCount(killswitch.PREFIX + '*')) === 0 && (await taskCount()) === 0);

      // turned off while it holds the network: release (verified against the real firewall)
      settings.core = 'singbox';
      await engine.connect(profile);
      await crash();
      const rel = await engine.releaseKillSwitch();
      ok('kill switch: manual release', rel.ok === true && !(await killswitch.isActive()) && engine.getStatus().killSwitch === false, JSON.stringify(rel));
    } catch (e) { ok('kill switch', false, e.detail || e.message); dump(); } finally {
      clearTimeout(watchdog); settings.killSwitch = false;
      await engine.disconnect().catch(() => {});
      await killswitch.disable(policy0);
    }
  } finally {
    await engine.disconnect().catch(() => {});
    try { srv.kill(); } catch { /* gone */ }
    try { server.kill(); } catch { /* gone */ }
  }
}

main().then(() => { console.log(`\nwindows: ${pass} passed, ${fail} failed`); setTimeout(() => process.exit(fail ? 1 : 0), 300); }, (e) => { console.error(e); setTimeout(() => process.exit(2), 300); });
