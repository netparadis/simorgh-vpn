'use strict';
// Shared helpers for user-defined routing entries and DNS addresses.
const net = require('net');

function classify(entry) {
  const e = String(entry || '').trim();
  if (!e || e.startsWith('#')) return null;
  const m = /^(geosite|geoip|regexp|full|keyword|domain|ext):(.+)$/i.exec(e);
  if (m) return { kind: m[1].toLowerCase(), value: m[2].trim() };
  const ipPart = e.split('/')[0];
  if (net.isIP(ipPart)) return { kind: 'ip', value: e };
  return { kind: 'domain', value: e.replace(/^\*\./, '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase() };
}

function splitEntries(listOrText) {
  const arr = Array.isArray(listOrText) ? listOrText : String(listOrText || '').split(/[\s,;]+/);
  return arr.map(classify).filter(Boolean);
}

// -> { type: 'https'|'tls'|'tcp'|'udp'|'quic'|'local', host, port, path }
function parseDns(addr) {
  const a = String(addr || '').trim();
  if (!a || /^(local|localhost|system)$/i.test(a)) return { type: 'local' };
  let m = /^(https|h3|tls|tcp|udp|quic):\/\/(\[[^\]]+\]|[^/:]+)(?::(\d+))?(\/.*)?$/i.exec(a);
  if (m) {
    const type = m[1].toLowerCase();
    return { type, host: m[2].replace(/^\[|\]$/g, ''), port: m[3] ? parseInt(m[3], 10) : undefined, path: m[4] || (type === 'https' || type === 'h3' ? '/dns-query' : undefined) };
  }
  m = /^(\[[^\]]+\]|[^/:]+)(?::(\d+))?$/.exec(a);
  if (m) return { type: 'udp', host: m[1].replace(/^\[|\]$/g, ''), port: m[2] ? parseInt(m[2], 10) : undefined };
  return { type: 'udp', host: a };
}

module.exports = { classify, splitEntries, parseDns };
