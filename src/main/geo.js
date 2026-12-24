'use strict';
// Guess the country of a server from its name (flag emoji, country/city words, ISO code)
// and fall back to an offline GeoIP database for the server address.
const fs = require('fs');
const dns = require('dns');
const net = require('net');

let CODES = null; let NAME_MAP = null; let reader = null; let readerTried = false;
let assets = { countries: '', mmdb: '' };

const ALIASES = {
  usa: 'US', 'u.s.': 'US', america: 'US', 'united states': 'US', uk: 'GB', britain: 'GB', england: 'GB', 'united kingdom': 'GB',
  uae: 'AE', emirates: 'AE', dubai: 'AE', korea: 'KR', 'south korea': 'KR', russia: 'RU', turkey: 'TR', turkiye: 'TR', holland: 'NL', netherlands: 'NL', czech: 'CZ', vietnam: 'VN', iran: 'IR', 'hong kong': 'HK', hongkong: 'HK', taiwan: 'TW', moldova: 'MD', syria: 'SY', laos: 'LA', bolivia: 'BO', venezuela: 'VE', tanzania: 'TZ',
  frankfurt: 'DE', berlin: 'DE', nuremberg: 'DE', falkenstein: 'DE', dusseldorf: 'DE', munich: 'DE', amsterdam: 'NL', rotterdam: 'NL', helsinki: 'FI', istanbul: 'TR', ankara: 'TR', moscow: 'RU', petersburg: 'RU', singapore: 'SG', tokyo: 'JP', osaka: 'JP', london: 'GB', manchester: 'GB', paris: 'FR', marseille: 'FR', roubaix: 'FR', strasbourg: 'FR', gravelines: 'FR', stockholm: 'SE', warsaw: 'PL', vienna: 'AT', zurich: 'CH', geneva: 'CH', madrid: 'ES', barcelona: 'ES', milan: 'IT', rome: 'IT', toronto: 'CA', montreal: 'CA', vancouver: 'CA', sydney: 'AU', melbourne: 'AU', mumbai: 'IN', bangalore: 'IN', delhi: 'IN', seoul: 'KR', 'new york': 'US', 'los angeles': 'US', chicago: 'US', dallas: 'US', miami: 'US', seattle: 'US', ashburn: 'US', 'san jose': 'US', 'silicon valley': 'US', atlanta: 'US', phoenix: 'US', bucharest: 'RO', sofia: 'BG', prague: 'CZ', budapest: 'HU', oslo: 'NO', copenhagen: 'DK', dublin: 'IE', lisbon: 'PT', brussels: 'BE', riga: 'LV', vilnius: 'LT', tallinn: 'EE', kyiv: 'UA', kiev: 'UA', yerevan: 'AM', baku: 'AZ', tbilisi: 'GE', almaty: 'KZ', doha: 'QA', riyadh: 'SA', manama: 'BH', muscat: 'OM', kuwait: 'KW', 'tel aviv': 'IL', cairo: 'EG', johannesburg: 'ZA', 'sao paulo': 'BR', bangkok: 'TH', jakarta: 'ID', 'kuala lumpur': 'MY', manila: 'PH', hanoi: 'VN', tehran: 'IR', luxembourg: 'LU', chisinau: 'MD', reykjavik: 'IS', athens: 'GR', zagreb: 'HR', belgrade: 'RS',
  'آلمان': 'DE', 'المان': 'DE', 'فرانکفورت': 'DE', 'هلند': 'NL', 'آمستردام': 'NL', 'فنلاند': 'FI', 'هلسینکی': 'FI', 'ترکیه': 'TR', 'استانبول': 'TR', 'روسیه': 'RU', 'مسکو': 'RU', 'آمریکا': 'US', 'امریکا': 'US', 'انگلیس': 'GB', 'انگلستان': 'GB', 'بریتانیا': 'GB', 'لندن': 'GB', 'فرانسه': 'FR', 'پاریس': 'FR', 'سنگاپور': 'SG', 'ژاپن': 'JP', 'توکیو': 'JP', 'امارات': 'AE', 'دبی': 'AE', 'کانادا': 'CA', 'سوئد': 'SE', 'سوئیس': 'CH', 'ایتالیا': 'IT', 'اسپانیا': 'ES', 'لهستان': 'PL', 'اتریش': 'AT', 'ارمنستان': 'AM', 'ایران': 'IR', 'تهران': 'IR', 'هند': 'IN', 'کره': 'KR', 'استرالیا': 'AU', 'رومانی': 'RO', 'بلغارستان': 'BG', 'اوکراین': 'UA', 'قطر': 'QA', 'عمان': 'OM', 'بحرین': 'BH', 'گرجستان': 'GE', 'قزاقستان': 'KZ', 'هنگ‌کنگ': 'HK', 'هنگ کنگ': 'HK', 'برزیل': 'BR', 'نروژ': 'NO', 'دانمارک': 'DK', 'ایرلند': 'IE', 'بلژیک': 'BE', 'لتونی': 'LV', 'لیتوانی': 'LT', 'استونی': 'EE', 'چک': 'CZ', 'مجارستان': 'HU', 'پرتغال': 'PT', 'یونان': 'GR',
};
// two-letter tokens that are much more often ordinary words/abbreviations than countries
const AMBIGUOUS = new Set(['IP', 'TV', 'ID', 'IN', 'IS', 'IT', 'TO', 'AT', 'BE', 'MY', 'ME', 'NO', 'SO', 'AS', 'AM', 'DO', 'BY', 'GO', 'MA', 'PA', 'LA', 'AI', 'IO', 'CC', 'CO', 'WS', 'GB', 'MS', 'PM', 'ST', 'TM', 'TR', 'VP', 'CF', 'CD', 'PC', 'NP', 'GG', 'SS', 'TC', 'TT', 'HR', 'BB', 'SC', 'MP', 'MC', 'CV', 'MM', 'ML', 'AD', 'BD', 'CM', 'FM', 'GP', 'MD', 'MG', 'MK', 'MT', 'NA', 'NC', 'NE', 'PR', 'PS', 'RE', 'SB', 'SD', 'SH', 'SM', 'SV', 'TD', 'TF', 'TG', 'TK', 'TP', 'VC', 'VG', 'ZA'].filter((c) => !['GB', 'TR', 'ZA', 'MD', 'HR', 'AM', 'AT', 'BE', 'IT', 'IN', 'NO', 'IS', 'MY', 'ID'].includes(c)));

function init(a) { assets = a; }
function load() {
  if (CODES) return;
  try { CODES = new Set(Object.keys(JSON.parse(fs.readFileSync(assets.countries, 'utf8')))); } catch { CODES = new Set(['DE', 'NL', 'FI', 'TR', 'RU', 'US', 'GB', 'FR', 'SG', 'JP', 'AE', 'CA', 'SE', 'CH', 'IR']); }
  NAME_MAP = new Map();
  for (const loc of ['en', 'fa']) {
    try { const dn = new Intl.DisplayNames([loc], { type: 'region' }); for (const c of CODES) { const n = dn.of(c); if (n && n !== c) NAME_MAP.set(n.toLowerCase(), c); } } catch { /* small-icu build */ }
  }
  for (const [k, v] of Object.entries(ALIASES)) NAME_MAP.set(k, v);
}

function fromName(name) {
  load();
  const s = String(name || '');
  const m = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/u.exec(s);
  if (m) {
    const code = String.fromCharCode(m[1].codePointAt(0) - 0x1F1E6 + 65, m[2].codePointAt(0) - 0x1F1E6 + 65);
    if (CODES.has(code)) return code;
  }
  const low = s.toLowerCase().replace(/[_|/\\[\](){}:;,.·•\-–—]+/g, ' ').replace(/\s+/g, ' ');
  let best = null; let bestLen = 0;
  for (const [n, c] of NAME_MAP) {
    if (n.length < 3 || n.length <= bestLen) continue;
    const i = low.indexOf(n);
    if (i < 0) continue;
    const before = i === 0 ? ' ' : low[i - 1]; const after = i + n.length >= low.length ? ' ' : low[i + n.length];
    const boundary = (ch) => !/[a-z\u0600-\u06ff]/.test(ch);
    if (boundary(before) && boundary(after)) { best = c; bestLen = n.length; }
  }
  if (best) return best;
  const toks = s.split(/[^A-Za-z]+/).filter((t) => t.length === 2 && t === t.toUpperCase());
  for (const t of toks) if (CODES.has(t) && !AMBIGUOUS.has(t)) return t;
  for (const t of toks) if (CODES.has(t) && ['GB', 'TR', 'IN', 'IT', 'AT', 'BE', 'NO', 'IS', 'MY', 'ID', 'AM', 'MD', 'HR', 'ZA'].includes(t)) return t;
  return null;
}

function lookupIp(ip) {
  if (!readerTried) {
    readerTried = true;
    try { const { Reader } = require('mmdb-lib'); reader = new Reader(fs.readFileSync(assets.mmdb)); } catch { reader = null; }
  }
  if (!reader || net.isIP(ip) !== 4) return null;
  try { const r = reader.get(ip); const c = r && (r.country_code || (r.country && r.country.iso_code)); return c ? String(c).toUpperCase() : null; } catch { return null; }
}

function resolve4(host, timeout = 3000) {
  return new Promise((resolve) => {
    if (net.isIP(host)) { resolve(net.isIP(host) === 4 ? host : null); return; }
    const t = setTimeout(() => resolve(null), timeout);
    dns.lookup(host, { family: 4 }, (err, addr) => { clearTimeout(t); resolve(err ? null : addr); });
  });
}

async function fromAddress(host) {
  const ip = await resolve4(host);
  return ip ? lookupIp(ip) : null;
}

module.exports = { init, fromName, fromAddress, lookupIp };
