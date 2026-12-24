'use strict';
// Kill switch built on Windows Defender Firewall:
//  default outbound policy -> Block, plus allow rules for the proxy cores,
//  the TUN adapter and (optionally) the local network. If the core dies the
//  allow rules stop matching and nothing can leave the machine unprotected.
const { ps, psq, isWin } = require('./winutil');

const PREFIX = 'Simorgh KS';
const LAN = "'10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','169.254.0.0/16','224.0.0.0/4','255.255.255.255','fe80::/10','ff00::/8'";

async function readPolicy() {
  if (!isWin) return [];
  const r = await ps("Get-NetFirewallProfile | ForEach-Object { @{name=[string]$_.Name; enabled=[string]$_.Enabled; out=[string]$_.DefaultOutboundAction} } | ConvertTo-Json -Compress");
  try { const j = JSON.parse(r.out.trim()); return Array.isArray(j) ? j : [j]; } catch { return []; }
}

/**
 * @param o { programs: string[], tunAlias?: string, allowLan: boolean }
 * @returns { ok, prev, error }
 */
async function enable(o) {
  if (!isWin) return { ok: true, prev: [] };
  const prev = await readPolicy();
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
  const r = await ps(s, { timeout: 60000 });
  if (r.code !== 0) { await disable(prev); return { ok: false, prev, error: (r.err || r.out || '').trim().slice(0, 400) }; }
  return { ok: true, prev };
}

async function disable(prev) {
  if (!isWin) return { ok: true };
  let s = `Get-NetFirewallRule -DisplayName '${PREFIX}*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue\n`;
  const list = Array.isArray(prev) && prev.length ? prev : [{ name: 'Domain' }, { name: 'Private' }, { name: 'Public' }];
  for (const p of list) {
    if (!/^(Domain|Private|Public)$/.test(p.name || '')) continue;
    const out = /^(Block|NotConfigured)$/.test(p.out || '') ? p.out : 'Allow';
    const en = /^(False|0)$/i.test(p.enabled || '') ? 'False' : 'True';
    s += `Set-NetFirewallProfile -Name ${p.name} -DefaultOutboundAction ${out} -Enabled ${en}\n`;
  }
  const r = await ps(s, { timeout: 60000 });
  return { ok: r.code === 0, error: (r.err || '').trim().slice(0, 400) };
}

async function waitForAdapter(alias, timeoutMs = 15000) {
  if (!isWin) return true;
  const r = await ps(`$end=(Get-Date).AddMilliseconds(${timeoutMs}); while((Get-Date) -lt $end){ if(Get-NetAdapter -Name ${psq(alias)} -ErrorAction SilentlyContinue){ exit 0 }; Start-Sleep -Milliseconds 300 }; exit 1`, { timeout: timeoutMs + 10000 });
  return r.code === 0;
}

module.exports = { enable, disable, readPolicy, waitForAdapter, PREFIX };
