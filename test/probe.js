'use strict';
// throwaway: which leak-test endpoints answer, and with what
const http = require('http'); const https = require('https'); const dns = require('dns');
function get(url, family) {
  return new Promise((res) => {
    const lib = url.startsWith('https') ? https : http;
    const t0 = Date.now();
    const req = lib.get(url, { timeout: 8000, family: family || 0, headers: { 'user-agent': 'curl/8' } }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => res({ url, status: r.statusCode, ms: Date.now() - t0, body: b.slice(0, 400) })); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => res({ url, error: e.message, ms: Date.now() - t0 }));
  });
}
(async () => {
  const rnd = () => require('crypto').randomBytes(16).toString('hex');
  const urls = [
    `http://${rnd()}.edns.ip-api.com/json`, `http://${rnd()}.edns.ip-api.com/json`,
    'https://api.ipify.org', 'https://api64.ipify.org', 'https://api6.ipify.org', 'https://ipv4.icanhazip.com', 'https://ipv6.icanhazip.com',
    'https://v4.ident.me', 'https://v6.ident.me', 'https://www.cloudflare.com/cdn-cgi/trace', 'https://1.1.1.1/cdn-cgi/trace', 'https://[2606:4700:4700::1111]/cdn-cgi/trace',
    'http://ip-api.com/json/?fields=status,country,countryCode,city,isp,query',
  ];
  for (const u of urls) console.log(JSON.stringify(await get(u)));
  for (const h of ['whoami.akamai.net', 'whoami.ds.akahelp.net']) { try { console.log(h, JSON.stringify(await dns.promises.lookup(h, { all: true }))); } catch (e) { console.log(h, 'ERR', e.message); } }
  try { console.log('txt', JSON.stringify(await dns.promises.resolveTxt('o-o.myaddr.l.google.com'))); } catch (e) { console.log('txt ERR', e.message); }
})();
