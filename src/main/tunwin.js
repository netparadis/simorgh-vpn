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

module.exports = { cleanupGhosts, repair };
