'use strict';
// System proxy: Windows (WinINET "Internet Settings") and macOS (networksetup, every network service).
const { ps, psq, isWin, run } = require('./winutil');
const isMac = process.platform === 'darwin';

// ---- macOS
const MAC_BYPASS = ['localhost', '127.0.0.1', '::1', '*.local', '169.254.0.0/16', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];
const ns = (args) => run('networksetup', args, { timeout: 10000 });
async function macServices() {
  const r = await ns(['-listallnetworkservices']);
  // the first line is a note; a leading * marks a disabled service
  return String(r.out || '').split(/\r?\n/).slice(1).map((x) => x.trim()).filter((x) => x && !x.startsWith('*'));
}
function macParse(out) {
  const g = (k) => { const m = new RegExp('^' + k + ':\\s*(.*)$', 'mi').exec(String(out || '')); return m ? m[1].trim() : ''; };
  return { on: /^yes$/i.test(g('Enabled')), server: g('Server'), port: Number(g('Port')) || 0 };
}
async function macGet() {
  const services = {};
  for (const svc of await macServices()) {
    const [w, sw, so, by] = await Promise.all([ns(['-getwebproxy', svc]), ns(['-getsecurewebproxy', svc]), ns(['-getsocksfirewallproxy', svc]), ns(['-getproxybypassdomains', svc])]);
    const bypass = String(by.out || '').split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !/^There aren't any/i.test(x));
    services[svc] = { web: macParse(w.out), secure: macParse(sw.out), socks: macParse(so.out), bypass };
  }
  return { mac: true, services };
}
async function macSet(port) {
  const prev = await macGet();
  let ok = false; let error = '';
  for (const svc of Object.keys(prev.services)) {
    const a = await ns(['-setwebproxy', svc, '127.0.0.1', String(port)]);
    const b = await ns(['-setsecurewebproxy', svc, '127.0.0.1', String(port)]);
    const c = await ns(['-setsocksfirewallproxy', svc, '127.0.0.1', String(port)]);
    await ns(['-setproxybypassdomains', svc, ...MAC_BYPASS]);
    if (a.code === 0 && b.code === 0 && c.code === 0) ok = true; else error = (a.err || b.err || c.err || a.out || '').trim();
  }
  return { ok, prev, error };
}
async function macRestore(prev) {
  const now = await macServices();
  const old = (prev && prev.services) || {};
  for (const svc of now) {
    const o = old[svc] || {};
    for (const [key, set, state] of [['web', '-setwebproxy', '-setwebproxystate'], ['secure', '-setsecurewebproxy', '-setsecurewebproxystate'], ['socks', '-setsocksfirewallproxy', '-setsocksfirewallproxystate']]) {
      const v = o[key];
      // never "restore" one of our own stale values
      const keep = v && v.on && v.server && !(v.server === '127.0.0.1');
      if (keep) { await ns([set, svc, v.server, String(v.port)]); await ns([state, svc, 'on']); } else await ns([state, svc, 'off']);
    }
    const ours = (o.bypass || []).join(',') === MAC_BYPASS.join(',');
    await ns(['-setproxybypassdomains', svc, ...((o.bypass && o.bypass.length && !ours) ? o.bypass : ['Empty'])]);
  }
  return { ok: true };
}

const KEY = "'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'";
const REFRESH = `
$sig='[DllImport("wininet.dll", SetLastError=true)] public static extern bool InternetSetOption(IntPtr h, int o, IntPtr b, int l);'
try { $t=Add-Type -MemberDefinition $sig -Name WinInet -Namespace SimorghNative -PassThru -ErrorAction Stop
[void]$t::InternetSetOption([IntPtr]::Zero,39,[IntPtr]::Zero,0); [void]$t::InternetSetOption([IntPtr]::Zero,37,[IntPtr]::Zero,0) } catch {}
`;
const BYPASS = 'localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;172.28.*;172.29.*;172.30.*;172.31.*;192.168.*;<local>';

async function get() {
  if (isMac) return macGet();
  if (!isWin) return { enable: 0, server: '', override: '' };
  const r = await ps(`$i=Get-ItemProperty -Path ${KEY}; @{enable=[int]$i.ProxyEnable; server=[string]$i.ProxyServer; override=[string]$i.ProxyOverride} | ConvertTo-Json -Compress`);
  try { return JSON.parse(r.out.trim()); } catch { return { enable: 0, server: '', override: '' }; }
}

async function set(port) {
  if (isMac) return macSet(port);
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
  if (isMac) return macRestore(prev);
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
