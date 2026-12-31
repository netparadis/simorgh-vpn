'use strict';
// Downloads the official Xray-core and sing-box release binaries plus routing data
// into ./cores. Versions are pinned to the ones the config generators were tested with;
// override with XRAY_VERSION / SINGBOX_VERSION (e.g. "latest").
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const cp = require('child_process');

const XRAY_VERSION = process.env.XRAY_VERSION || 'v26.12.22';
const SINGBOX_VERSION = process.env.SINGBOX_VERSION || 'v1.14.11';
const platform = process.argv.includes('--linux') ? 'linux' : process.argv.includes('--windows') ? 'win32' : process.argv.includes('--mac') ? 'darwin' : process.platform;
const isWin = platform === 'win32';
const isMac = platform === 'darwin';
const arm = (process.argv.includes('--arm64') || process.arch === 'arm64') && !process.argv.includes('--x64');
const root = path.join(__dirname, '..');
const cores = path.join(root, 'cores');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simorgh-cores-'));
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

function get(url, redirects = 6) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const headers = { 'User-Agent': 'simorgh-build', Accept: u.hostname === 'api.github.com' ? 'application/vnd.github+json' : '*/*' };
    if (token && u.hostname === 'api.github.com') headers.Authorization = 'Bearer ' + token;
    https.get(u, { headers }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) { res.resume(); get(new URL(res.headers.location, u).toString(), redirects - 1).then(resolve, reject); return; }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode} for ${url}`)); return; }
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve(Buffer.concat(chunks))); res.on('error', reject);
    }).on('error', reject);
  });
}
async function retry(fn, n = 4) { let last; for (let i = 0; i < n; i++) { try { return await fn(); } catch (e) { last = e; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); } } throw last; }
async function release(repo, version) {
  const url = version === 'latest' ? `https://api.github.com/repos/${repo}/releases/latest` : `https://api.github.com/repos/${repo}/releases/tags/${version}`;
  return JSON.parse((await retry(() => get(url))).toString('utf8'));
}
function extract(archive, dest) {
  fs.mkdirSync(dest, { recursive: true });
  if (archive.endsWith('.zip') && !isWin && process.platform !== 'win32') cp.execFileSync('unzip', ['-o', '-q', archive, '-d', dest]);
  else cp.execFileSync('tar', ['-xf', archive, '-C', dest]);
}
function find(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = find(p, name); if (r) return r; } else if (e.name.toLowerCase() === name.toLowerCase()) return p;
  }
  return null;
}
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

(async () => {
  fs.mkdirSync(path.join(cores, 'rule-sets'), { recursive: true });
  const notes = [];
  // ---- Xray
  const xr = await release('XTLS/Xray-core', XRAY_VERSION);
  const xName = isWin ? 'Xray-windows-64.zip' : isMac ? (arm ? 'Xray-macos-arm64-v8a.zip' : 'Xray-macos-64.zip') : 'Xray-linux-64.zip';
  const xa = xr.assets.find((a) => a.name === xName);
  if (!xa) throw new Error('Xray asset not found: ' + xName);
  const xb = await retry(() => get(xa.browser_download_url));
  const xz = path.join(tmp, xName); fs.writeFileSync(xz, xb); extract(xz, path.join(tmp, 'xray'));
  const xexe = isWin ? 'xray.exe' : 'xray';
  fs.copyFileSync(find(path.join(tmp, 'xray'), xexe), path.join(cores, xexe));
  for (const f of ['geoip.dat', 'geosite.dat']) fs.copyFileSync(find(path.join(tmp, 'xray'), f), path.join(cores, f));
  if (!isWin) fs.chmodSync(path.join(cores, xexe), 0o755);
  notes.push(`Xray-core ${xr.tag_name}  ${xName}  sha256=${sha(xb)}`);
  // ---- sing-box
  const sr = await release('SagerNet/sing-box', SINGBOX_VERSION);
  const re = isWin ? /^sing-box-[\d.]+-windows-amd64\.zip$/ : isMac ? (arm ? /^sing-box-[\d.]+-darwin-arm64\.tar\.gz$/ : /^sing-box-[\d.]+-darwin-amd64\.tar\.gz$/) : /^sing-box-[\d.]+-linux-amd64\.tar\.gz$/;
  const sa = sr.assets.find((a) => re.test(a.name));
  if (!sa) throw new Error('sing-box asset not found; assets: ' + sr.assets.map((a) => a.name).join(', '));
  const sb = await retry(() => get(sa.browser_download_url));
  const sz = path.join(tmp, sa.name); fs.writeFileSync(sz, sb); extract(sz, path.join(tmp, 'sb'));
  const sexe = isWin ? 'sing-box.exe' : 'sing-box';
  fs.copyFileSync(find(path.join(tmp, 'sb'), sexe), path.join(cores, sexe));
  if (!isWin) fs.chmodSync(path.join(cores, sexe), 0o755);
  notes.push(`sing-box ${sr.tag_name}  ${sa.name}  sha256=${sha(sb)}`);
  // ---- sing-box rule sets
  const sets = [
    ['geosite-category-ir.srs', 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-category-ir.srs'],
    ['geosite-category-ads-all.srs', 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-category-ads-all.srs'],
    ['geoip-ir.srs', 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-ir.srs'],
  ];
  for (const [name, url] of sets) { const b = await retry(() => get(url)); fs.writeFileSync(path.join(cores, 'rule-sets', name), b); notes.push(`${name}  sha256=${sha(b)}`); }
  fs.writeFileSync(path.join(cores, 'VERSIONS.txt'), notes.join('\n') + '\n');
  console.log(notes.join('\n'));
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });
