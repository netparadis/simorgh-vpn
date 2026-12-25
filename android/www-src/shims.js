// Minimal browser stand-ins for the few Node built-ins the shared modules touch.
var te = new TextEncoder(); var td = new TextDecoder('utf-8');
function b64ToBytes(s) { var bin = atob(s); var out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
function bytesToB64(b) { var s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
function Buf(bytes) { this.bytes = bytes; }
Buf.prototype.toString = function (enc) { if (enc === 'base64') return bytesToB64(this.bytes); if (enc === 'hex') return Array.prototype.map.call(this.bytes, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); return td.decode(this.bytes); };
var BufferShim = { from: function (v, enc) { if (typeof v === 'string') return new Buf(enc === 'base64' ? b64ToBytes(v) : te.encode(v)); return new Buf(new Uint8Array(v)); }, alloc: function (n, fill) { var b = new Uint8Array(n); if (fill) b.fill(fill); return new Buf(b); } };
if (typeof window.Buffer === 'undefined') window.Buffer = BufferShim;
var Buffer = window.Buffer;
var base = function (p) { return String(p).split(/[\\/]/).pop(); };
var pendingFiles = {};
function isIP(s) { s = String(s); if (/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(s) && s.split('.').every(function (x) { return Number(x) <= 255; })) return 4; if (s.indexOf(':') >= 0 && /^[0-9a-fA-F:.]+$/.test(s)) return 6; return 0; }
var SHIMS = {
  crypto: { randomBytes: function (n) { var b = new Uint8Array(n); (window.crypto || {}).getRandomValues ? window.crypto.getRandomValues(b) : b.forEach(function (_, i) { b[i] = Math.floor(Math.random() * 256); }); return new Buf(b); } },
  path: { join: function () { return Array.prototype.slice.call(arguments).filter(Boolean).join('/').replace(/\/+/g, '/'); }, basename: base, dirname: function (p) { return String(p).replace(/[\\/][^\\/]*$/, ''); }, resolve: function () { return Array.prototype.slice.call(arguments).join('/'); } },
  net: { isIP: isIP },
  dns: { lookup: function (h, o, cb) { cb(new Error('unsupported')); } },
  os: { networkInterfaces: function () { return {}; }, tmpdir: function () { return ''; } },
  fs: {
    existsSync: function (p) { return window.Native.exists(String(p)); },
    readFileSync: function (p) { var n = base(p); if (n === 'countries.json') return JSON.stringify(window.COUNTRIES || {}); var t = window.Native.readFile(n); if (!t) throw new Error('ENOENT ' + n); return t; },
    writeFileSync: function (p, text) { var n = base(p); if (/\.tmp$/.test(n)) pendingFiles[n] = String(text); else window.Native.writeFile(n, String(text)); },
    renameSync: function (a, b) { var n = base(a); if (n in pendingFiles) { window.Native.writeFile(base(b), pendingFiles[n]); delete pendingFiles[n]; } },
    mkdirSync: function () {}, copyFileSync: function () {}, unlinkSync: function () {}, statSync: function () { return { isFile: function () { return true; } }; },
  },
  'mmdb-lib': {}, child_process: {}, events: { EventEmitter: function () {} }, http: {}, https: {}, tls: {}, util: {},
};
var process = { env: {}, platform: 'android' };
