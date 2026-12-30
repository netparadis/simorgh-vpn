'use strict';
// Latency tests: plain TCP connect time, or "real delay" (an HTTP request made
// through the profile itself by a temporary core process handling many profiles at once).
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const genX = require('./gen-xray');
const genS = require('./gen-singbox');
const nu = require('./netutil');
const { resolveCore } = require('./engine');
const { isWin } = require('./winutil');

const UDP_ONLY = ['hysteria2', 'tuic', 'wireguard'];

async function pool(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) { const it = items[i++]; await fn(it); } });
  await Promise.all(workers);
}

async function tcpBatch(profiles, onResult) {
  await pool(profiles, 16, async (p) => {
    let ms = await nu.tcpPing(p.address, p.port, 4000);
    if (ms < 0) ms = await nu.tcpPing(p.address, p.port, 4000);
    onResult(p.id, ms);
  });
}

async function measure(port, url, timeout) {
  try {
    const r = await nu.request(url, { proxyPort: port, timeout });
    if (r.status >= 200 && r.status < 400) return r.ms;
    return -1;
  } catch { return -1; }
}

/** The first server of a chained config (undefined when there is none, null when it no longer exists). */
function frontOf(ctx, p) { return p.via ? (ctx.find ? ctx.find(p.via) || null : null) : undefined; }

async function realChunk(ctx, kind, chunk, s, onResult, signal) {
  const ports = await nu.getFreePorts(chunk.length * 3);
  const items = chunk.map((p, i) => ({ profile: p, front: frontOf(ctx, p), port: ports[i * 3], relayPort: ports[i * 3 + 1], relayPort2: ports[i * 3 + 2] }));
  const cfg = kind === 'xray' ? genX.buildXrayBatch(items, s) : genS.buildSingboxBatch(items, s);
  const file = path.join(ctx.runDir, `test-${kind}-${process.pid}-${ports[0]}.json`);
  fs.mkdirSync(ctx.runDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg));
  const exe = path.join(ctx.coresDir, (kind === 'xray' ? 'xray' : 'sing-box') + (isWin ? '.exe' : ''));
  const args = kind === 'xray' ? ['run', '-c', file] : ['run', '-c', file, '-D', ctx.runDir];
  const env = Object.assign({}, process.env, { XRAY_LOCATION_ASSET: ctx.coresDir });
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) delete env[k];
  let exited = false;
  const child = cp.spawn(exe, args, { cwd: ctx.coresDir, env, windowsHide: true, stdio: 'ignore' });
  child.on('exit', () => { exited = true; });
  child.on('error', () => { exited = true; });
  try {
    const up = await nu.waitForPort(items[items.length - 1].port, { timeout: 12000, isDead: () => exited });
    if (!up) {
      // a single bad profile can keep the whole batch from starting: isolate it
      if (chunk.length > 1) {
        try { child.kill(); } catch { /* gone */ }
        const mid = Math.ceil(chunk.length / 2);
        await realChunk(ctx, kind, chunk.slice(0, mid), s, onResult, signal);
        await realChunk(ctx, kind, chunk.slice(mid), s, onResult, signal);
      } else onResult(chunk[0].id, -1);
      return;
    }
    const url = s.testUrl || 'http://www.gstatic.com/generate_204';
    await pool(items, 10, async (it) => {
      if (signal && signal.aborted) return;
      let ms = await measure(it.port, url, 7000);
      if (ms > 0) { const ms2 = await measure(it.port, url, 5000); if (ms2 > 0) ms = Math.min(ms, ms2); }
      onResult(it.profile.id, ms);
    });
  } finally {
    try { child.kill(); } catch { /* gone */ }
    setTimeout(() => { try { fs.unlinkSync(file); } catch { /* ignore */ } }, 500);
  }
}

/**
 * @param ctx { coresDir, runDir, find(id) }
 * @param profiles list
 * @param s settings
 * @param onResult (id, ms) ms=-1 on failure
 */
async function testProfiles(ctx, profiles, s, onResult, signal) {
  const mode = s.pingMode || 'real';
  const tcp = []; const groups = { xray: [], singbox: [] };
  for (const p of profiles) {
    let core = null;
    const front = frontOf(ctx, p); if (front === null) { onResult(p.id, -1); continue; }
    try { core = resolveCore(p, Object.assign({}, s, { core: 'auto' }), front).core; } catch { onResult(p.id, -2); continue; }
    const exe = path.join(ctx.coresDir, (core === 'xray' ? 'xray' : 'sing-box') + (isWin ? '.exe' : ''));
    const coreOk = fs.existsSync(exe);
    if ((mode === 'tcp' && !front && !UDP_ONLY.includes(p.protocol) && p.protocol !== 'custom') || !coreOk) {
      if (UDP_ONLY.includes(p.protocol) || !p.address) onResult(p.id, -1); else tcp.push(p);
    } else groups[core].push(p);
  }
  const jobs = [tcpBatch(tcp, onResult)];
  for (const kind of ['xray', 'singbox']) {
    const list = groups[kind];
    jobs.push((async () => { for (let i = 0; i < list.length; i += 30) { if (signal && signal.aborted) break; await realChunk(ctx, kind, list.slice(i, i + 30), s, onResult, signal); } })());
  }
  await Promise.all(jobs);
}

module.exports = { testProfiles, measure };
