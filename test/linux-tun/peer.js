'use strict';
// The fake "internet": a web server and a DNS server that answers every name with 8.8.4.4.
const http = require('http');
const dgram = require('dgram');
http.createServer((req, res) => res.end('tun-ok')).listen(80, '0.0.0.0');
const dns = dgram.createSocket('udp4');
function answer(msg) {
  if (msg.length < 12) return null;
  let off = 12; while (off < msg.length && msg[off] !== 0) off += msg[off] + 1;
  const qtype = msg.readUInt16BE(off + 1); const qend = off + 5;
  const head = Buffer.from(msg.subarray(0, 12)); head.writeUInt16BE(0x8180, 2); head.writeUInt16BE(1, 4); head.writeUInt16BE(qtype === 1 ? 1 : 0, 6); head.writeUInt16BE(0, 8); head.writeUInt16BE(0, 10);
  const parts = [head, msg.subarray(12, qend)];
  if (qtype === 1) parts.push(Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 8, 8, 4, 4]));
  return Buffer.concat(parts);
}
dns.on('message', (msg, rinfo) => { const a = answer(msg); if (a) dns.send(a, rinfo.port, rinfo.address); });
// DNS over TCP (2-byte length prefix)
require('net').createServer((sock) => {
  let buf = Buffer.alloc(0);
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); while (buf.length >= 2 && buf.length >= 2 + buf.readUInt16BE(0)) { const n = buf.readUInt16BE(0); const a = answer(buf.subarray(2, 2 + n)); buf = buf.subarray(2 + n); if (a) { const l = Buffer.alloc(2); l.writeUInt16BE(a.length); sock.write(Buffer.concat([l, a])); } } });
  sock.on('error', () => {});
}).listen(53, '8.8.4.4');
dns.bind(53, '8.8.4.4');
