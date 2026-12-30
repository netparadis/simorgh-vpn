'use strict';
const net = require('net');
const http = require('http');
const https = require('https');
const tls = require('tls');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
async function getFreePorts(n) { const out = []; while (out.length < n) { const p = await getFreePort(); if (!out.includes(p)) out.push(p); } return out; }

function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, host, () => srv.close(() => resolve(true)));
  });
}

function canConnect(port, host = '127.0.0.1', timeout = 400) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host });
    let done = false;
    const fin = (v) => { if (!done) { done = true; s.destroy(); resolve(v); } };
    s.setTimeout(timeout, () => fin(false));
    s.once('connect', () => fin(true));
    s.once('error', () => fin(false));
  });
}

async function waitForPort(port, { timeout = 10000, isDead = () => false, host = '127.0.0.1' } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (isDead()) return false;
    if (await canConnect(port, host)) return true;
    await sleep(120);
  }
  return false;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tcpPing(host, port, timeout = 4000) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    let done = false;
    const s = net.connect({ host, port });
    const fin = (v) => { if (!done) { done = true; s.destroy(); resolve(v); } };
    s.setTimeout(timeout, () => fin(-1));
    s.once('connect', () => fin(Math.max(1, Math.round(Number(process.hrtime.bigint() - t0) / 1e6))));
    s.once('error', () => fin(-1));
  });
}

// HTTP(S) request through a local HTTP proxy (or direct when proxyPort is 0).
function request(url, { proxyPort = 0, timeout = 8000, headers = {}, maxBytes = 8 * 1024 * 1024, redirects = 4, onData = null, method = 'GET', body = null } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(new Error('invalid url')); return; }
    const t0 = Date.now();
    const isHttps = u.protocol === 'https:';
    let finished = false;
    let timer = null;
    const fail = (e) => { if (!finished) { finished = true; clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); } };
    const hdrs = Object.assign({ Host: u.host, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Simorgh/1.0', Accept: '*/*', Connection: 'close' }, body == null ? {} : { 'Content-Length': Buffer.byteLength(body) }, headers);
    const onRes = (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume(); finished = true; clearTimeout(timer);
        const next = new URL(res.headers.location, u).toString();
        request(next, { proxyPort, timeout, headers, maxBytes, redirects: redirects - 1, onData }).then(resolve, reject);
        return;
      }
      const chunks = []; let size = 0;
      // onData: the caller only counts bytes (speed test); nothing is kept in memory
      res.on('data', (c) => { if (onData) { onData(c.length); return; } size += c.length; if (size > maxBytes) { res.destroy(); fail(new Error('response too large')); } else chunks.push(c); });
      res.on('end', () => { if (!finished) { finished = true; clearTimeout(timer); resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), ms: Date.now() - t0 }); } });
      res.on('error', fail);
    };
    let req;
    timer = setTimeout(() => { fail(new Error('timeout')); if (req) req.destroy(); }, timeout);
    if (!proxyPort) {
      req = (isHttps ? https : http).request(u, { method, headers: hdrs, agent: false }, onRes);
      req.on('error', fail); req.end(body == null ? undefined : body);
    } else if (!isHttps) {
      req = http.request({ host: '127.0.0.1', port: proxyPort, method, path: u.toString(), headers: hdrs, agent: false }, onRes);
      req.on('error', fail); req.end(body == null ? undefined : body);
    } else {
      const port = u.port || 443;
      req = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: `${u.hostname}:${port}`, headers: { Host: `${u.hostname}:${port}` }, agent: false });
      req.on('error', fail);
      req.on('connect', (res, socket) => {
        if (res.statusCode !== 200) { socket.destroy(); fail(new Error('proxy CONNECT failed: ' + res.statusCode)); return; }
        const tsock = tls.connect({ socket, servername: u.hostname });
        tsock.on('error', fail);
        const r2 = https.request({ host: u.hostname, port, method, path: u.pathname + u.search, headers: hdrs, agent: false, createConnection: () => tsock }, onRes);
        r2.on('error', fail); r2.end(body == null ? undefined : body);
      });
      req.end();
    }
  });
}

module.exports = { getFreePort, getFreePorts, isPortFree, canConnect, waitForPort, sleep, tcpPing, request };
