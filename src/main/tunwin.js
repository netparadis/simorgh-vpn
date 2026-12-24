'use strict';
// Windows helpers for the Wintun adapter used by TUN mode.
const { ps, isWin } = require('./winutil');

// Removes leftover (non-working) tunnel adapters created by sing-box. A ghost adapter
// left behind by a crash makes the next "create adapter" call fail or time out.
async function cleanupGhosts() {
  if (!isWin) return { ok: true };
  const r = await ps("Get-PnpDevice -Class Net -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -like 'sing-tun Tunnel*' -and $_.Status -ne 'OK' } | ForEach-Object { & pnputil.exe /remove-device $_.InstanceId | Out-Null }", { timeout: 40000 });
  return { ok: r.code === 0 };
}

// Full repair: remove every sing-tun adapter and the Wintun driver package so that
// the next connection installs a clean copy.
async function repair() {
  if (!isWin) return { ok: true, removed: 0 };
  const r = await ps(`
$n = 0
Get-PnpDevice -Class Net -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -like 'sing-tun Tunnel*' } | ForEach-Object { & pnputil.exe /remove-device $_.InstanceId | Out-Null; $n++ }
$o = & pnputil.exe /enum-drivers
for ($i = 1; $i -lt $o.Count; $i++) {
  if ($o[$i] -match 'wintun\\.inf') {
    $pub = ($o[$i - 1] -replace '.*:\\s*', '').Trim()
    if ($pub -match '^oem\\d+\\.inf$') { & pnputil.exe /delete-driver $pub /uninstall /force | Out-Null; $n++ }
  }
}
Write-Output "removed=$n"
`, { timeout: 90000 });
  const m = /removed=(\d+)/.exec(r.out || '');
  return { ok: r.code === 0, removed: m ? Number(m[1]) : 0, error: (r.err || '').trim().slice(0, 300) };
}

// Every IPv4 address configured on any adapter, including disconnected / hidden ones.
// Windows refuses to give the tunnel an address another adapter already owns
// ("The object already exists"), e.g. one left by another VPN client.
async function usedAddresses() {
  const os = require('os');
  const set = new Set();
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4') set.add(a.address);
  if (isWin) {
    const r = await ps("$a = @(); try { Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | ForEach-Object { $a += [string]$_.IPAddress } } catch {}; try { Get-CimInstance Win32_NetworkAdapterConfiguration -ErrorAction Stop | ForEach-Object { foreach ($ip in $_.IPAddress) { if ($ip -match '^\\d+\\.') { $a += [string]$ip } } } } catch {}; Write-Output ($a -join ',')", { timeout: 25000 });
    for (const x of String(r.out || '').trim().split(',')) if (/^\d+\.\d+\.\d+\.\d+$/.test(x.trim())) set.add(x.trim());
  }
  return [...set];
}

// Picks a private /30 for the tunnel that does not touch any /24 already in use.
function pickTunAddress(used, avoid) {
  const taken = new Set((used || []).map((a) => a.split('.').slice(0, 3).join('.')));
  for (const a of avoid || []) taken.add(a.split('.').slice(0, 3).join('.'));
  for (let i = 0; i < 200; i++) {
    const b = 20 + Math.floor(Math.random() * 11); // 172.20 - 172.30
    const c = 1 + Math.floor(Math.random() * 250);
    const net = `172.${b}.${c}`;
    if (!taken.has(net) && !(used || []).some((a) => a.startsWith(`172.${b}.`))) return `${net}.1/30`;
  }
  return `172.${20 + Math.floor(Math.random() * 11)}.${1 + Math.floor(Math.random() * 250)}.1/30`;
}

// Text report used when TUN cannot start, so the cause is visible in the log.
async function diagnose() {
  if (!isWin) return '';
  const r = await ps(`
"--- OS"; (Get-CimInstance Win32_OperatingSystem | ForEach-Object { $_.Caption + ' ' + $_.Version + ' build ' + $_.BuildNumber })
"--- adapters"; Get-NetAdapter -IncludeHidden -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object { '{0} | {1} | {2}' -f $_.Name, $_.InterfaceDescription, $_.Status }
"--- ipv4"; Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object { '{0}/{1} | {2} | {3}' -f $_.IPAddress, $_.PrefixLength, $_.InterfaceAlias, $_.AddressState }
"--- tunnel devices"; Get-PnpDevice -Class Net -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'Tunnel|Wintun|TAP|WireGuard|VPN' } | ForEach-Object { '{0} | {1} | {2}' -f $_.FriendlyName, $_.Status, $_.Problem }
"--- wintun driver"; (& pnputil.exe /enum-drivers | Select-String -Pattern 'wintun' -Context 1,4 | Out-String).Trim()
"--- vpn processes"; Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'sing-box|xray|nekobox|nekoray|v2ray|clash|mihomo|hiddify|wireguard|openvpn|warp' } | ForEach-Object { '{0} | {1}' -f $_.Name, $_.Path }
`, { timeout: 60000 });
  return String(r.out || '').trim();
}

module.exports = { cleanupGhosts, repair, usedAddresses, pickTunAddress, diagnose };
