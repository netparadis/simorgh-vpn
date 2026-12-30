'use strict';
const nu = require('./netutil');
const { parseMany, b64decode } = require('./parser');

function parseUserInfo(h) {
  if (!h) return null;
  const out = {};
  for (const part of String(h).split(';')) { const m = /^\s*(\w+)\s*=\s*(\d+)/.exec(part); if (m) out[m[1].toLowerCase()] = Number(m[2]); }
  if (!Object.keys(out).length) return null;
  return { upload: out.upload || 0, download: out.download || 0, total: out.total || 0, expire: out.expire || 0 };
}
function decodeTitle(h) {
  if (!h) return '';
  let t = String(h).trim();
  if (/^base64:/i.test(t)) { try { t = b64decode(t.slice(7)); } catch { /* keep */ } } else { try { t = decodeURIComponent(t); } catch { /* keep */ } }
  return t.trim().slice(0, 80);
}

/** Download + parse a subscription. Tries the local proxy first when connected. */
async function fetchSubscription(url, proxyPort) {
  const headers = { 'User-Agent': 'v2rayN/7.12 Simorgh/1.0', Accept: '*/*' };
  const attempts = proxyPort ? [proxyPort, 0] : [0];
  let lastErr = null;
  for (const port of attempts) {
    try {
      let r = await nu.request(url, { proxyPort: port, timeout: 20000, headers });
      if (r.status !== 200) { lastErr = new Error('HTTP ' + r.status); continue; }
      const text = r.body.toString('utf8');
      let { profiles, errors } = parseMany(text);
      // some panels only answer Clash clients
      if (!profiles.length) {
        const c = await nu.request(url, { proxyPort: port, timeout: 20000, headers: Object.assign({}, headers, { 'User-Agent': 'clash.meta' }) }).catch(() => null);
        if (c && c.status === 200) { const m = parseMany(c.body.toString('utf8')); if (m.profiles.length) { r = c; profiles = m.profiles; errors = m.errors; } }
      }
      const interval = parseInt(r.headers['profile-update-interval'], 10);
      return {
        profiles, errors,
        info: parseUserInfo(r.headers['subscription-userinfo']),
        title: decodeTitle(r.headers['profile-title']),
        updateInterval: Number.isFinite(interval) && interval > 0 ? interval : 0,
        supportUrl: String(r.headers['support-url'] || '').slice(0, 300),
        webUrl: String(r.headers['profile-web-page-url'] || '').slice(0, 300),
      };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('fetch failed');
}

module.exports = { fetchSubscription, parseUserInfo, decodeTitle };
