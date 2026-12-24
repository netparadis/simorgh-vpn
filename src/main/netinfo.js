'use strict';
const nu = require('./netutil');

const PROVIDERS = [
  { url: 'http://ip-api.com/json/?fields=status,country,countryCode,city,isp,query', parse: (j) => (j.status === 'success' ? { ip: j.query, countryCode: j.countryCode, city: j.city, isp: j.isp } : null) },
  { url: 'https://ipwho.is/', parse: (j) => (j.success !== false && j.ip ? { ip: j.ip, countryCode: j.country_code, city: j.city, isp: j.connection && j.connection.isp } : null) },
  { url: 'https://api.ip.sb/geoip', parse: (j) => (j.ip ? { ip: j.ip, countryCode: j.country_code, city: j.city, isp: j.isp || j.organization } : null) },
  { url: 'https://www.cloudflare.com/cdn-cgi/trace', text: true, parse: (t) => { const ip = /^ip=(.+)$/m.exec(t); const loc = /^loc=(.+)$/m.exec(t); return ip ? { ip: ip[1].trim(), countryCode: loc ? loc[1].trim() : '', city: '', isp: '' } : null; } },
];

async function ipInfo(proxyPort) {
  for (const p of PROVIDERS) {
    try {
      const r = await nu.request(p.url, { proxyPort, timeout: 7000 });
      if (r.status !== 200) continue;
      const body = r.body.toString('utf8');
      const info = p.parse(p.text ? body : JSON.parse(body));
      if (info && info.ip) return { ip: String(info.ip), countryCode: String(info.countryCode || '').toUpperCase(), city: info.city || '', isp: info.isp || '' };
    } catch { /* try the next provider */ }
  }
  return null;
}

async function delay(proxyPort, url) {
  for (let i = 0; i < 2; i++) {
    try { const r = await nu.request(url || 'http://www.gstatic.com/generate_204', { proxyPort, timeout: 7000 }); if (r.status >= 200 && r.status < 400) return r.ms; } catch { /* retry */ }
  }
  return -1;
}

module.exports = { ipInfo, delay };
