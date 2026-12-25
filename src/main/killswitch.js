'use strict';
// Kill switch for TUN mode, built on Windows Defender Firewall:
//  - the default outbound policy becomes Block, with allow rules for the proxy cores, the TUN
//    adapter, DHCP and (optionally) the local network. If the tunnel goes away nothing can leave.
//  - the Windows DNS client is blocked on every adapter except the tunnel, so no name lookup can
//    reach the ISP's resolver, neither around a running tunnel nor after it dropped.
//  - two scheduled tasks hold the exact "undo" script. One runs on demand, so the internet can be
//    restored later without administrator rights; the other runs at logon, so a reboot or a crash
//    can never leave the computer cut off.
const { ps, psq, isWin, isAdmin, run } = require('./winutil');

const PREFIX = 'Simorgh KS';
const TASK_RESTORE = 'Simorgh KillSwitch Restore';
const TASK_LOGON = 'Simorgh KillSwitch Logon';
const LAN = "'10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','169.254.0.0/16','224.0.0.0/4','255.255.255.255','fe80::/10','ff00::/8'";
// adapters that are tunnels themselves and must not count as "the physical network"
const VIRTUAL = 'Wintun|sing-tun|WireGuard|TAP-Windows|OpenVPN|Loopback|simorgh';

const encode = (script) => Buffer.from(script, 'utf16le').toString('base64');

async function readPolicy() {
  if (!isWin) return [];
  const r = await ps("Get-NetFirewallProfile | ForEach-Object { @{name=[string]$_.Name; enabled=[string]$_.Enabled; out=[string]$_.DefaultOutboundAction} } | ConvertTo-Json -Compress");
  try { const j = JSON.parse(r.out.trim()); return Array.isArray(j) ? j : [j]; } catch { return []; }
}

/** True while our firewall rules exist, i.e. the kill switch really is armed. Needs no elevation. */
async function isActive() {
  if (!isWin) return false;
  const r = await ps(`@(Get-NetFirewallRule -DisplayName '${PREFIX}*' -ErrorAction SilentlyContinue).Count`, { timeout: 30000 });
  return parseInt(String(r.out).trim(), 10) > 0;
}

/**
 * IPv4 DNS server of the physical network (not of a tunnel). The cores query it themselves for
 * "direct" names, which lets the Windows DNS client be blocked outside the tunnel.
 */
async function systemDns() {
  if (!isWin) return null;
  const r = await ps(`$up = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and $_.InterfaceDescription -notmatch '${VIRTUAL}' -and $_.Name -notmatch '^simorgh' })
foreach ($a in $up) { foreach ($x in @((Get-DnsClientServerAddress -InterfaceIndex $a.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).ServerAddresses)) { if ($x -and $x -notmatch '^(127\\.|0\\.)') { Write-Output $x; exit 0 } } }`, { timeout: 30000 });
  const ip = String(r.out || '').trim().split(/\r?\n/)[0].trim();
  return /^\d+\.\d+\.\d+\.\d+$/.test(ip) ? ip : null;
}

/** PowerShell that undoes everything: rules, firewall policy, and the scheduled tasks themselves. */
function restoreScript(prev, opts = {}) {
  let s = '';
  // at logon the tunnel may already be up again (auto-start + auto-connect): then leave it alone
  if (opts.skipIfRunning) s += "if (Get-Process -Name xray,sing-box -ErrorAction SilentlyContinue) { exit 0 }\n";
  s += `Get-NetFirewallRule -DisplayName '${PREFIX}*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue\n`;
  const list = Array.isArray(prev) && prev.length ? prev : [{ name: 'Domain' }, { name: 'Private' }, { name: 'Public' }];
  for (const p of list) {
    if (!/^(Domain|Private|Public)$/.test(p.name || '')) continue;
    const out = /^(Block|NotConfigured)$/.test(p.out || '') ? p.out : 'Allow';
    const en = /^(False|0)$/i.test(p.enabled || '') ? 'False' : 'True';
    s += `Set-NetFirewallProfile -Name ${p.name} -DefaultOutboundAction ${out} -Enabled ${en}\n`;
  }
  s += `Unregister-ScheduledTask -TaskName ${psq(TASK_RESTORE)} -Confirm:$false -ErrorAction SilentlyContinue\n`;
  s += `Unregister-ScheduledTask -TaskName ${psq(TASK_LOGON)} -Confirm:$false -ErrorAction SilentlyContinue\n`;
  return s;
}

/** Registers the two "undo" tasks. Their script is stored inside the task, not in a file anyone could edit. */
function tasksScript(prev) {
  const arg = (script) => psq('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand ' + encode("$ProgressPreference='SilentlyContinue'\n" + script));
  return `$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName ${psq(TASK_RESTORE)} -Force -Principal $principal -Settings $settings -Action (New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ${arg(restoreScript(prev))}) | Out-Null
Register-ScheduledTask -TaskName ${psq(TASK_LOGON)} -Force -Principal $principal -Settings $settings -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $user) -Action (New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ${arg(restoreScript(prev, { skipIfRunning: true }))}) | Out-Null
`;
}

/**
 * @param o { programs: string[], tunAlias: string, allowLan: boolean, blockDns: boolean }
 * @returns { ok, prev, error, dnsGuard, tasks }
 */
async function enable(o) {
  if (!isWin) return { ok: true, prev: [], dnsGuard: false, tasks: false };
  const stale = await isActive();
  let prev = await readPolicy();
  // if our own rules are still there, a "Block" policy is our own leftover, not the user's setting
  if (stale) prev = prev.map((p) => Object.assign({}, p, { out: 'Allow' }));
  if (o.prev && o.prev.length) prev = o.prev;
  let s = "$ErrorActionPreference='Stop'\n";
  s += `Get-NetFirewallRule -DisplayName '${PREFIX}*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue\n`;
  let i = 0;
  for (const p of o.programs || []) {
    s += `New-NetFirewallRule -DisplayName '${PREFIX} core ${++i}' -Direction Outbound -Action Allow -Program ${psq(p)} -Profile Any | Out-Null\n`;
  }
  s += `New-NetFirewallRule -DisplayName '${PREFIX} dhcp' -Direction Outbound -Action Allow -Protocol UDP -RemotePort 67,68,546,547 -Profile Any | Out-Null\n`;
  if (o.allowLan) s += `New-NetFirewallRule -DisplayName '${PREFIX} lan' -Direction Outbound -Action Allow -RemoteAddress ${LAN} -Profile Any | Out-Null\n`;
  if (o.tunAlias) s += `New-NetFirewallRule -DisplayName '${PREFIX} tun' -Direction Outbound -Action Allow -InterfaceAlias ${psq(o.tunAlias)} -Profile Any | Out-Null\n`;
  s += 'Set-NetFirewallProfile -All -Enabled True -DefaultOutboundAction Block\n';
  // The rest must never make the kill switch itself fail.
  s += "$ErrorActionPreference='Continue'\n$dns = 0; $tasks = 0\n";
  if (o.blockDns) {
    // A block rule beats every allow rule (also Windows' own "Core Networking - DNS"), but it is limited
    // to the DNS client service on the physical adapters: lookups through the tunnel keep working.
    s += `try {
  $phys = @(Get-NetAdapter -ErrorAction Stop | Where-Object { $_.Name -ne ${psq(o.tunAlias || '')} -and $_.InterfaceDescription -notmatch '${VIRTUAL}' -and $_.Name -notmatch '^simorgh' })
  $svchost = Join-Path $env:SystemRoot 'System32\\svchost.exe'
  $n = 0
  # 1) by resolver address: every DNS server configured on a physical adapter
  $servers = @($phys | ForEach-Object { (Get-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ErrorAction SilentlyContinue).ServerAddresses } | Where-Object { $_ -and $_ -notmatch '^(127\\.|::1$|fec0:)' } | Select-Object -Unique)
  if ($servers.Count -gt 0) {
    New-NetFirewallRule -DisplayName '${PREFIX} dns udp' -Direction Outbound -Action Block -Program $svchost -Service Dnscache -Protocol UDP -RemotePort 53 -RemoteAddress $servers -Profile Any -ErrorAction Stop | Out-Null
    New-NetFirewallRule -DisplayName '${PREFIX} dns tcp' -Direction Outbound -Action Block -Program $svchost -Service Dnscache -Protocol TCP -RemotePort 53,853 -RemoteAddress $servers -Profile Any -ErrorAction Stop | Out-Null
    $n = 2
  }
  # 2) by adapter, which also covers a resolver the network hands out later (not every adapter type accepts this)
  foreach ($a in $phys) {
    try {
      New-NetFirewallRule -DisplayName ('${PREFIX} dns if ' + $a.ifIndex) -Direction Outbound -Action Block -Program $svchost -Service Dnscache -Protocol UDP -RemotePort 53 -InterfaceAlias $a.Name -Profile Any -ErrorAction Stop | Out-Null
      $n++
    } catch { }
  }
  Clear-DnsClientCache -ErrorAction SilentlyContinue
  if ($n -gt 0) { $dns = 1 }
} catch { Write-Output ('DNSGUARD-ERROR ' + $_.Exception.Message) }
`;
  }
  s += `try { ${tasksScript(prev).trim().split('\n').join('; ')}; $tasks = 1 } catch { Write-Output ('TASK-ERROR ' + $_.Exception.Message) }\n`;
  s += "Write-Output ('KS-RESULT dns=' + $dns + ' tasks=' + $tasks)\nexit 0\n";
  const r = await ps(s, { timeout: 90000 });
  if (r.code !== 0 || !/KS-RESULT/.test(r.out)) { await disable(prev); return { ok: false, prev, error: (r.err || r.out || '').trim().slice(0, 400) }; }
  const notes = String(r.out).split(/\r?\n/).filter((l) => /-ERROR /.test(l)).join(' | ');
  return { ok: true, prev, dnsGuard: /dns=1/.test(r.out), tasks: /tasks=1/.test(r.out), notes };
}

/** Undo with the rights this process has (works when elevated). */
async function disable(prev) {
  if (!isWin) return { ok: true };
  const r = await ps(restoreScript(prev), { timeout: 60000 });
  return { ok: r.code === 0, error: (r.err || '').trim().slice(0, 400) };
}

async function waitInactive(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!(await isActive())) return true;
    await new Promise((r) => setTimeout(r, 700));
  }
  return !(await isActive());
}

/**
 * Restores the internet whatever rights this process has:
 * elevated -> directly; otherwise through the scheduled task (no prompt); as a last resort
 * through one Windows elevation prompt. The result is verified against the real firewall state.
 * @returns { ok, via, error }
 */
async function release(prev) {
  if (!isWin) return { ok: true, via: 'none' };
  if (await isAdmin()) {
    await disable(prev);
    if (await waitInactive(1500)) return { ok: true, via: 'direct' };
  }
  const t = await run('schtasks.exe', ['/Run', '/TN', TASK_RESTORE], { timeout: 15000 });
  if (t.code === 0 && await waitInactive(12000)) return { ok: true, via: 'task' };
  // no task (older version, or it was removed): ask Windows for elevation once
  const inner = encode("$ProgressPreference='SilentlyContinue'\n" + restoreScript(prev));
  await ps(`try { Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${inner}' -ErrorAction Stop; exit 0 } catch { exit 5 }`, { timeout: 120000 });
  if (await waitInactive(4000)) return { ok: true, via: 'uac' };
  return { ok: false, via: 'none', error: 'administrator rights are needed to restore the firewall' };
}

async function waitForAdapter(alias, timeoutMs = 15000) {
  if (!isWin) return true;
  const r = await ps(`$end=(Get-Date).AddMilliseconds(${timeoutMs}); while((Get-Date) -lt $end){ if(Get-NetAdapter -Name ${psq(alias)} -ErrorAction SilentlyContinue){ exit 0 }; Start-Sleep -Milliseconds 300 }; exit 1`, { timeout: timeoutMs + 10000 });
  return r.code === 0;
}

module.exports = { enable, disable, release, isActive, systemDns, readPolicy, waitForAdapter, restoreScript, PREFIX, TASK_RESTORE, TASK_LOGON };
