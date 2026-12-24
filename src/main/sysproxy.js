'use strict';
// Windows system proxy (WinINET "Internet Settings") management.
const { ps, psq, isWin } = require('./winutil');

const KEY = "'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'";
const REFRESH = `
$sig='[DllImport("wininet.dll", SetLastError=true)] public static extern bool InternetSetOption(IntPtr h, int o, IntPtr b, int l);'
try { $t=Add-Type -MemberDefinition $sig -Name WinInet -Namespace SimorghNative -PassThru -ErrorAction Stop
[void]$t::InternetSetOption([IntPtr]::Zero,39,[IntPtr]::Zero,0); [void]$t::InternetSetOption([IntPtr]::Zero,37,[IntPtr]::Zero,0) } catch {}
`;
const BYPASS = 'localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;172.28.*;172.29.*;172.30.*;172.31.*;192.168.*;<local>';

async function get() {
  if (!isWin) return { enable: 0, server: '', override: '' };
  const r = await ps(`$i=Get-ItemProperty -Path ${KEY}; @{enable=[int]$i.ProxyEnable; server=[string]$i.ProxyServer; override=[string]$i.ProxyOverride} | ConvertTo-Json -Compress`);
  try { return JSON.parse(r.out.trim()); } catch { return { enable: 0, server: '', override: '' }; }
}

async function set(port) {
  if (!isWin) return { ok: true, prev: null };
  const prev = await get();
  const r = await ps(`$k=${KEY}
Set-ItemProperty -Path $k -Name ProxyEnable -Value 1 -Type DWord
Set-ItemProperty -Path $k -Name ProxyServer -Value ${psq('127.0.0.1:' + port)}
Set-ItemProperty -Path $k -Name ProxyOverride -Value ${psq(BYPASS)}
${REFRESH}`);
  return { ok: r.code === 0, prev, error: r.err };
}

async function restore(prev) {
  if (!isWin) return { ok: true };
  // never "restore" one of our own stale values
  const ours = prev && /^127\.0\.0\.1:\d+$/.test(prev.server || '') && prev.enable;
  const enable = prev && prev.enable && !ours ? 1 : 0;
  let script = `$k=${KEY}\nSet-ItemProperty -Path $k -Name ProxyEnable -Value ${enable} -Type DWord\n`;
  if (enable) {
    script += `Set-ItemProperty -Path $k -Name ProxyServer -Value ${psq(prev.server || '')}\n`;
    script += `Set-ItemProperty -Path $k -Name ProxyOverride -Value ${psq(prev.override || '')}\n`;
  } else {
    script += 'Remove-ItemProperty -Path $k -Name ProxyServer -ErrorAction SilentlyContinue\n';
  }
  const r = await ps(script + REFRESH);
  return { ok: r.code === 0, error: r.err };
}

module.exports = { get, set, restore };
