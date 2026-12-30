'use strict';
// Free Cloudflare WARP config: registers a device key with Cloudflare, then looks for an endpoint that
// answers on this network (the default ones are often blocked) by really loading a page through it.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const nu = require('./netutil');
const genX = require('./gen-xray');
const linkbuild = require('./linkbuild');
const parser = require('./parser');
const { isWin } = require('./winutil');

const API = 'https://api.cloudflareclient.com/v0a2158/reg';
const TEST = 'http://1.1.1.1/cdn-cgi/trace'; // by address, so the test does not depend on DNS
const NETS = ['162.159.192', '162.159.195', '188.114.96', '188.114.97', '188.114.98', '188.114.99'];
const PORTS = [2408, 500, 1701, 4500, 854, 880, 890, 903, 934, 942, 946, 955, 968, 987, 988, 1002, 1070, 1180, 2371, 2506, 3476, 4177, 5279, 7103, 7559, 8319, 8854];

function newKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const b = (jwkPart) => Buffer.from(jwkPart, 'base64url').toString('base64');
  return { privateKey: b(privateKey.export({ format: 'jwk' }).d), publicKey: b(publicKey.export({ format: 'jwk' }).x) };
}
/** Cloudflare's answer -> what the config needs. */
function accountFrom(j, privateKey) {
  const c = j && (j.config || (j.result && j.result.config)); const peer = c && c.peers && c.peers[0]; const a = c && c.interface && c.interface.addresses;
  if (!peer || !peer.public_key || !a || !a.v4) throw new Error('unexpected answer');
  return { privateKey, peerKey: peer.public_key, v4: a.v4, v6: a.v6 || '', reserved: [...Buffer.from(c.client_id || '', 'base64')].slice(0, 3) };
}
async function register(proxyPort) {
  const keys = newKeys(); let last;
  const body = JSON.stringify({ key: keys.publicKey, install_id: '', fcm_token: '', tos: new Date().toISOString(), type: 'Android', model: 'PC', locale: 'en_US', warp_enabled: true });
  for (const port of proxyPort ? [proxyPort, 0] : [0]) {
    try {
      const r = await nu.request(API, { method: 'POST', body, proxyPort: port, timeout: 12000, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'User-Agent': 'okhttp/3.12.1', 'CF-Client-Version': 'a-6.30-3596' } });
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      return accountFrom(JSON.parse(r.body.toString('utf8')), keys.privateKey);
    } catch (e) { last = e; }
  }
  throw last;
}
function profileFor(acc, host, port) {
  return parser.parseLink(linkbuild.buildLink({ protocol: 'wireguard', name: 'WARP', address: host, port,
    wg: { privateKey: acc.privateKey, publicKey: acc.peerKey, addresses: [acc.v4, acc.v6].filter(Boolean), mtu: 1280, reserved: acc.reserved, noise: true } }));
}
function candidates(n) {
  const pick = (a) => a[crypto.randomInt(a.length)]; const out = []; const seen = new Set();
  for (let i = 0; out.length < n && i < n * 20; i++) { const net = NETS[i % NETS.length]; const h = `${net}.${1 + crypto.randomInt(254)}`; if (!seen.has(h)) { seen.add(h); out.push([h, out.length < 4 ? PORTS[out.length] : pick(PORTS)]); } }
  return out;
}
/** Tries endpoints one after another (they share one key) and keeps the fastest of the first few that work. */
async function findEndpoint(ctx, acc, s, onProgress) {
  const list = candidates(14); const ports = await nu.getFreePorts(list.length);
  const items = list.map(([h, p], i) => ({ profile: profileFor(acc, h, p), port: ports[i] }));
  const file = path.join(ctx.runDir, `warp-${process.pid}.json`); fs.mkdirSync(ctx.runDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(genX.buildXrayBatch(items, s)));
  const child = cp.spawn(path.join(ctx.coresDir, 'xray' + (isWin ? '.exe' : '')), ['run', '-c', file], { cwd: ctx.coresDir, windowsHide: true, stdio: 'ignore' });
  let dead = false; child.on('exit', () => { dead = true; }); child.on('error', () => { dead = true; });
  let best = null; let good = 0;
  try {
    if (!(await nu.waitForPort(ports[ports.length - 1], { timeout: 12000, isDead: () => dead }))) return null;
    for (let i = 0; i < items.length && good < 3; i++) {
      if (onProgress) onProgress(i + 1, items.length);
      try {
        const r = await nu.request(TEST, { proxyPort: ports[i], timeout: 3000, redirects: 0 }); if (!(r.status >= 200 && r.status < 400)) continue;
        const r2 = await nu.request(TEST, { proxyPort: ports[i], timeout: 3000, redirects: 0 }).catch(() => r);
        const ms = Math.min(r.ms, r2.ms); good++; if (!best || ms < best.ms) best = { host: list[i][0], port: list[i][1], ms };
      } catch { /* blocked: next */ }
    }
  } finally { try { child.kill(); } catch { /* gone */ } setTimeout(() => { try { fs.unlinkSync(file); } catch { /* ignore */ } }, 500); }
  return best;
}

module.exports = { register, accountFrom, newKeys, profileFor, candidates, findEndpoint };
