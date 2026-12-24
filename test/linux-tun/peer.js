'use strict';
// The fake "internet": a web server and a DNS server that answers every name with 8.8.4.4.
const http = require('http');
const dgram = require('dgram');
http.createServer((req, res) => res.end('tun-ok')).listen(80, '0.0.0.0');
const dns = dgram.createSocket('udp4');
dns.on('message', (msg, rinfo) => {
  if (msg.length < 12) return;
  let off = 12; while (off < msg.length && msg[off] !== 0) off += msg[off] + 1;
  const qtype = msg.readUInt16BE(off + 1); const qend = off + 5;
  const head = Buffer.from(msg.subarray(0, 12)); head.writeUInt16BE(0x8180, 2); head.writeUInt16BE(1, 4); head.writeUInt16BE(qtype === 1 ? 1 : 0, 6); head.writeUInt16BE(0, 8); head.writeUInt16BE(0, 10);
  const parts = [head, msg.subarray(12, qend)];
  if (qtype === 1) parts.push(Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 8, 8, 4, 4]));
  dns.send(Buffer.concat(parts), rinfo.port, rinfo.address);
});
dns.bind(53, '8.8.4.4');
