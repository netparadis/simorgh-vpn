'use strict';
window.__errors = [];
window.addEventListener('error', (e) => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason && e.reason.message || e.reason)));
(function () {
  const { t, num } = window.I18N;
  // every IPC failure is surfaced; nothing fails silently
  const api = { on: window.api.on, invoke: (...a) => window.api.invoke(...a).catch((e) => { toast('err', t('eERROR'), String(e && e.message || e).replace(/^Error invoking remote method 'app': /, '').slice(0, 200)); return null; }) };
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, cls) => `<svg class="ic ${cls || ''}" viewBox="0 0 24 24">${window.ICONS[n] || ''}</svg>`;
  const LOGO = '<svg viewBox="0 0 256 256"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8090ff"/><stop offset="1" stop-color="#4a3fe0"/></linearGradient></defs><rect rx="62" fill="url(#lg)"/><path d="M58 180C58 106 116 62 200 60c-30 20-50 46-56 78Z" fill="#fff"/><path d="M80 196c14-42 52-66 108-72-26 18-42 40-46 66Z" fill="#fff" opacity=".78"/><path d="M110 206c16-24 40-34 72-36-18 12-26 26-28 40Z" fill="#fff" opacity=".55"/><circle cx="74" cy="200" r="13" fill="#2ee6a6"/></svg>';

  const S = {
    data: null, status: { state: 'disconnected' }, view: 'home', filter: 'all', query: '', sortPing: false,
    pinging: new Set(), pingRunning: false, hist: { up: [], down: [] }, stats: { up: 0, down: 0, totalUp: 0, totalDown: 0 },
    subpage: null, busySubs: new Set(), noNetToastFor: 0, map: null,
  };
  const st = () => S.data.settings;
  const profiles = () => S.data.profiles;
  const selected = () => profiles().find((p) => p.id === S.data.selectedId) || null;
  const isWin = () => S.data.platform === 'win32';
  const isAnd = () => S.data.platform === 'android';
  const isMac = () => S.data.platform === 'darwin';

  // ---------- helpers ----------
  function flagHtml(code, cls) {
    const c = code && window.COUNTRIES[code] ? code.toLowerCase() : null;
    return `<span class="flag ${cls || ''}">${c ? `<img src="assets/flags/${c}.svg" alt="">` : ic('globe')}</span>`;
  }
  // speeds are shown in bytes per second (KB/s, MB/s), like download managers do
  function fmtSpeed(bytesPerSec) {
    const b = Math.max(0, bytesPerSec || 0);
    if (b >= 1048576) { const v = b / 1048576; return { v: v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2), u: 'MB/s' }; }
    return { v: Math.round(b / 1024), u: 'KB/s' };
  }
  function fmtBytes(b) {
    if (!b) return '0 MB';
    if (b >= 1 << 30) return (b / (1 << 30)).toFixed(2) + ' GB';
    if (b >= 1 << 20) return (b / (1 << 20)).toFixed(1) + ' MB';
    return Math.max(1, Math.round(b / 1024)) + ' KB';
  }
  function fmtGb(b) { if (b >= 1 << 30) return num((b / (1 << 30)).toFixed(b >= 10 * (1 << 30) ? 0 : 1)) + ' GB'; return num(Math.round(b / (1 << 20))) + ' MB'; }
  function fmtTimer(ms) { const s = Math.max(0, Math.floor(ms / 1000)); const p = (n) => String(n).padStart(2, '0'); return num(`${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`); }
  function ago(ts) {
    if (!ts) return t('never');
    const m = Math.floor((Date.now() - ts) / 60000);
    if (m < 1) return t('justNow'); if (m < 60) return t('minAgo', { n: num(m) });
    const h = Math.floor(m / 60); if (h < 24) return t('hourAgo', { n: num(h) });
    return t('dayAgo', { n: num(Math.floor(h / 24)) });
  }
  function pingLevel(ms) { if (ms == null || ms < 0) return 0; if (ms < 150) return 4; if (ms < 350) return 3; if (ms < 700) return 2; return 1; }
  function pingHtml(p) {
    if (S.pinging.has(p.id)) return `<span class="spinner"></span>`;
    if (!p.supported) return `<span class="badge gray">${t('unsupported')}</span>`;
    if (p.ping == null) return '';
    if (p.ping < 0) return `<span class="badge red">${t('noResponse')}</span>`;
    const l = pingLevel(p.ping);
    return `<span class="badge ${l >= 3 ? 'green' : l === 2 ? 'amber' : 'red'}">${num(p.ping)} ms</span>`;
  }
  function locName(p) { return p.country ? window.I18N.country(p.country) : p.name; }
  function ripple(e) {
    const el = e.target.closest('.rp, .btn, .nav-btn, .icon-btn, .opt, .fab, .head-btn, .srow.click');
    if (!el || document.documentElement.classList.contains('reduce')) return;
    const r = el.getBoundingClientRect(); const d = Math.max(r.width, r.height);
    const sp = document.createElement('span'); sp.className = 'ripple';
    sp.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.appendChild(sp); setTimeout(() => sp.remove(), 600);
  }

  // ---------- toasts & dialogs ----------
  function toast(kind, title, sub, action) {
    const el = document.createElement('div'); el.className = 'toast ' + (kind || '');
    el.innerHTML = `<span class="t-ic">${ic(kind === 'err' ? 'circle-alert' : kind === 'info' ? 'info' : 'check')}</span><div class="t-main"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>${action ? `<button class="t-act">${esc(action.label)}</button>` : ''}`;
    if (action) $('.t-act', el).onclick = () => { action.fn(); close(); };
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 260); };
    $('#toasts').appendChild(el);
    while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
    setTimeout(close, action ? 6500 : 3400);
  }
  let overlay = null;
  function closeOverlay() { if (!overlay) return; const o = overlay; overlay = null; o.classList.remove('open'); setTimeout(() => o.remove(), 320); }
  function openOverlay(html, center) {
    if (overlay) { overlay.remove(); overlay = null; }
    closeMenu();
    const sc = document.createElement('div'); sc.className = 'scrim' + (center ? ' center' : '');
    sc.innerHTML = html;
    sc.addEventListener('mousedown', (e) => { if (e.target === sc) closeOverlay(); });
    $('#app').appendChild(sc); overlay = sc;
    requestAnimationFrame(() => requestAnimationFrame(() => sc.classList.add('open')));
    const f = $('[autofocus]', sc); if (f) setTimeout(() => f.focus(), 120);
    return sc;
  }
  function confirmDlg(text, okLabel, danger) {
    return new Promise((resolve) => {
      const sc = openOverlay(`<div class="dialog"><p style="font-size:15px;color:var(--text);font-weight:600">${esc(text)}</p><div class="actions"><button class="btn ghost sm" data-x="0">${t('cancel')}</button><button class="btn ${danger ? 'danger' : 'primary'} sm" data-x="1">${esc(okLabel || t('ok'))}</button></div></div>`, true);
      sc.addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (b) { closeOverlay(); resolve(b.dataset.x === '1'); } });
    });
  }
  let menuEl = null;
  function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
  function openMenu(anchor, items) {
    closeMenu();
    const m = document.createElement('div'); m.className = 'menu';
    m.innerHTML = items.map((it) => (it === '-' ? '<hr>' : `<button class="${it.danger ? 'danger' : ''}" data-k="${it.k}">${ic(it.icon)}<span>${esc(it.label)}</span></button>`)).join('');
    document.body.appendChild(m); menuEl = m;
    const r = anchor.getBoundingClientRect(); const mw = m.offsetWidth; const mh = m.offsetHeight;
    let x = r.left; if (x + mw > innerWidth - 8) x = innerWidth - mw - 8; if (x < 8) x = 8;
    let y = r.bottom + 4; if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 4);
    m.style.left = x + 'px'; m.style.top = y + 'px';
    m.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (!b) return; const it = items.find((i) => i !== '-' && i.k === b.dataset.k); closeMenu(); if (it) it.fn(); });
  }

  // ---------- connection ----------
  function showConnError(r) {
    const code = r.code || 'ERROR';
    if (code === 'NO_PROFILE') { toast('info', t('eNO_PROFILE')); openAdd(); return; }
    const needAdmin = code === 'NEED_ADMIN'; const tunFail = code === 'TUN_FAILED';
    const msg = t('e' + code) === 'e' + code ? t('eERROR') : t('e' + code);
    const sc = openOverlay(`<div class="dialog"><h3>${ic(needAdmin ? 'shield-alert' : 'triangle-alert')}${t('errTitle')}</h3><p>${esc(msg)}</p>${tunFail ? `<p style="font-size:12.5px;line-height:1.9">${t('tunHelp')}</p>` : ''}${r.detail && !needAdmin ? `<pre>${esc(String(r.detail).slice(0, 900))}</pre>` : ''}<div class="actions">${tunFail ? `<button class="btn tonal sm" data-x="diag">${ic('copy')}${t('copyDiag')}</button><button class="btn tonal sm" data-x="repair">${ic('bolt')}${t('tunRepair')}</button><button class="btn primary sm" data-x="proxy">${t('useProxyMode')}</button>` : ''}${!needAdmin && !tunFail ? `<button class="btn ghost sm" data-x="logs">${t('sLogs')}</button>` : ''}<button class="btn ghost sm" data-x="close">${t('close')}</button>${needAdmin ? `<button class="btn primary sm" data-x="admin">${ic('shield-check')}${t('relaunchAdmin')}</button>` : ''}</div></div>`, true);
    sc.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === 'diag') { const logs = await api.invoke('logs:get') || []; await api.invoke('clipboard:write', logs.map((l) => l.text).join('\n')); toast('ok', t('copied'), t('diagCopied')); return; }
      closeOverlay();
      if (b.dataset.x === 'logs') { go('settings'); openSub('logs'); }
      if (b.dataset.x === 'admin') { const x = await api.invoke('admin:relaunch', true) || {}; if (!x.ok && x.error === 'dev') toast('info', t('devOnly')); }
      if (b.dataset.x === 'proxy') { await setS({ mode: 'proxy' }); updateHome(); toggleConn(); }
      if (b.dataset.x === 'repair') { toast('info', t('tunRepairing')); const x = await api.invoke('tun:repair'); if (x && x.ok) { toast('ok', t('tunRepaired')); toggleConn(); } else toast('err', t('eERROR'), x && x.error); }
    });
  }
  async function toggleConn() {
    const s = S.status.state;
    if (s === 'connected' || s === 'connecting') { await api.invoke('conn:disconnect'); return; }
    if (s === 'disconnecting') return;
    if (!profiles().length) { openAdd(); return; }
    const r = await api.invoke('conn:connect', S.data.selectedId);
    if (r && !r.ok) showConnError(r);
  }
  async function selectProfile(id, connectNow) {
    const r = await api.invoke('profiles:select', id);
    if (r && r.ok === false && r.code) { showConnError(r); return; }
    if (connectNow) { go('home'); if (S.status.state === 'disconnected') { const x = await api.invoke('conn:connect', id); if (x && !x.ok) showConnError(x); } }
  }
  async function setS(patch) {
    Object.assign(S.data.settings, patch);
    const r = await api.invoke('settings:set', patch);
    if (r && r.reconnected) { if (r.connect && r.connect.ok) toast('ok', t('reconnected')); else if (r.connect) showConnError(r.connect); }
    if (r && r.ksRelease) toast(r.ksRelease.ok ? 'ok' : 'err', t(r.ksRelease.ok ? 'ksReleased' : 'ksReleaseFail'));
  }

  // ---------- import ----------
  function reportImport(r) {
    if (!r || r.canceled) return;
    if (r.subscriptionUrl) { openSubDialog(r.subscriptionUrl); return; }
    if (r.notFound) { toast('err', t('qrNotFound')); return; }
    if (r.added > 0) {
      toast('ok', r.dup ? t('addedDup', { n: num(r.added), d: num(r.dup) }) : t('added', { n: num(r.added) }));
      closeOverlay(); S.filter = 'all'; go('locations');
      if (st().pingMode && r.added <= 60) setTimeout(() => api.invoke('ping:run', null), 400);
    } else if (r.dup) toast('info', t('allDup'));
    else if (r.errors && r.errors.length) {
      const e = r.errors[0]; const m = /unsupported protocol: (.+)/.exec(e.error || '');
      toast('err', t('linkNotAdded'), m ? t('protoUnsupported', { p: m[1] }) : e.error);
    } else toast('err', t('nothingValid'));
  }
  async function openAdd() {
    const peek = await api.invoke('clipboard:peek').catch(() => null);
    let clip = '';
    if (peek && peek.kind === 'config') {
      clip = `<div class="clip-card"><div class="clip-head"><span>${ic('clipboard')}${t('foundInClipboard')}</span><span class="badge green">${peek.count > 1 ? t('nConfigs', { n: num(peek.count) }) : t('valid')}</span></div><div class="clip-body">${flagHtml(peek.country)}<div class="clip-info"><b>${esc(peek.name)}</b><small>${esc(peek.desc)} · ${esc(peek.address)}</small></div><button class="btn primary sm" data-act="add-clip">${t('add')}</button></div></div>`;
    } else if (peek && peek.kind === 'sub') {
      clip = `<div class="clip-card"><div class="clip-head"><span>${ic('clipboard')}${t('foundInClipboard')}</span><span class="badge blue">${t('subLinkFound')}</span></div><div class="clip-body"><span class="tile">${ic('link')}</span><div class="clip-info"><small style="font-size:12px">${esc(peek.url)}</small></div><button class="btn primary sm" data-act="add-clip">${t('add')}</button></div></div>`;
    }
    const opt = (act, icon, color, title, sub) => `<button class="opt" data-act="${act}"><span class="tile ${color}">${ic(icon)}</span><span class="opt-main"><b>${t(title)}</b><small>${t(sub)}</small></span>${ic('chevron-left', 'flip-ltr')}</button>`;
    openOverlay(`<div class="sheet"><h2>${t('addConfig')}</h2><p class="sub">${t('addConfigSub')}</p>${clip}
      ${clip ? '' : opt('add-clip', 'clipboard-paste', '', 'pasteClipboard', 'pasteClipboardSub')}
      ${opt('add-sub', 'link', '', 'subLink', 'subLinkSub')}
      ${isAnd() ? '' : opt('add-screen', 'scan-line', 'green', 'scanScreen', 'scanScreenSub')}
      ${isAnd() ? '' : opt('add-qrimg', 'image', 'amber', 'qrImage', 'qrImageSub')}
      ${opt('add-manual', 'code', 'orange', 'manual', 'manualSub')}
      ${opt('add-warp', 'zap', 'green', 'warpTitle', 'warpSub')}
      ${isAnd() ? opt('add-camera', 'scan-line', 'green', 'scanCamera', 'scanCameraSub') : opt('add-file', 'folder-open', '', 'fromFile', 'fromFileSub')}</div>`);
  }
  function openManual() {
    const sc = openOverlay(`<div class="dialog"><h3 style="margin-bottom:12px">${t('manualTitle')}</h3><textarea class="textarea" autofocus placeholder="${esc(t('manualPh'))}"></textarea><div class="actions" style="margin-top:14px"><button class="btn tonal sm" data-x="p" style="margin-inline-end:auto">${ic('clipboard-paste')}${t('paste')}</button><button class="btn ghost sm" data-x="0">${t('cancel')}</button><button class="btn primary sm" data-x="1">${t('import')}</button></div></div>`, true);
    sc.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === '0') { closeOverlay(); return; }
      if (b.dataset.x === 'p') { const tx = await api.invoke('clipboard:read'); if (tx) $('textarea', sc).value = tx; return; }
      const v = $('textarea', sc).value; if (!v.trim()) return;
      reportImport(await api.invoke('import:text', v));
    });
  }
  function openSubDialog(url, sub) {
    const sc = openOverlay(`<div class="dialog"><h3 style="margin-bottom:14px">${sub ? t('editSub') : t('addSub')}</h3>
      <label class="field"><span>${t('subUrl')}</span><input class="input ltr" id="suUrl" ${sub ? '' : 'autofocus'} value="${esc(url || (sub && sub.url) || '')}" placeholder="https://"></label>
      <label class="field"><span>${t('subName')}</span><input class="input" id="suName" value="${esc((sub && sub.name) || '')}"></label>
      <div class="actions"><button class="btn ghost sm" data-x="0">${t('cancel')}</button><button class="btn primary sm" data-x="1">${sub ? t('save') : t('addSub')}</button></div></div>`, true);
    sc.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === '0') { closeOverlay(); return; }
      const u = $('#suUrl', sc).value.trim(); const n = $('#suName', sc).value.trim();
      if (sub) { await api.invoke('subs:edit', sub.id, { name: n, url: u }); closeOverlay(); return; }
      if (!/^https?:\/\/\S+$/i.test(u)) { toast('err', t('badUrl')); return; }
      b.disabled = true; b.innerHTML = `<span class="spinner"></span>${t('updating')}`;
      const r = await api.invoke('subs:add', { url: u, name: n }) || { ok: false };
      if (r.ok) { closeOverlay(); toast('ok', t('subUpdated', { n: num(r.count) })); S.filter = 'sub:' + r.id; go('locations'); setTimeout(() => api.invoke('ping:run', null), 400); } else {
        b.disabled = false; b.textContent = t('addSub');
        toast('err', r.code === 'DUP' ? t('subDup') : r.code === 'BAD_URL' ? t('badUrl') : r.code === 'SUB_EMPTY' ? t('nothingValid') : t('subFailed'), r.code === 'FETCH' ? r.detail : '');
      }
    });
  }
  // ---- field-by-field config editor
  const SS_METHODS = ['aes-128-gcm', 'aes-256-gcm', 'chacha20-ietf-poly1305', 'xchacha20-ietf-poly1305', '2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305', 'none'];
  const FPS = ['chrome', 'firefox', 'safari', 'ios', 'android', 'edge', 'random', 'randomized'];
  const STREAM = ['vless', 'vmess', 'trojan', 'shadowsocks'];
  async function openEdit(id) {
    const d = await api.invoke('profiles:fields', id);
    if (!d) { openEditRaw(id); return; }
    const f = d.fields; const proto = f.protocol; let bad = new Set();
    const txt = (key, label, o = {}) => `<label class="field${o.cls ? ' ' + o.cls : ''}"><span class="${bad.has(key) ? 'bad' : ''}">${esc(label)}</span>${o.area ? `<textarea class="textarea" data-f="${key}" style="height:74px">${esc(f[key] || '')}</textarea>` : `<input class="input ${o.rtl ? '' : 'ltr'}" data-f="${key}" value="${esc(f[key] || '')}" placeholder="${esc(o.ph || '')}" ${o.num ? 'inputmode="numeric"' : ''}>`}</label>`;
    const sel = (key, label, opts, o = {}) => { const cur = f[key] || ''; const all = opts.some((x) => x[0] === cur) ? opts : opts.concat([[cur, cur]]); return `<label class="field${o.cls ? ' ' + o.cls : ''}"><span>${esc(label)}</span><select class="input" data-f="${key}" data-re="1">${all.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`; };
    const tog = (key, label) => `<div class="ed-sw"><span>${esc(label)}</span><span class="switch ${f[key] === '1' ? 'on' : ''}" data-tog="${key}"></span></div>`;
    const seg = (key, opts) => `<div class="seg" style="margin-bottom:12px">${opts.map(([v, l]) => `<button class="${(f[key] || opts[0][0]) === v ? 'active' : ''}" data-seg="${key}" data-v="${v}">${l}</button>`).join('')}</div>`;
    const same = (...a) => a.map((x) => [x, x]);
    const two = (a, b) => `<div class="ed-two">${a}${b}</div>`;
    const sec = (title, body) => `<div class="ed-sec">${esc(title)}</div><div class="ed-box">${body}</div>`;
    const none = t('optNone');
    function body() {
      let id2 = '';
      if (proto === 'vless') id2 = txt('uuid', 'UUID') + two(txt('encryption', 'Encryption'), sel('flow', 'Flow', [['', none]].concat(same('xtls-rprx-vision', 'xtls-rprx-vision-udp443'))));
      else if (proto === 'vmess') id2 = txt('uuid', 'UUID') + two(sel('security', t('fCipher'), same('auto', 'aes-128-gcm', 'chacha20-poly1305', 'none', 'zero')), txt('alterId', 'Alter ID', { num: 1 }));
      else if (proto === 'trojan') id2 = txt('password', t('fPassword'));
      else if (proto === 'shadowsocks') id2 = sel('method', t('fCipher'), SS_METHODS.map((x) => [x, x])) + txt('password', t('fPassword'));
      else if (proto === 'socks') id2 = txt('username', t('fUsername')) + txt('password', t('fPassword'));
      else if (proto === 'hysteria2') id2 = txt('password', t('fPassword')) + sel('hy2.obfs', 'Obfs', [['', none], ['salamander', 'salamander']]) + (f['hy2.obfs'] ? txt('hy2.obfsPassword', 'Obfs password') : '') + txt('hy2.ports', t('fPortHopping'), { ph: '20000-30000' }) + two(txt('hy2.upMbps', 'Up (Mbps)', { num: 1 }), txt('hy2.downMbps', 'Down (Mbps)', { num: 1 }));
      else if (proto === 'tuic') id2 = txt('uuid', 'UUID') + txt('password', t('fPassword')) + two(sel('tuic.congestion', 'Congestion', same('bbr', 'cubic', 'new_reno')), sel('tuic.udpRelayMode', 'UDP relay', same('native', 'quic')));
      else if (proto === 'wireguard') id2 = txt('wg.privateKey', 'Private key') + txt('wg.publicKey', 'Peer public key') + txt('wg.presharedKey', 'Pre-shared key') + txt('wg.addresses', t('fWgAddresses'), { ph: '10.0.0.2/32, fd00::2/128' }) + two(txt('wg.mtu', 'MTU', { num: 1 }), txt('wg.reserved', 'Reserved', { ph: '0,0,0' })) + tog('wg.noise', t('fNoise'));
      let h = (d.sub ? `<div class="ed-note">${ic('info')}<span>${t('editSubNote')}</span></div>` : '')
        + sec(t('secServer'), txt('name', t('name'), { rtl: 1 }) + `<div class="ed-two">${txt('address', t('fAddress'), { cls: 'wide' })}${txt('port', t('fPort'), { num: 1 })}</div>`)
        + sec(t('secIdentity'), id2);
      if (STREAM.includes(proto)) {
        const tt = f['transport.type'] || 'tcp'; let tr2 = sel('transport.type', t('fNetwork'), [['tcp', 'TCP'], ['ws', 'WebSocket'], ['grpc', 'gRPC'], ['httpupgrade', 'HTTPUpgrade'], ['xhttp', 'XHTTP'], ['h2', 'HTTP/2'], ['kcp', 'mKCP']]);
        const hp = txt('transport.host', 'Host') + txt('transport.path', 'Path', { ph: '/' });
        if (tt === 'ws' || tt === 'httpupgrade' || tt === 'h2') tr2 += hp;
        else if (tt === 'xhttp') tr2 += hp + sel('transport.mode', 'Mode', same('auto', 'packet-up', 'stream-up', 'stream-one')) + txt('transport.extra', 'Extra (JSON)', { area: 1 });
        else if (tt === 'grpc') tr2 += txt('transport.serviceName', 'Service name') + txt('transport.authority', 'Authority') + tog('transport.multiMode', 'Multi mode');
        else if (tt === 'kcp') tr2 += sel('transport.headerType', 'Header', same('none', 'srtp', 'utp', 'wechat-video', 'dtls', 'wireguard', 'dns')) + txt('transport.seed', 'Seed');
        else tr2 += sel('transport.headerType', 'Header', [['none', none], ['http', 'HTTP']]) + (f['transport.headerType'] === 'http' ? hp : '');
        const st = f['tls.type'] || 'none';
        let se = seg('tls.type', proto === 'shadowsocks' ? [['none', 'None'], ['tls', 'TLS']] : [['none', 'None'], ['tls', 'TLS'], ['reality', 'Reality']]);
        if (st === 'tls' || st === 'reality') se += txt('tls.sni', 'SNI') + two(sel('tls.fingerprint', 'Fingerprint', [['', t('fpDefault')]].concat(FPS.map((x) => [x, x]))), st === 'tls' ? txt('tls.alpn', 'ALPN', { ph: 'h2,http/1.1' }) : '');
        if (st === 'tls') se += tog('tls.allowInsecure', t('aInsecure'));
        if (st === 'reality') se += txt('tls.publicKey', 'Public key') + two(txt('tls.shortId', 'Short ID'), txt('tls.spiderX', 'SpiderX'));
        h += sec(t('secTransport'), tr2) + sec(t('secSecurity'), se);
      } else if (proto === 'hysteria2' || proto === 'tuic') {
        h += sec(t('secSecurity'), txt('tls.sni', 'SNI') + txt('tls.alpn', 'ALPN', { ph: 'h3' }) + (proto === 'hysteria2' ? txt('tls.pinSHA256', 'Pin SHA-256') : '') + tog('tls.allowInsecure', t('aInsecure')) + (proto === 'tuic' ? tog('tls.disableSni', 'Disable SNI') : ''));
      }
      return h + `<button class="ed-link rp" data-x="raw">${ic('link')}<span>${t('editAsLink')}</span></button>`;
    }
    const sc = openOverlay(`<div class="dialog ed"><h3 style="margin-bottom:6px">${t('editTitle')}<small class="ed-proto">${esc(proto === 'shadowsocks' ? 'Shadowsocks' : proto.toUpperCase())}</small></h3><div class="ed-body">${body()}</div><div class="ed-err" hidden></div>
      <div class="actions" style="margin-top:12px"><button class="btn ghost sm" data-x="0">${t('cancel')}</button><button class="btn primary sm" data-x="1">${t('save')}</button></div></div>`, true);
    const redraw = () => { const b = $('.ed-body', sc); const y = b.scrollTop; b.innerHTML = body(); b.scrollTop = y; };
    const err = (m) => { const e = $('.ed-err', sc); e.hidden = !m; e.textContent = m || ''; };
    sc.addEventListener('input', (e) => { const el = e.target.closest('[data-f]'); if (!el) return; f[el.dataset.f] = el.value; err(''); if (el.dataset.re) redraw(); });
    sc.addEventListener('click', async (e) => {
      const tg = e.target.closest('[data-tog]'); if (tg) { f[tg.dataset.tog] = f[tg.dataset.tog] === '1' ? '' : '1'; tg.classList.toggle('on'); return; }
      const sg = e.target.closest('[data-seg]'); if (sg) { f[sg.dataset.seg] = sg.dataset.v; redraw(); return; }
      const b = e.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === '0') { closeOverlay(); return; }
      if (b.dataset.x === 'raw') { openEditRaw(id); return; }
      const need = ['address']; const port = parseInt(f.port, 10);
      if (proto === 'vless' || proto === 'vmess' || proto === 'tuic') need.push('uuid');
      if (proto === 'trojan' || proto === 'shadowsocks') need.push('password');
      if (proto === 'wireguard') need.push('wg.privateKey', 'wg.publicKey');
      if (STREAM.includes(proto) && f['tls.type'] === 'reality') need.push('tls.publicKey');
      bad = new Set(need.filter((k) => !String(f[k] || '').trim())); if (!(port > 0 && port < 65536)) bad.add('port');
      if (bad.size) { redraw(); err(t('fixFields')); return; }
      const r = await api.invoke('profiles:editFields', id, f) || { ok: false };
      if (r.ok) { closeOverlay(); if (r.code !== 'SAME') toast('ok', t(r.code === 'COPIED' ? 'savedAsCopy' : 'saved')); } else err(t('linkNotAdded') + (r.error ? ' (' + r.error + ')' : ''));
    });
  }
  async function openEditRaw(id) {
    const d = await api.invoke('profiles:raw', id); if (!d) return;
    const sc = openOverlay(`<div class="dialog"><h3 style="margin-bottom:14px">${t('editTitle')}</h3>
      <label class="field"><span>${t('name')}</span><input class="input" id="edName" value="${esc(d.name)}"></label>
      <label class="field"><span>${t('linkOrJson')}</span><textarea class="textarea" id="edRaw">${esc(d.raw)}</textarea></label>
      <div class="actions"><button class="btn ghost sm" data-x="0">${t('cancel')}</button><button class="btn primary sm" data-x="1">${t('save')}</button></div></div>`, true);
    sc.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === '0') { closeOverlay(); return; }
      const r = await api.invoke('profiles:edit', id, { name: $('#edName', sc).value, raw: $('#edRaw', sc).value }) || { ok: false };
      if (r.ok) closeOverlay(); else toast('err', t('linkNotAdded'), r.error);
    });
  }
  async function openQr(id) {
    const r = await api.invoke('profiles:qr', id);
    if (!r) return; if (r.tooLong) { toast('err', t('qrTooLong')); return; }
    const sc = openOverlay(`<div class="dialog" style="text-align:center"><h3 style="justify-content:center;margin-bottom:12px">${esc(r.name)}</h3><div class="qr-box"><img src="${r.dataUrl}" alt="QR"></div><div class="actions" style="justify-content:center"><button class="btn tonal sm" data-x="copy">${ic('copy')}${t('copyLink')}</button><button class="btn ghost sm" data-x="close">${t('close')}</button></div></div>`, true);
    sc.addEventListener('click', async (e) => { const b = e.target.closest('[data-x]'); if (!b) return; if (b.dataset.x === 'copy') { await api.invoke('profiles:export', [id]); toast('ok', t('copied')); } closeOverlay(); });
  }

  // ---------- HOME ----------
  function renderHome() {
    $('#v-home').innerHTML = `
      <canvas id="map"></canvas><div id="mapLabel" class="pill" style="position:absolute;top:0;left:0;z-index:2;height:30px;padding:0 11px;font-size:12px;display:none;pointer-events:none;gap:7px"></div><div id="mapCard" class="map-card"></div>
      <div class="home-top"><div class="brand">${LOGO}<span>${t('appName')}</span></div>
        <div class="top-actions"><button class="icon-btn surface" data-act="theme" id="btnTheme"></button><button class="icon-btn surface" data-act="lang">${window.I18N.lang === 'fa' ? 'EN' : 'فا'}</button></div></div>
      <div class="pill-wrap"><div class="pill" id="pill"></div><div id="ksBanner"></div></div>
      <div class="home-spacer"></div>
      <div class="home-card" id="homeCard">
        <div class="power-wrap" id="powerWrap">
          <svg class="power-ring" viewBox="0 0 148 148"><circle class="track" cx="74" cy="74" r="64"/><circle class="prog" cx="74" cy="74" r="64" style="stroke-dasharray:402;"/></svg>
          <button class="power rp" data-act="toggle" id="power">${ic('power')}<span id="powerLbl"></span></button>
        </div>
        <div class="sel" data-act="go-locations" id="sel"></div>
        <div class="seg home-seg" id="modeSeg"></div>
        <div class="stats">
          <div class="stat down"><div class="stat-cap">${ic('arrow-down')}${t('download')}</div><div class="stat-val"><span id="dv">0</span><small id="du">KB/s</small></div><svg class="spark" id="spDown" viewBox="0 0 200 34" preserveAspectRatio="none"></svg></div>
          <div class="stat up"><div class="stat-cap">${ic('arrow-up')}${t('upload')}</div><div class="stat-val"><span id="uv">0</span><small id="uu">KB/s</small></div><svg class="spark" id="spUp" viewBox="0 0 200 34" preserveAspectRatio="none"></svg></div>
        </div>
        <div class="home-links"><button class="usage-link rp" data-act="usage">${ic('chart-column')}<span>${t('usage')}</span><b id="usageToday"></b></button>
        <button class="usage-link rp" data-act="speed">${ic('gauge')}<span>${t('speedTitle')}</span></button></div>
      </div>`;
    S.map = new window.WorldMap($('#map'), $('#mapLabel'));
    S.map.onPick = (code) => openMapCard(code);
    S.map.onFollow = placeMapCard;
    S.mapCard = null;
    updateHome(); layoutMap(); S.map.start();
  }
  // ---- the small card of one country on the map
  function countryConfigs(code) { return profiles().filter((p) => p.country === code && p.supported !== false); }
  function mapCardHtml(code) {
    const list = countryConfigs(code); if (!list.length) return '';
    const pings = list.map((p) => p.ping).filter((x) => x > 0); const best = pings.length ? Math.min(...pings) : 0;
    const here = S.status.state === 'connected' && list.some((p) => p.id === S.status.profileId);
    const busy = S.status.state === 'connecting' || S.bestRunning;
    return `<img class="mc-flag" src="assets/flags/${code.toLowerCase()}.svg" alt=""><div class="mc-main"><b>${esc(window.I18N.country(code))}</b><small>${t('nConfigs', { n: num(list.length) })}${best ? ` · <bdi class="ltr">${num(best)}ms</bdi>` : ''}</small></div>
      ${here ? `<span class="badge green">${t('connected')}</span>` : `<button class="btn primary sm" data-act="map-connect" data-v="${code}" ${busy ? 'disabled' : ''}>${t('connect')}</button>`}`;
  }
  function openMapCard(code) {
    const el = $('#mapCard'); if (!el || !S.map) return;
    const html = code ? mapCardHtml(code) : '';
    if (!html) { S.mapCard = null; el.classList.remove('open'); S.map.setFollow(null); return; }
    S.mapCard = code; el.innerHTML = html; el.classList.add('open'); S.map.setFollow(code);
  }
  function refreshMapCard() { if (!S.mapCard) return; const el = $('#mapCard'); const html = mapCardHtml(S.mapCard); if (!el || !html) { openMapCard(null); return; } if (el.innerHTML !== html) el.innerHTML = html; }
  function placeMapCard(pt) {
    const el = $('#mapCard'); if (!el || !S.mapCard) return;
    const w = el.offsetWidth || 220; const h = el.offsetHeight || 56;
    const x = Math.max(10, Math.min(pt.w - w - 10, pt.x - w / 2));
    // above the dot when there is room, otherwise below it
    let y = pt.y - h - (pt.sel ? 104 : 16); if (y < pt.top - 30) y = pt.y + 16;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  async function mapConnect(code) {
    const ids = countryConfigs(code).map((p) => p.id); if (!ids.length || S.bestRunning) return;
    const r = await api.invoke('conn:best', ids) || {};
    if (r.ok) { toast('ok', t('bestDone').replace('{name}', r.name || '').replace('{ms}', num(r.ms || 0))); openMapCard(null); } else if (r.code === 'NONE_WORKING') toast('err', t('bestNone')); else if (r.code && r.code !== 'BUSY') showConnError(r);
  }
  function youLoc() {
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '');
    const map = { 'Asia/Tehran': 'IR', 'Asia/Dubai': 'AE', 'Europe/Istanbul': 'TR', 'Europe/Berlin': 'DE', 'Europe/London': 'GB', 'Europe/Paris': 'FR', 'Europe/Moscow': 'RU', 'Asia/Baghdad': 'IQ', 'Asia/Kabul': 'AF', 'Asia/Yerevan': 'AM', 'Asia/Baku': 'AZ', 'America/New_York': 'US', 'America/Toronto': 'CA', 'Asia/Kolkata': 'IN', 'Europe/Amsterdam': 'NL', 'Europe/Stockholm': 'SE' };
    const c = map[tz] || 'IR'; const ll = c === 'IR' ? [35.7, 51.4] : c === 'US' ? [40.7, -74] : window.COUNTRIES[c] || [35.7, 51.4];
    return { lat: ll[0], lon: ll[1] };
  }
  function layoutMap() {
    if (!S.map || S.view !== 'home') return;
    const card = $('#homeCard'); const v = $('#v-home');
    if (!card) return;
    S.map.resize();
    S.map.setViewport(100, Math.max(260, card.offsetTop - 10 + 0 * v.offsetHeight));
  }
  function updateMap() {
    if (!S.map) return;
    const sel = selected(); const seen = new Map();
    for (const p of profiles()) {
      if (!p.country || !window.COUNTRIES[p.country]) continue;
      const cur = seen.get(p.country); const score = (p.id === S.data.selectedId ? -1e9 : 0) + (p.favorite ? -1e6 : 0) + (p.ping > 0 ? p.ping : 5e5);
      if (!cur || score < cur.score) seen.set(p.country, { score, p });
    }
    let pins = [...seen.entries()].sort((a, b) => a[1].score - b[1].score).slice(0, 40).map(([code]) => ({ code, lat: window.COUNTRIES[code][0], lon: window.COUNTRIES[code][1] }));
    const selCode = sel && sel.country && window.COUNTRIES[sel.country] ? sel.country : null;
    const on = S.status.state === 'connected';
    const ms = sel && sel.ping > 0 ? `<b class="ltr" style="color:var(--green-text)">${num(sel.ping)}ms</b>` : '';
    const labelHtml = selCode ? `<span class="dot" style="color:${on ? 'var(--green-2)' : 'var(--muted)'}"></span><span>${esc(window.I18N.country(selCode))}</span>${ms}` : '';
    S.map.reduce = !!st().reduceMotion;
    S.map.setTheme(document.documentElement.dataset.theme === 'dark');
    S.map.setData({ pins, you: youLoc(), selected: selCode, state: S.status.state, youLabel: t('you'), labelHtml: '' });
    refreshMapCard();
  }
  function sparkPath(arr) {
    const n = 40; const a = arr.slice(-n); while (a.length < n) a.unshift(0);
    const max = Math.max(1, ...a); const pts = a.map((v, i) => [i * (200 / (n - 1)), 30 - (v / max) * 24]);
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1]; const [x1, y1] = pts[i]; const mx = (x0 + x1) / 2; d += ` C${mx},${y0} ${mx},${y1} ${x1},${y1}`; }
    return d;
  }
  function drawSpark(id, arr, color) {
    const el = $('#' + id); if (!el) return;
    const d = sparkPath(arr);
    el.innerHTML = `<defs><linearGradient id="g${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="${d} L200,34 L0,34 Z" fill="url(#g${id})"/><path d="${d}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  }
  function updateStats() {
    if (!$('#dv')) return;
    const on = S.status.state === 'connected';
    const d = fmtSpeed(on ? S.stats.down : 0); const u = fmtSpeed(on ? S.stats.up : 0);
    $('#dv').textContent = num(d.v); $('#du').textContent = d.u; $('#uv').textContent = num(u.v); $('#uu').textContent = u.u;
    const dark = document.documentElement.dataset.theme === 'dark';
    drawSpark('spDown', S.hist.down, dark ? '#2ee6a6' : '#14b886'); drawSpark('spUp', S.hist.up, dark ? '#8fa0ff' : '#4f5ee8');
  }
  function updatePill() {
    const pill = $('#pill'); if (!pill) return;
    const s = S.status;
    if (s.state === 'connected') {
      pill.className = 'pill on';
      const ip = s.ipInfo ? `<span class="sep"></span><span class="ipv ltr" data-act="copy-ip" style="cursor:pointer" title="${t('copyLink')}">${esc(s.ipInfo.ip)}</span>` : '';
      pill.innerHTML = `${ic('shield-check')}<span class="timer ltr" id="timer">${fmtTimer(Date.now() - s.since)}</span>${ip}`;
    } else if (s.state === 'connecting' || s.state === 'disconnecting') {
      pill.className = 'pill busy'; pill.innerHTML = `<span class="spinner" style="border-top-color:var(--amber)"></span><span>${s.state === 'connecting' && s.attempt > 1 ? t('tunRetry', { n: num(s.attempt) }) : s.state === 'connecting' && s.stage ? t('stage_' + s.stage) : t(s.state)}</span>`;
    } else { pill.className = 'pill off'; pill.innerHTML = `<span class="dot"></span><span>${t('notProtected')}</span>`; }
    const kb = $('#ksBanner');
    if (kb) kb.innerHTML = s.killSwitch && s.state === 'disconnected' ? `<div class="ks-banner">${ic('shield-alert')}<span>${t('ksBlocked')}</span><button class="btn" data-act="ks-release">${t('ksRelease')}</button></div>`
      : s.health === 'offline' ? `<div class="ks-banner net">${ic('wifi-off')}<span><b>${t('netOffline')}</b><small>${t('netOfflineD')}</small></span></div>`
      : s.health === 'server' && s.state === 'connected' ? `<div class="ks-banner net">${ic('triangle-alert')}<span><b>${t('netServer')}</b><small>${t('netServerD')}</small></span><button class="btn" data-act="go-locations">${t('locations')}</button></div>` : '';
    if (S.lastHealth && !s.health && s.state !== 'connecting') toast('ok', t('netBack')); S.lastHealth = s.health || '';
  }
  function updateHome() {
    if (!$('#homeCard')) return;
    const s = S.status; const sel = selected();
    const pw = $('#powerWrap');
    pw.className = 'power-wrap ' + (s.state === 'connected' ? 'on' : (s.state === 'connecting' || s.state === 'disconnecting') ? 'busy' : '');
    $('#powerLbl').textContent = s.state === 'connected' ? t('connected') : s.state === 'connecting' ? '' : t('connect');
    $('#btnTheme').innerHTML = ic(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon');
    if (!sel) {
      $('#sel').innerHTML = `<span class="flag lg" style="color:var(--primary)">${ic('plus')}</span><div class="sel-main"><div class="sel-name" style="font-size:16px">${t('noLocation')}</div><div class="sel-sub" style="white-space:normal">${t('addFirst')}</div></div>`;
    } else {
      const active = s.state === 'connected' && s.profileId === sel.id;
      const info = active && s.ipInfo ? [s.ipInfo.city, s.ipInfo.isp].filter(Boolean).join(' · ') : sel.name;
      const d = active && s.delay ? s.delay : sel.ping;
      const ms = d > 0 ? `<span class="ms ltr">${num(d)}ms</span>` : d < 0 && active ? `<span style="color:var(--red-text);font-weight:700">${t('timeout')}</span>` : '';
      $('#sel').innerHTML = `${flagHtml(sel.country, 'lg')}<div class="sel-main"><div class="sel-cap">${sel.desc ? esc(sel.desc) : t('selectedLocation')}${active && s.core ? ` · ${s.core === 'xray' ? 'Xray' : 'sing-box'}` : ''}</div><div class="sel-name">${esc(locName(sel))}</div><div class="sel-sub">${ms}<bdi style="overflow:hidden;text-overflow:ellipsis">${esc(info)}</bdi></div></div>${ic('chevron-left', 'flip-ltr sel-go')}`;
    }
    const mode = st().mode;
    if (isAnd()) $('#modeSeg').style.display = 'none'; else $('#modeSeg').innerHTML = [['proxy', 'monitor-smartphone', 'modeProxy'], ['tun', 'network', 'modeTun'], ['manual', 'cable', 'modeManual']].filter((x) => !(isMac() && x[0] === 'tun')).map(([m, i, l]) => `<button class="${mode === m ? 'active' : ''}" data-act="set-mode" data-v="${m}">${ic(i)}${t(l)}</button>`).join('');
    updatePill(); updateStats(); updateMap();
  }

  // ---------- LOCATIONS ----------
  function renderLocations() {
    $('#v-locations').innerHTML = `
      <div class="page-head"><h1>${t('locations')}</h1>
        <button class="head-btn rp" data-act="ping-all" id="pingAll"></button>
        <button class="head-btn icon" data-act="loc-menu">${ic('ellipsis-vertical')}</button></div>
      <label class="search">${ic('search')}<input id="q" placeholder="${esc(t('searchPh'))}" value="${esc(S.query)}"></label>
      <div class="chips" id="chips"></div>
      <button class="best-row rp" data-act="best" id="bestRow"></button>
      <div class="scroll" id="listWrap"></div>
      <button class="fab rp" data-act="add">${ic('plus')}<span>${t('add')}</span></button>`;
    $('#q').addEventListener('input', (e) => { S.query = e.target.value; renderList(); });
    bindChips(); renderList(); paintBest();
  }
  // "connect to the fastest": tests the configs of the current list and connects to the best one
  function paintBest() {
    const el = $('#bestRow'); if (!el) return;
    const n = filtered().length; el.hidden = n < 2; el.disabled = !!S.bestRunning;
    el.innerHTML = `${S.bestRunning ? '<i class="spin"></i>' : ic('zap')}<span><b>${t(S.bestRunning ? 'bestRunning' : 'bestTitle')}</b><small>${t('bestSub').replace('{n}', num(n))}</small></span>`;
  }
  async function connectBest() {
    if (S.bestRunning) return;
    const r = await api.invoke('conn:best', filtered().map((p) => p.id)) || {};
    if (r.ok) { toast('ok', t('bestDone').replace('{name}', r.name || '').replace('{ms}', num(r.ms || 0))); go('home'); } else if (r.code === 'NONE_WORKING') toast('err', t('bestNone')); else if (r.code && r.code !== 'BUSY') showConnError(r);
  }
  // ---- speed test
  let speedEl = null;
  function onSpeed(x) {
    if (!speedEl || !document.body.contains(speedEl)) return;
    const mb = (x.bps || 0) / 1048576;
    $('.sp-num', speedEl).textContent = num(mb >= 10 ? mb.toFixed(1) : mb.toFixed(2));
    $('.sp-mbps', speedEl).textContent = num((x.bps * 8 / 1e6).toFixed(1)) + ' Mbps';
    $('.sp-bar i', speedEl).style.width = Math.round((x.progress || 0) * 100) + '%';
    if (!x.running) {
      $('.sp-state', speedEl).textContent = x.ok ? t(x.vpn ? 'speedDoneVpn' : 'speedDoneDirect') + ' · ' + t('speedUsed').replace('{v}', fb(x.bytes)) : t('speedFail');
      $('[data-x="again"]', speedEl).hidden = false;
    }
  }
  function openSpeed() {
    const on = S.status.state === 'connected';
    speedEl = openOverlay(`<div class="dialog speed"><h3>${t('speedTitle')}</h3><p class="sp-sub">${t(on ? 'speedViaVpn' : 'speedDirect')}</p>
      <div class="sp-big"><span class="sp-num">${num('0.00')}</span><small>MB/s</small></div><div class="sp-mbps">${num('0.0')} Mbps</div>
      <div class="sp-bar"><i></i></div><div class="sp-state">${t('speedRunning')}</div>
      <div class="actions"><button class="btn ghost sm" data-x="close">${t('close')}</button><button class="btn primary sm" data-x="again" hidden>${t('speedAgain')}</button></div></div>`, true);
    const run = () => { $('[data-x="again"]', speedEl).hidden = true; $('.sp-state', speedEl).textContent = t('speedRunning'); $('.sp-bar i', speedEl).style.width = '0%'; api.invoke('speed:run'); };
    speedEl.addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (!b) return; if (b.dataset.x === 'close') closeOverlay(); else run(); });
    run();
  }
  function filtered() {
    let list = profiles();
    if (S.filter === 'fav') list = list.filter((p) => p.favorite);
    else if (S.filter === 'mine') list = list.filter((p) => !p.subId);
    else if (S.filter.startsWith('sub:')) list = list.filter((p) => p.subId === S.filter.slice(4));
    const q = S.query.trim().toLowerCase();
    if (q) list = list.filter((p) => (p.name + ' ' + p.desc + ' ' + p.address + ' ' + (p.country ? window.I18N.country(p.country) + ' ' + p.country : '')).toLowerCase().includes(q));
    if (S.sortPing) list = list.slice().sort((a, b) => ((a.ping > 0 ? a.ping : a.ping == null ? 8e8 : 9e9) - (b.ping > 0 ? b.ping : b.ping == null ? 8e8 : 9e9)));
    return list;
  }
  function rowHtml(p) {
    const s = S.status; const isSel = p.id === S.data.selectedId; const live = isSel && s.state === 'connected' && s.profileId === p.id;
    const title = p.country ? window.I18N.country(p.country) : p.name;
    const sub = [p.country && p.name ? p.name : '', p.desc].filter(Boolean).join('  ·  ');
    return `<div class="row ${isSel ? 'selected' : ''} ${p.supported ? '' : 'off'}" data-id="${p.id}">
      ${flagHtml(p.country)}
      <div class="row-main"><div class="row-title"><span class="t">${esc(title)}</span>${p.favorite ? `<svg class="fav" viewBox="0 0 24 24">${window.ICONS.star}</svg>` : ''}${live ? `<span class="badge green" style="height:20px;font-size:11px">${t('connected')}</span>` : ''}</div>
      <div class="row-sub"><bdi>${esc(sub)}</bdi>${p.insecure ? `<span class="warn">· ${t('insecureTag')}</span>` : ''}${p.via ? `<span class="via">${ic('link')}${esc(p.viaName ? t('viaTag', { n: p.viaName }) : t('viaGone'))}</span>` : ''}</div></div>
      <div class="row-meta" data-ping="${p.id}">${pingHtml(p)}</div>
      <button class="icon-btn more" data-act="row-menu">${ic('ellipsis-vertical')}</button></div>`;
  }
  function chipEdges() {
    const c = $('#chips'); if (!c) return; const max = c.scrollWidth - c.clientWidth; const x = Math.abs(c.scrollLeft); const rtl = getComputedStyle(c).direction === 'rtl';
    const start = x > 4; const end = x < max - 4;
    c.classList.toggle('more-l', rtl ? end : start); c.classList.toggle('more-r', rtl ? start : end);
  }
  /** The filter row scrolls with the wheel, by dragging, and brings the chosen filter fully into view. */
  function bindChips() {
    const c = $('#chips'); let drag = null;
    c.addEventListener('wheel', (e) => { if (c.scrollWidth <= c.clientWidth) return; e.preventDefault(); const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (getComputedStyle(c).direction === 'rtl' ? -e.deltaY : e.deltaY); c.scrollLeft += d; }, { passive: false });
    c.addEventListener('scroll', chipEdges, { passive: true });
    c.addEventListener('pointerdown', (e) => { if (e.button === 0 && e.pointerType === 'mouse') drag = { x: e.clientX, left: c.scrollLeft, moved: false }; });
    window.addEventListener('pointermove', (e) => { if (!drag || !c.isConnected) return; if (!(e.buttons & 1)) { drag = null; c.classList.remove('drag'); return; } const d = e.clientX - drag.x; if (!drag.moved && Math.abs(d) < 6) return; drag.moved = true; c.classList.add('drag'); c.scrollLeft = drag.left - d; });
    c.addEventListener('click', (e) => { if (drag && drag.moved) { e.stopPropagation(); e.preventDefault(); } }, true);
    window.addEventListener('pointerup', () => { setTimeout(() => { drag = null; c.classList.remove('drag'); }, 0); });
  }
  function renderList() {
    const wrap = $('#listWrap'); if (!wrap) return;
    const subs = S.data.subs; const hasMine = profiles().some((p) => !p.subId); const hasFav = profiles().some((p) => p.favorite);
    if (S.filter.startsWith('sub:') && !subs.find((x) => 'sub:' + x.id === S.filter)) S.filter = 'all';
    const chips = [['all', t('all')]]; if (hasFav) chips.push(['fav', t('favorites')]);
    for (const x of subs) chips.push(['sub:' + x.id, x.name || 'Sub']);
    if (hasMine && subs.length) chips.push(['mine', t('myConfigs')]);
    $('#chips').innerHTML = chips.length > 1 ? chips.map(([k, l]) => `<button class="chip ${S.filter === k ? 'active' : ''}" data-act="filter" data-v="${esc(k)}">${esc(l)}</button>`).join('') : '';
    $('#chips').style.display = chips.length > 1 ? '' : 'none';
    if (S.chipShown !== S.filter || !$('#chips').dataset.seen) { S.chipShown = S.filter; $('#chips').dataset.seen = '1'; const a = $('#chips .active'); if (a) { const c = $('#chips'); const cr = c.getBoundingClientRect(); const ar = a.getBoundingClientRect(); c.scrollLeft += (ar.left + ar.width / 2) - (cr.left + cr.width / 2); } } // (scrollIntoView would also push the whole window sideways)
    chipEdges();
    const pa = $('#pingAll');
    pa.className = 'head-btn rp' + (S.pingRunning ? ' busy' : ''); pa.innerHTML = S.pingRunning ? `<span class="spinner" style="border-top-color:var(--amber)"></span><span id="pingProg">${t('stop')}${S.pingTotal ? ' · ' + t('pingProgress', { a: num(S.pingTotal - S.pinging.size), b: num(S.pingTotal) }) : ''}</span>` : `${ic('activity')}${t('pingAll')}`;
    const list = filtered();
    if (!profiles().length) { wrap.innerHTML = `<div class="empty"><div class="em-ic">${ic('earth')}</div><b>${t('emptyListTitle')}</b>${t('emptyListSub')}<br><button class="btn primary" data-act="add">${ic('plus')}${t('addConfig')}</button></div>`; return; }
    if (!list.length) { wrap.innerHTML = `<div class="empty"><div class="em-ic">${ic('search')}</div><b>${t('nothingFound')}</b></div>`; return; }
    const top = wrap.scrollTop;
    S.listAll = list; S.listShown = Math.min(list.length, Math.max(80, S.listShown && S.listKey === S.filter + '|' + S.query ? S.listShown : 80));
    S.listKey = S.filter + '|' + S.query;
    wrap.innerHTML = `<div class="list" id="rows">${list.slice(0, S.listShown).map(rowHtml).join('')}</div><div class="count-note">${t('nConfigs', { n: num(list.length) })}</div>`;
    wrap.scrollTop = top;
    if (!wrap._more) { wrap._more = true; wrap.addEventListener('scroll', () => { if (S.listAll && S.listShown < S.listAll.length && wrap.scrollTop + wrap.clientHeight > wrap.scrollHeight - 900) { const next = S.listAll.slice(S.listShown, S.listShown + 80); S.listShown += next.length; const rows = $('#rows'); if (rows) rows.insertAdjacentHTML('beforeend', next.map(rowHtml).join('')); } }, { passive: true }); }
  }
  function openChain(id) {
    const p = profiles().find((x) => x.id === id); if (!p) return; let q = '';
    const sc = openOverlay(`<div class="dialog"><h3>${ic('link')}${t('chainTitle')}</h3><p style="font-size:12.5px;line-height:1.9">${t('chainHelp', { n: esc(p.name) })}</p><label class="search" style="margin:0">${ic('search')}<input id="cq" placeholder="${esc(t('searchPh'))}"></label><div class="pick-list" id="cl"></div><div class="actions"><button class="btn ghost sm" data-x="close">${t('cancel')}</button></div></div>`, true);
    const draw = () => {
      const l = profiles().filter((x) => x.id !== id && x.protocol !== 'custom' && (!q || (x.name + ' ' + x.address + ' ' + (x.country ? window.I18N.country(x.country) : '')).toLowerCase().includes(q))).slice(0, 200);
      $('#cl', sc).innerHTML = (q ? '' : `<button class="opt ${p.via ? '' : 'on'}" data-v=""><span class="tile">${ic('x')}</span><span class="opt-main"><b>${t('chainNone')}</b></span></button>`) + l.map((x) => `<button class="opt ${p.via === x.id ? 'on' : ''}" data-v="${x.id}">${flagHtml(x.country)}<span class="opt-main"><b>${esc(x.name)}</b><small>${esc(x.desc)}</small></span></button>`).join('');
    };
    draw(); $('#cq', sc).addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
    sc.addEventListener('click', async (e) => {
      if (e.target.closest('[data-x]')) { closeOverlay(); return; }
      const b = e.target.closest('[data-v]'); if (!b) return; const v = b.dataset.v; closeOverlay();
      const r = await api.invoke('profiles:via', id, v) || {};
      if (!r.ok) { if (r.code === 'CHAIN_UNSUPPORTED') toast('err', t('eCHAIN_UNSUPPORTED')); else if (r.code) showConnError(r); } else toast('ok', t(v ? 'chainSet' : 'chainRemoved'));
    });
  }
  async function openWarp() {
    const sc = openOverlay(`<div class="dialog"><h3>${ic('zap')}${t('warpTitle')}</h3><p style="font-size:13px;line-height:2">${t('warpHelp')}</p><p style="font-size:12px;line-height:1.9;color:var(--muted)">${t('warpTos')} <a href="#" data-x="tos" style="color:var(--primary)">${t('warpTosLink')}</a></p><p id="warpState" style="font-weight:600;min-height:22px"></p><div class="actions"><button class="btn ghost sm" data-x="close">${t('cancel')}</button><button class="btn primary sm" data-x="go">${t('warpGo')}</button></div></div>`, true);
    sc.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return; e.preventDefault();
      if (b.dataset.x === 'tos') { api.invoke('open:external', 'https://www.cloudflare.com/application/terms/'); return; }
      if (b.dataset.x === 'close') { closeOverlay(); return; }
      b.disabled = true; $('#warpState', sc).textContent = t('warpRegister');
      const r = await api.invoke('warp:add').catch((x) => ({ ok: false, detail: String(x && x.message || x) })) || {};
      if (overlay === sc) closeOverlay();
      if (!r.ok) { if (r.code !== 'BUSY') toast('err', t('warpFail'), t('warpFailD')); return; }
      S.filter = 'all'; S.query = ''; go('locations');
      if (r.works) toast('ok', t('warpOk')); else toast('info', t('warpNoAnswer'), t('warpNoAnswerD'));
    });
  }
  function rowMenu(btn) {
    const id = btn.closest('.row').dataset.id; const p = profiles().find((x) => x.id === id); if (!p) return;
    openMenu(btn, [
      { k: 'c', icon: 'zap', label: t('connectThis'), fn: () => selectProfile(id, true) },
      { k: 'p', icon: 'activity', label: t('testPing'), fn: () => api.invoke('ping:run', [id]) },
      { k: 'f', icon: 'star', label: p.favorite ? t('removeFav') : t('addFav'), fn: () => api.invoke('profiles:favorite', id, !p.favorite) },
      { k: 'e', icon: 'pencil', label: t('edit'), fn: () => openEdit(id) },
      ...(p.protocol === 'custom' ? [] : [{ k: 'v', icon: 'link', label: p.via ? t('chainEdit') : t('chainAdd'), fn: () => openChain(id) }]),
      { k: 'q', icon: 'qr-code', label: t('shareQr'), fn: () => openQr(id) },
      { k: 'l', icon: 'copy', label: t('copyLink'), fn: async () => { await api.invoke('profiles:export', [id]); toast('ok', t('copied')); } },
      '-',
      { k: 'd', icon: 'trash-2', label: t('delete'), danger: true, fn: async () => { if (await confirmDlg(t('deleteQ', { n: p.name }), t('delete'), true)) { await api.invoke('profiles:delete', [id]); toast('ok', t('deleted')); } } },
    ]);
  }

  // ---------- SUBSCRIPTIONS ----------
  function subCard(x) {
    const i = x.info; let pct = null; let usage = ''; let cls = '';
    if (i && i.total > 0) { const used = (i.upload || 0) + (i.download || 0); pct = Math.min(100, Math.round((used / i.total) * 100)); usage = t('used', { a: fmtGb(used), b: fmtGb(i.total) }); cls = pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : ''; } else if (i) usage = t('unlimited');
    let exp = '';
    if (i && i.expire > 0) { const days = Math.ceil((i.expire * 1000 - Date.now()) / 86400000); exp = days > 0 ? t('daysLeft', { n: num(days) }) : t('expired'); if (days <= 0) cls = 'bad'; else if (days <= 5 && !cls) cls = 'warn'; }
    const C = 163.4; const busy = S.busySubs.has(x.id);
    const ring = pct == null ? `<span class="tile" style="width:58px;height:58px;border-radius:20px">${ic('layers')}</span>` : `<div class="ring ${cls}"><svg viewBox="0 0 64 64"><circle class="tr" cx="32" cy="32" r="26"/><circle class="pr" cx="32" cy="32" r="26" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct / 100)}"/></svg><b>${num(pct)}٪</b></div>`;
    return `<div class="sub-card" data-sub="${x.id}"><div class="sub-top">${ring}<div class="sub-main"><b>${esc(x.name || 'Subscription')}</b><small>${[t('nConfigs', { n: num(x.count || 0) }), usage].filter(Boolean).join(' · ')}</small><small>${[exp, t('updatedAgo', { t: ago(x.updatedAt) })].filter(Boolean).join(' · ')}</small></div><button class="icon-btn" data-act="sub-menu">${ic('ellipsis-vertical')}</button></div>
      ${x.error ? `<div class="sub-err">${ic('circle-alert')}${t('subFailed')}</div>` : ''}
      <div class="sub-actions"><button class="btn tonal sm" data-act="sub-update" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner"></span>' : ic('refresh-cw')}${busy ? t('updating') : t('update')}</button><button class="btn ghost sm" data-act="sub-show">${ic('earth')}${t('showConfigs')}</button></div></div>`;
  }
  function renderSubs() {
    const subs = S.data.subs;
    $('#v-subs').innerHTML = `<div class="page-head"><h1>${t('subsTitle')}</h1>${subs.length > 1 ? `<button class="head-btn rp" data-act="sub-update-all">${ic('refresh-cw')}${t('updateAll')}</button>` : ''}</div>
      <div class="scroll">${subs.length ? subs.map(subCard).join('') : `<div class="empty"><div class="em-ic">${ic('layers')}</div><b>${t('noSubs')}</b>${t('noSubsSub')}</div>`}
      <button class="btn primary block rp" data-act="add-sub" style="margin-top:6px">${ic('plus')}${t('addSub')}</button></div>`;
  }
  async function updateSubs(id) {
    const ids = id ? [id] : S.data.subs.map((x) => x.id); ids.forEach((i) => S.busySubs.add(i)); renderSubs();
    const r = await api.invoke('subs:update', id || null) || { results: [] };
    ids.forEach((i) => S.busySubs.delete(i)); renderSubs();
    const okc = r.results.filter((x) => x.ok); const bad = r.results.filter((x) => !x.ok);
    if (okc.length) toast('ok', t('subUpdated', { n: num(okc.reduce((a, x) => a + x.count, 0)) }));
    if (bad.length) toast('err', t('subFailed'), bad[0].detail);
  }

  // ---------- SETTINGS ----------
  const sw = (key, on) => `<span class="switch ${on ? 'on' : ''}" data-act="sw" data-k="${key}"></span>`;
  const srow = (icon, color, title, sub, right, attrs) => `<div class="srow ${attrs ? 'click' : ''}" ${attrs || ''}><span class="tile ${color}">${ic(icon)}</span><div class="srow-main"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div>${right || ''}</div>`;
  const nav = (page) => `data-act="open-sub" data-v="${page}"`;
  const chev = () => ic('chevron-left', 'flip-ltr');
  const segc = (key, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(cur) === String(v) ? 'active' : ''}" data-act="seg" data-k="${key}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const sel = (key, opts, cur) => `<select class="select" data-k="${key}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  function renderSettings() {
    const s = st(); const v = S.data.versions || {};
    const apps = (s.splitApps || []).length;
    const splitVal = s.splitMode === 'off' || !apps ? t('sSplitOff') : t('sSplitN', { n: num(apps), m: s.splitMode === 'exclude' ? t('sSplitExclude') : t('sSplitInclude') });
    const adminNote = !S.data.admin && isWin() ? ` <span class="badge amber" style="height:18px;font-size:10px;padding:0 6px">Admin</span>` : '';
    const onoff = (b) => (b ? t('on') : t('off'));
    $('#v-settings').innerHTML = `<div class="page-head"><h1>${t('settings')}</h1></div><div class="scroll" id="setScroll">
      <div class="group-title" style="margin-top:0">${t('sConnection')}</div><div class="card">
        ${isAnd() ? '' : `<div class="sblock"><div class="lbl"><span class="tile">${ic('waypoints')}</span><div class="srow-main"><b>${t('sMode')}${s.mode === 'tun' ? adminNote : ''}</b><small>${t(s.mode === 'tun' ? 'sModeTunD' : s.mode === 'manual' ? 'sModeManualD' : 'sModeProxyD').replace(isMac() ? 'ویندوز' : '\u0000', 'مک').replace(isMac() ? 'Windows' : '\u0000', 'macOS')}</small></div></div>${segc('mode', [['proxy', t('modeProxy')], ['tun', t('modeTun')], ['manual', t('modeManual')]].filter((x) => !(isMac() && x[0] === 'tun')), s.mode)}</div>`}
        <div class="sblock"><div class="lbl"><span class="tile green">${ic('cpu')}</span><div class="srow-main"><b>${t('sCore')}</b><small>${t('sCoreD')}</small></div></div>${segc('core', [['auto', t('sCoreAuto')], ['xray', 'Xray'], ['singbox', 'sing-box']], s.core)}</div></div>
      ${isMac() ? '' : `<div class="group-title">${t('sProtection')}</div><div class="card">
        ${isAnd() ? srow('shield', 'red', t('sKill'), t('sKillAndroid'), chev(), 'data-act="vpn-settings"') : srow('shield', 'red', t('sKill') + (s.killSwitch && s.mode === 'tun' ? adminNote : ''), t(s.mode === 'tun' ? 'sKillD' : 'sKillNeedsTun'), s.mode === 'tun' ? sw('killSwitch', s.killSwitch) : `<button class="btn tonal" data-act="ks-use-tun" style="white-space:nowrap">${t('sKillUseTun')}</button>`)}
        ${isAnd() ? '' : (s.killSwitch && s.mode === 'tun' ? srow('network', '', t('sKsLan'), t('sKsLanD'), sw('ksAllowLan', s.ksAllowLan)) : '')}
        ${srow('split', '', t('sSplit'), esc(splitVal), chev(), nav('split'))}</div>`}
      <div class="group-title">${t('sTools')}</div><div class="card">
        ${srow('cast', 'green', t('sShare'), s.share ? t('on') : t('sShareD'), chev(), nav('share'))}
        ${srow('shield-check', '', t('sLeak'), t('sLeakD'), chev(), nav('leak'))}</div>
      <div class="group-title">${t('sMore')}</div><div class="card">
        ${srow('route', 'green', t('sRouting'), t('sRoutingD'), chev(), nav('routing'))}
        ${srow('globe', '', t('sDns'), t('sDnsD'), chev(), nav('dns'))}
        ${srow('sliders-horizontal', 'orange', t('sAdvanced'), t('sAdvancedD'), chev(), nav('advanced'))}
        ${srow('palette', 'amber', t('sApp'), t('sAppD'), chev(), nav('app'))}
        ${srow('chart-column', 'green', t('usage'), '', chev(), 'data-act="usage"')}
        ${srow('activity', 'green', t('sConns'), t('sConnsD'), chev(), nav('conns'))}
        ${srow('terminal', '', t('sLogs'), t('sLogsD'), chev(), nav('logs'))}
        ${srow('info', '', t('sAbout'), `${t('version')} ${esc(S.data.appVersion)}`, chev(), nav('about'))}</div>
      </div><div class="subpage" id="subpage"></div>`;
    if (S.subpage) { renderSubpage(); $('#subpage').classList.add('open'); }
  }
  function openSub(page) { S.subpage = page; renderSubpage(); requestAnimationFrame(() => $('#subpage').classList.add('open')); }
  function closeSub() { S.subpage = null; const el = $('#subpage'); if (el) el.classList.remove('open'); if (logTimer) { clearInterval(logTimer); logTimer = null; } renderSettingsKeepScroll(); }
  function renderSettingsKeepScroll() { const sc = $('#setScroll'); const top = sc ? sc.scrollTop : 0; const sp = S.subpage; const spTop = $('#subpage .scroll') ? $('#subpage .scroll').scrollTop : 0; renderSettings(); if ($('#setScroll')) $('#setScroll').scrollTop = top; if (sp && $('#subpage .scroll')) $('#subpage .scroll').scrollTop = spTop; }
  let logTimer = null;
  function subHead(title, extra) { return `<div class="page-head sub"><button class="icon-btn surface" data-act="close-sub">${ic('chevron-right', 'flip-ltr')}</button><h1>${title}</h1>${extra || ''}</div>`; }
  const mini = (key, val, w) => `<input class="mini-input" data-k="${key}" value="${esc(val)}" ${w ? `style="width:${w}px"` : ''}>`;
  function renderSubpage() {
    const el = $('#subpage'); if (!el) return; const s = st(); const p = S.subpage; let h = '';
    if (p === 'split' && isAnd()) {
      const chosen = new Set((s.splitApps || []).map((a) => a.pkg));
      const q = (S.appQuery || '').toLowerCase();
      const apps = (S.apps || []).filter((a) => !q || (a.name + ' ' + a.pkg).toLowerCase().includes(q)).sort((a, b) => (chosen.has(b.pkg) - chosen.has(a.pkg)) || (a.system - b.system) || a.name.localeCompare(b.name));
      h = subHead(t('splitTitle')) + `<div class="scroll"><div class="info-box">${ic('info')}<span>${t('splitInfoAndroid')}</span></div>
        <div class="card"><div class="sblock">${[['off', 'splitModeOff'], ['exclude', 'splitModeExclude'], ['include', 'splitModeInclude']].map(([v, l]) => `<button class="opt" style="padding:8px 4px" data-act="seg" data-k="splitMode" data-v="${v}"><span class="tile ${s.splitMode === v ? 'green' : ''}" style="width:34px;height:34px;border-radius:50%">${s.splitMode === v ? ic('check') : ''}</span><span class="opt-main"><b style="font-size:14px">${t(l)}</b></span></button>`).join('')}</div></div>
        <label class="search" style="margin:14px 0 10px">${ic('search')}<input id="appQ" placeholder="${esc(t('searchApps'))}" value="${esc(S.appQuery || '')}"></label>
        <div class="card" id="appList">${S.apps ? (apps.slice(0, 300).map((a) => `<div class="app-row" data-act="app-toggle" data-pkg="${esc(a.pkg)}" data-name="${esc(a.name)}"><span class="tile ${chosen.has(a.pkg) ? 'green' : ''}">${ic(chosen.has(a.pkg) ? 'check' : 'app-window')}</span><div style="flex:1;min-width:0"><div style="font-weight:700;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.name)}</div><small class="ltr" style="color:var(--muted);font-size:10.5px;display:block;overflow:hidden;text-overflow:ellipsis">${esc(a.pkg)}</small></div></div>`).join('') || `<div class="empty" style="padding:26px">${t('nothingFound')}</div>`) : `<div class="empty" style="padding:26px"><span class="spinner" style="display:inline-block"></span></div>`}</div></div>`;
      if (!S.apps && !S.appsLoading) { S.appsLoading = true; api.invoke('apps:list').then((l) => { S.apps = l || []; S.appsLoading = false; if (S.subpage === 'split') renderSubpage(); }); }
    } else if (p === 'split') {
      const apps = s.splitApps || [];
      h = subHead(t('splitTitle')) + `<div class="scroll"><div class="info-box">${ic('info')}<span>${t('splitInfo')}</span></div>
        ${s.mode !== 'tun' && s.splitMode !== 'off' ? `<div class="info-box warn">${ic('triangle-alert')}<span>${t('needTun')}</span></div>` : ''}
        <div class="card"><div class="sblock">${[['off', 'splitModeOff'], ['exclude', 'splitModeExclude'], ['include', 'splitModeInclude']].map(([v, l]) => `<button class="opt" style="padding:8px 4px" data-act="seg" data-k="splitMode" data-v="${v}"><span class="tile ${s.splitMode === v ? 'green' : ''}" style="width:34px;height:34px;border-radius:50%">${s.splitMode === v ? ic('check') : ''}</span><span class="opt-main"><b style="font-size:14px">${t(l)}</b></span></button>`).join('')}</div></div>
        <div class="group-title">${t('sSplit')}</div><div class="card">${apps.length ? apps.map((a, i) => `<div class="app-row"><span class="tile">${ic('app-window')}</span><b title="${esc(a.path || '')}">${esc(a.name)}</b><button class="icon-btn" data-act="app-del" data-i="${i}">${ic('x')}</button></div>`).join('') : `<div class="empty" style="padding:26px">${t('noApps')}</div>`}</div>
        <div style="display:flex;gap:8px;margin-top:12px"><input class="input ltr" id="appName" placeholder="${esc(t('appNamePh'))}" style="flex:1"><button class="btn tonal" data-act="app-add-name">${ic('plus')}</button></div>
        <button class="btn primary block rp" data-act="app-pick" style="margin-top:10px">${ic('folder-open')}${t('addApp')}</button></div>`;
    } else if (p === 'routing') {
      h = subHead(t('sRouting')) + `<div class="scroll"><div class="card">
        ${srow('map-pin', 'green', t('sIran'), t('sIranD'), sw('bypassIran', s.bypassIran))}
        ${srow('server', '', t('sLan'), t('sLanD'), sw('bypassLan', s.bypassLan))}
        ${srow('ban', 'red', t('sAds'), t('sAdsD'), sw('blockAds', s.blockAds))}
        ${srow('zap', 'amber', t('sQuic'), t('sQuicD'), sw('blockQuic', s.blockQuic))}</div>
        <div class="group-title"></div><div class="card">${srow('route', '', t('sRules'), t('sRulesD'), chev(), nav('rules'))}</div></div>`;
    } else if (p === 'app') {
      h = subHead(t('sApp')) + `<div class="scroll"><div class="card">
        ${srow('languages', '', t('sLang'), '', segc('language', [['fa', 'فارسی'], ['en', 'English']], s.language).replace('class="seg"', 'class="seg" style="width:170px"'))}
        ${srow('palette', 'amber', t('sTheme'), '', sel('theme', [['dark', t('themeDark')], ['light', t('themeLight')], ['system', t('themeSystem')]], s.theme))}
        ${srow('bolt', '', t('sMotion'), t('sMotionD'), sw('reduceMotion', s.reduceMotion))}</div>
        <div class="group-title"></div><div class="card">
        ${isAnd() ? '' : srow('rocket', 'green', t(isMac() ? 'sAutoStartMac' : 'sAutoStart'), '', sw('autoStart', s.autoStart))}
        ${isAnd() || !s.autoStart || !s.minimizeToTray ? '' : srow('eye-off', '', t('sStartHidden'), t('sStartHiddenD'), sw('startHidden', s.startHidden))}
        ${srow('play', 'green', t('sAutoConnect'), t('sAutoConnectD'), sw('autoConnect', s.autoConnect))}
        ${isAnd() ? '' : srow('refresh-cw', '', t('sReconnect'), t('sReconnectD'), sw('autoReconnect', s.autoReconnect))}
        ${srow('shuffle', '', t('sFailover'), t('sFailoverD'), sw('autoFailover', s.autoFailover !== false))}
        ${srow('download', '', t('sBackupExport'), t('sBackupExportD'), chev(), 'data-act="backup-export"')}
        ${srow('upload', '', t('sBackupImport'), t('sBackupImportD'), chev(), 'data-act="backup-import"')}
        ${isAnd() ? '' : srow('app-window', '', t('sTray'), t('sTrayD'), sw('minimizeToTray', s.minimizeToTray))}
        ${srow('layers', 'amber', t('sSubAuto'), '', sel('subAutoUpdateHours', [[0, t('off')], [6, t('everyNh', { n: num(6) })], [12, t('everyNh', { n: num(12) })], [24, t('everyNh', { n: num(24) })]], s.subAutoUpdateHours))}</div></div>`;
    } else if (p === 'rules') {
      const ta = (key, label, color, icon) => `<div class="group-title" style="display:flex;align-items:center;gap:8px"><span class="badge ${color}">${ic(icon)}</span>${t(label)}</div><textarea class="textarea" data-list="${key}" placeholder="${esc(t('rulesPh'))}" style="height:104px">${esc((s[key] || []).join('\n'))}</textarea>`;
      h = subHead(t('rulesTitle')) + `<div class="scroll"><div class="info-box">${ic('info')}<span>${t('rulesHint')}</span></div>${ta('directDomains', 'rDirect', 'green', 'arrow-up')}${ta('proxyDomains', 'rProxy', 'blue', 'shield-check')}${ta('blockDomains', 'rBlock', 'red', 'ban')}</div>`;
    } else if (p === 'dns') {
      h = subHead(t('dnsTitle')) + `<div class="scroll"><label class="field"><span>${t('dnsRemote')}</span><input class="input ltr" data-k="remoteDns" value="${esc(s.remoteDns)}"></label><label class="field"><span>${t('dnsDirect')}</span><input class="input ltr" data-k="directDns" value="${esc(s.directDns)}"></label><div class="info-box">${ic('info')}<span>${t('dnsHint')}</span></div><div class="card">${srow('globe', '', t('sIpv6'), t('sIpv6D'), sw('ipv6', s.ipv6))}</div></div>`;
    } else if (p === 'advanced') {
      h = subHead(t('advTitle')) + `<div class="scroll"><div class="card">
        ${isAnd() ? '' : srow('cable', '', t('aPort'), '', mini('mixedPort', s.mixedPort, 90))}
        ${isAnd() ? '' : srow('network', '', t('aLan'), t('aLanD'), sw('allowLan', s.allowLan))}
        ${srow('split', 'green', t('aFragment'), t('aFragmentD'), sw('fragment', s.fragment))}
        ${s.fragment ? srow('sliders-horizontal', '', t('aFragLen'), '', mini('fragmentLength', s.fragmentLength, 90)) + srow('timer', '', t('aFragDelay'), '', mini('fragmentDelay', s.fragmentDelay, 90)) : ''}
        ${srow('layers', 'amber', t('aMux'), t('aMuxD'), sw('mux', s.mux))}
        ${srow('eye', '', t('aSniff'), t('aSniffD'), sw('sniffing', s.sniffing))}
        ${srow('badge-check', '', t('aFp'), '', sel('fingerprint', [['', t('aFpAuto')], ['chrome', 'chrome'], ['firefox', 'firefox'], ['safari', 'safari'], ['edge', 'edge'], ['ios', 'ios'], ['android', 'android'], ['random', 'random']], s.fingerprint))}
        ${srow('lock', 'red', t('aInsecure'), t('aInsecureD'), sw('allowInsecure', s.allowInsecure))}</div>
        ${isAnd() || isMac() ? '' : `<div class="group-title">TUN</div><div class="card">
        ${srow('network', '', t('aStack'), '', sel('tunStack', [['mixed', 'mixed'], ['system', 'system'], ['gvisor', 'gvisor']], s.tunStack))}
        ${srow('gauge', '', t('aMtu'), '', mini('tunMtu', s.tunMtu, 90))}
        ${isWin() ? srow('bolt', 'amber', t('tunRepair'), t('tunRepairD'), `<button class="btn tonal sm" data-act="tun-repair">${t('tunRepairBtn')}</button>`) : ''}</div>`}
        <div class="group-title">${t('ping')}</div><div class="card">
        ${srow('activity', '', t('aPingMode'), '', sel('pingMode', [['real', t('aPingReal')], ['tcp', t('aPingTcp')]], s.pingMode))}
        <div class="sblock"><label class="field" style="margin:0"><span>${t('aTestUrl')}</span><input class="input ltr" data-k="testUrl" value="${esc(s.testUrl)}"></label></div>
        ${srow('file-text', '', t('aLog'), '', sel('logLevel', [['none', 'none'], ['error', 'error'], ['warning', 'warning'], ['info', 'info'], ['debug', 'debug']], s.logLevel))}</div></div>`;
    } else if (p === 'share') {
      h = subHead(t('sShare')) + `<div class="scroll"><div class="info-box">${ic('info')}<span>${t('shareInfo')}</span></div>
        <div class="card">${srow('cast', 'green', t('shareOn'), t('shareOnD'), sw('share', s.share))}
        ${s.share ? srow('key-round', 'amber', t('sharePass'), t('sharePassD'), sw('shareAuth', s.shareAuth)) + srow('cable', '', t('sharePortL'), '', mini('sharePort', s.sharePort, 90)) : ''}</div>
        <div id="shareBox"></div></div>`;
    } else if (p === 'leak') {
      h = subHead(t('sLeak')) + `<div class="scroll"><div class="info-box">${ic('info')}<span>${t('leakInfo')}</span></div><div id="leakBox"></div></div>`;
    } else if (p === 'conns') {
      h = subHead(t('sConns'), `<button class="head-btn icon" data-act="conns-clear" title="${t('clear')}">${ic('trash-2')}</button>`) + `<div class="chips" style="padding:0 20px 12px">${['all', 'proxy', 'direct', 'block'].map((k) => `<button class="chip ${(S.connFilter || 'all') === k ? 'active' : ''}" data-act="conn-filter" data-v="${k}">${t(k === 'all' ? 'all' : 'route_' + k)}</button>`).join('')}</div><div style="padding:0 20px 12px"><div class="card">${srow('activity', 'green', t('connLog'), t('connLogD'), sw('connLog', s.connLog !== false))}</div></div><div class="scroll" id="connBox"></div>`;
    } else if (p === 'logs') {
      h = subHead(t('sLogs'), `<button class="head-btn icon" data-act="logs-copy" title="${t('copyAll')}">${ic('copy')}</button><button class="head-btn icon" data-act="logs-clear" title="${t('clear')}">${ic('trash-2')}</button>`) + `<div class="scroll"><div class="logs" id="logBox"></div></div>`;
    } else if (p === 'about') {
      const v = S.data.versions || {};
      h = subHead(t('sAbout')) + `<div class="scroll"><div class="about-hero">${LOGO}<h2>${t('appName')}</h2><p>${t('aboutText')}</p></div>
        <div class="card" style="margin-top:14px"><div class="kv"><span>${t('version')}</span><b>${esc(S.data.appVersion)}</b></div><div class="kv"><span>Xray-core</span><b>${esc(v.xray || (S.data.cores.xray ? '…' : t('coreMissing')))}</b></div><div class="kv"><span>sing-box</span><b>${esc(v.singbox || (S.data.cores.singbox ? '…' : t('coreMissing')))}</b></div><div class="kv"><span>${ic(S.data.admin ? 'shield-check' : 'shield-off')}</span><b style="direction:inherit">${t(S.data.admin ? 'adminYes' : 'adminNo')}</b></div></div>
        ${isAnd() ? '' : `<div class="card" style="margin-top:12px">${srow('folder-open', '', t('dataFolder'), `<span class="ltr mono" style="font-size:10.5px;word-break:break-all">${esc(S.data.dataDir)}</span>`, `<button class="btn tonal sm" data-act="open-data">${t('open')}</button>`)}</div>`}
        ${!S.data.admin && isWin() ? `<button class="btn tonal block" data-act="relaunch-admin" style="margin-top:12px">${ic('shield-check')}${t('relaunchAdmin')}</button>` : ''}
        <button class="btn danger block" data-act="reset" style="margin-top:12px">${ic('trash-2')}${t('resetAll')}</button>
        ${isAnd() ? '' : `<button class="btn ghost block" data-act="quit" style="margin-top:8px">${ic('power')}${t('quitApp')}</button>`}</div>`;
    }
    el.innerHTML = h;
    if (p === 'logs') { loadLogs(); }
    if (p === 'share') loadShare();
    if (p === 'leak') renderLeak();
    if (p === 'conns') { clearInterval(connTimer); loadConns(); connTimer = setInterval(() => { if (S.subpage !== 'conns' || S.view !== 'settings') { clearInterval(connTimer); connTimer = null; } else if (!document.hidden && !pressed) loadConns(); }, 1500); }
    const aq = $('#appQ'); if (aq) aq.addEventListener('input', (e) => { S.appQuery = e.target.value; const pos = e.target.selectionStart; renderSubpage(); const n = $('#appQ'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
  }
  // ---- sharing with other devices
  let shareSeq = 0;
  async function loadShare() {
    const box = $('#shareBox'); if (!box) return;
    // answers can arrive out of order (two switches flipped quickly): only the latest one is drawn
    const my = ++shareSeq;
    const d = await api.invoke('share:info').catch(() => null); if (!d || my !== shareSeq || !$('#shareBox') || S.subpage !== 'share') return;
    S.share = d;
    if (!d.on) { $('#shareBox').innerHTML = ''; return; }
    const host = d.addrs[0] ? d.addrs[0].address : '';
    const kv = (k, v, act) => `<div class="kv"><span>${k}</span><b class="mono">${esc(v)}</b>${act || ''}</div>`;
    const copy = (v) => `<button class="icon-btn sm" data-act="copy-text" data-v="${esc(v)}" title="${t('copyLink')}">${ic('copy')}</button>`;
    let h = '';
    if (!d.connected) h += `<div class="info-box warn" style="margin-top:12px">${ic('triangle-alert')}<span>${t('shareNeedConn')}</span></div>`;
    else if (!host) h += `<div class="info-box warn" style="margin-top:12px">${ic('wifi-off')}<span>${t('shareNoNet')}</span></div>`;
    if (d.connected && d.fw.needed && !d.fw.ok) h += `<div class="info-box warn" style="margin-top:12px;align-items:center">${ic('shield-alert')}<span style="flex:1">${t('shareFw')}</span><button class="btn tonal sm" data-act="share-fw" style="white-space:nowrap">${t('shareFwBtn')}</button></div>`;
    if (host) {
      h += `<div class="group-title">${t('shareDetails')}</div><div class="card share-kv">${kv(t('shareAddr'), host, copy(host))}${kv(t('sharePortL'), String(d.port), copy(String(d.port)))}${d.auth ? kv(t('shareUser'), d.user, copy(d.user)) + kv(t('sharePassword'), d.pass, `<button class="icon-btn sm" data-act="share-newpass" title="${t('shareNewPass')}">${ic('refresh-cw')}</button>` + copy(d.pass)) : ''}</div>`;
      if (d.addrs.length > 1) h += `<div class="hint" style="margin:8px 6px 0">${t('shareOther')} <bdi class="ltr mono">${d.addrs.slice(1, 4).map((a) => esc(a.address)).join(' · ')}</bdi></div>`;
      if (d.qr) h += `<div class="group-title">${t('shareScan')}</div><div class="card" style="padding:14px;text-align:center"><div class="qr-box" style="width:200px;height:200px;margin-bottom:10px"><img src="${d.qr}" alt="QR"></div><small style="color:var(--muted);line-height:1.8;display:block">${t('shareQrD')}</small></div>`;
      h += `<div class="group-title">${t('shareHow')}</div><div class="card"><div class="steps"><div><span class="tile">${ic('tv')}</span><p>${t('shareHowTv')}</p></div><div><span class="tile">${ic('smartphone')}</span><p>${t('shareHowPhone')}</p></div></div></div>`;
      if (d.auth) h += `<div class="hint" style="margin:10px 6px 0">${t('shareAuthNote')}</div>`;
    }
    $('#shareBox').innerHTML = h;
  }
  // ---- leak test
  function renderLeak() {
    const box = $('#leakBox'); if (!box) return;
    const L = S.leak || {}; const on = S.status.state === 'connected'; const r = L.result;
    const icon = { ok: ['circle-check', 'green'], leak: ['circle-x', 'red'], unknown: ['circle-help', 'amber'] };
    const row = (state, title, text) => `<div class="srow"><span class="tile ${icon[state][1]}">${ic(icon[state][0])}</span><div class="srow-main"><b>${title}</b><small>${text}</small></div></div>`;
    let h = '';
    if (L.running) h += `<div class="empty" style="padding:34px 10px"><div class="spinner"></div><b style="margin-top:14px;display:block">${t('leakRunning')}</b></div>`;
    else if (r && r.ok) {
      const ltr = (x) => `<bdi class="ltr mono">${esc(x)}</bdi>`;
      const ipT = r.ip.state === 'ok' ? t('leakIpOk', { ip: ltr(r.ip.seen), c: esc(r.ip.country || '') }) : r.ip.state === 'leak' ? t('leakIpBad', { ip: ltr(r.ip.seen) }) : t('leakUnknown');
      const v6T = r.v6.state === 'leak' ? t('leakV6Bad', { ip: ltr(r.v6.seen) }) : r.v6.has ? t('leakV6Ok') : t('leakV6None');
      const srv = r.dns.servers.map((d) => [d.country, d.org].filter(Boolean).join(' – ') || d.ip).filter((x, i, a) => a.indexOf(x) === i).map(esc).join('، ');
      const dnsT = r.dns.state === 'ok' ? t('leakDnsOk', { s: `<bdi>${srv}</bdi>` }) : r.dns.state === 'leak' ? t('leakDnsBad', { s: `<bdi>${srv}</bdi>` }) : t('leakUnknown');
      h += `<div class="leak-banner ${r.state}">${ic(icon[r.state][0])}<div><b>${t(r.state === 'ok' ? 'leakAllOk' : r.state === 'leak' ? 'leakFound' : 'leakPartial')}</b><small>${t(r.state === 'leak' ? (isWin() && r.mode !== 'tun' ? 'leakAdviceTun' : 'leakAdvice') : r.road === 'port' ? 'leakRoadPort' : r.mode === 'proxy' ? 'leakRoadProxy' : 'leakRoadTun')}</small></div></div>
        <div class="card">${row(r.ip.state, t('leakIp'), ipT)}${row(r.v6.state, 'IPv6', v6T)}${row(r.dns.state, 'DNS', dnsT)}</div>`;
    } else if (!on) h += `<div class="info-box warn">${ic('triangle-alert')}<span>${t('leakNeedConn')}</span></div>`;
    if (!L.running) h += `<button class="btn primary block rp" data-act="leak-run" style="margin-top:14px" ${on ? '' : 'disabled'}>${ic('radar')}${t(r ? 'leakAgain' : 'leakStart')}</button>`;
    box.innerHTML = h;
  }
  async function runLeak() {
    if ((S.leak || {}).running) return;
    S.leak = { running: true, result: null }; renderLeak();
    const r = await api.invoke('leak:run').catch(() => null);
    S.leak = { running: false, result: r && r.ok ? r : null };
    if (!r || !r.ok) toast('err', t(r && r.code === 'NOT_CONNECTED' ? 'leakNeedConn' : 'leakFailed'));
    renderLeak();
  }
  function logLine(l) { const c = /\b(error|fatal|failed)\b/i.test(l.text) ? 'e' : /\bwarn/i.test(l.text) ? 'w' : l.src === 'app' ? 'a' : ''; return `<div class="${c}">${esc(l.text)}</div>`; }
  let connTimer = null;
  async function loadConns() {
    const d = await api.invoke('conns:get').catch(() => null); const box = $('#connBox'); if (!box || !d) return;
    const f = S.connFilter || 'all'; const rows = d.rows.filter((r) => f === 'all' || r.route === f).slice(0, 200);
    if (!rows.length) { box.innerHTML = `<div class="empty"><div class="em-ic">${ic('activity')}</div><b>${t(d.off ? 'connLogOff' : d.connected ? 'connsEmpty' : 'connsOff')}</b></div>`; return; }
    const top = box.scrollTop; const now = Date.now(); const cls = { proxy: 'blue', direct: 'green', block: 'red' };
    box.innerHTML = '<div class="card">' + rows.map((r) => `<div class="conn"><span class="dot ${r.live || now - r.last < 5000 ? 'on' : ''}"></span><div class="conn-main"><b title="${esc(r.host)}">${esc(r.host)}</b><small>${r.proc ? `<bdi>${esc(r.proc)}</bdi>` : ''}<bdi>${esc(r.net)}:${r.port}</bdi>${r.n > 1 ? `<span>×${num(r.n)}</span>` : ''}${r.up + r.down > 0 ? `<bdi>${esc(fmtBytes(r.up + r.down))}</bdi>` : ''}${now - r.last >= 60000 ? `<span>${ago(r.last)}</span>` : ''}</small></div><span class="badge ${cls[r.route]}">${t('route_' + r.route)}</span></div>`).join('') + '</div>';
    box.scrollTop = top;
  }
  async function loadLogs() {
    const box = $('#logBox'); if (!box) return;
    const logs = await api.invoke('logs:get') || [];
    box.innerHTML = logs.length ? logs.map(logLine).join('') : `<span style="opacity:.6">${t('logsEmpty')}</span>`;
    const sc = box.parentElement; sc.scrollTop = sc.scrollHeight;
  }

  // ---------- USAGE REPORT ----------
  const pad2 = (n) => String(n).padStart(2, '0');
  const dKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  function fmtDur(secs) { const h = Math.floor(secs / 3600); const m = Math.floor((secs % 3600) / 60); return num(`${h}:${pad2(m)}`); }
  function splitBytes(b) { if (b >= 2 ** 30) return [(b / 2 ** 30).toFixed(2), 'GB']; if (b >= 2 ** 20) return [(b / 2 ** 20).toFixed(1), 'MB']; return [String(Math.round(b / 1024)), 'KB']; }
  const fb = (b) => { const [v, u] = splitBytes(b); return `${num(v)} ${u}`; };
  function usageRange(U, range) {
    const now = new Date(U.now); const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayAt = (off) => new Date(today.getTime() - off * 86400000 + 43200000);
    let days = []; let prev = [];
    if (range === 'today') { days = [0]; prev = [1]; } else if (range === 'yesterday') { days = [1]; prev = [2]; } else if (range === '7') { days = [6, 5, 4, 3, 2, 1, 0]; prev = [13, 12, 11, 10, 9, 8, 7]; } else if (range === '30') { for (let i = 29; i >= 0; i--) days.push(i); for (let i = 59; i >= 30; i--) prev.push(i); }
    const sum = { up: 0, down: 0, secs: 0, by: {} }; const bars = [];
    const addDay = (key, into) => { const d = U.days[key]; if (!d) return; into.up += d.up; into.down += d.down; into.secs += d.secs || 0; if (into.by) for (const id of Object.keys(d.by || {})) { const b = into.by[id] || (into.by[id] = { up: 0, down: 0, secs: 0 }); b.up += d.by[id].up; b.down += d.by[id].down; b.secs += d.by[id].secs || 0; } };
    let prevSum = null;
    if (range === 'all') {
      const keys = Object.keys(U.days).sort(); for (const k of keys) addDay(k, sum);
      const months = {}; for (const k of keys) { const m = k.slice(0, 7); const x = months[m] || (months[m] = { up: 0, down: 0 }); x.up += U.days[k].up; x.down += U.days[k].down; }
      for (const m of Object.keys(months).sort().slice(-12)) bars.push({ label: m, up: months[m].up, down: months[m].down });
    } else {
      for (const off of days) addDay(dKey(dayAt(off)), sum);
      prevSum = { up: 0, down: 0, secs: 0 }; for (const off of prev) addDay(dKey(dayAt(off)), prevSum);
      if (days.length === 1) { const k = dKey(dayAt(days[0])); for (let h = 0; h < 24; h++) { const x = U.hours[`${k}T${pad2(h)}`] || { up: 0, down: 0 }; bars.push({ label: `${pad2(h)}:00`, up: x.up, down: x.down }); } } else for (const off of days) { const k = dKey(dayAt(off)); const x = U.days[k] || { up: 0, down: 0 }; bars.push({ label: k.slice(5), up: x.up, down: x.down }); }
    }
    return { sum, prevSum, bars, nDays: range === 'all' ? Math.max(1, Object.keys(U.days).length) : days.length };
  }
  async function renderUsage() {
    const el = $('#v-usage');
    const U = await api.invoke('usage:get'); if (!U) return;
    S.usage = U; const range = S.usageRange || 'today';
    const R = usageRange(U, range); const total = R.sum.up + R.sum.down; const [tv, tu] = splitBytes(total);
    let delta = '';
    if (R.prevSum) { const pt = R.prevSum.up + R.prevSum.down; if (pt > 0 && total > 0) { const pc = Math.round(((total - pt) / pt) * 100); delta = `<span class="u-delta">${pc >= 0 ? '▲' : '▼'} ${num(Math.abs(pc))}٪ ${t('uVsPrev')}</span>`; } }
    const max = Math.max(1, ...R.bars.map((b) => b.up + b.down));
    const peak = R.bars.reduce((a, b) => ((b.up + b.down) > (a.up + a.down) ? b : a), { up: 0, down: 0, label: '' });
    const bars = R.bars.map((b, i) => { const tt = b.up + b.down; const hd = (b.down / max) * 100; const hu = (b.up / max) * 100; return `<div class="u-bar ${tt ? '' : 'zero'}" data-i="${i}">${tt ? `<i class="u" style="height:${Math.max(hu, b.up ? 1.5 : 0)}%"></i><i class="d" style="height:${Math.max(hd, b.down ? 1.5 : 0)}%"></i>` : ''}</div>`; }).join('');
    const axis = R.bars.length ? [R.bars[0].label, R.bars[Math.floor(R.bars.length / 2)].label, R.bars[R.bars.length - 1].label] : [];
    const items = Object.entries(R.sum.by).map(([id, v]) => ({ id, v, tot: v.up + v.down })).filter((x) => x.tot > 0).sort((a, b) => b.tot - a.tot).slice(0, 40);
    const src = range === 'all' ? Object.entries(U.profiles).map(([id, v]) => ({ id, v, tot: v.up + v.down })).filter((x) => x.tot > 0).sort((a, b) => b.tot - a.tot).slice(0, 40) : items;
    const top = src.length ? src[0].tot : 1;
    const list = src.map((x) => { const meta = U.names[x.id] || U.profiles[x.id] || {}; const gone = !U.names[x.id]; const nm = meta.name || t('uDeleted'); const sess = (U.profiles[x.id] && range === 'all') ? ` · ${num(U.profiles[x.id].sessions || 0)}× ` : ''; return `<div class="u-item">${flagHtml(meta.country, 'sm')}<div class="u-item-main"><div class="u-item-top"><span style="${gone ? 'opacity:.6' : ''}">${esc(nm)}</span><b>${fb(x.tot)}</b></div><div class="u-track"><i style="width:${Math.max(2, (x.tot / top) * 100)}%"></i></div><small>↓ ${fb(x.v.down)}  ↑ ${fb(x.v.up)}  ·  ${fmtDur(x.v.secs || 0)}${sess}  ·  ${num(total ? Math.round((x.tot / total) * 100) : 0)}%</small></div></div>`; }).join('');
    const top0 = $('#v-usage .scroll') ? $('#v-usage .scroll').scrollTop : 0;
    el.innerHTML = `<div class="page-head sub"><button class="icon-btn surface" data-act="usage-back">${ic('chevron-right', 'flip-ltr')}</button><h1>${t('usage')}</h1><button class="head-btn icon" data-act="usage-menu">${ic('ellipsis-vertical')}</button></div>
      <div class="scroll">${segc('usageRange', [['today', t('uToday')], ['yesterday', t('uYesterday')], ['7', t('u7')], ['30', t('u30')], ['all', t('uAll')]], range).replace(/data-act="seg"/g, 'data-act="usage-range"')}
      <div class="u-hero"><div class="cap"><span>${t('uTotal')}</span>${delta}</div><div class="big"><span>${num(tv)}</span><small>${tu}</small></div>
        <div class="u-split"><div><span>${ic('arrow-down')}${t('download')}</span><b>${fb(R.sum.down)}</b></div><div><span>${ic('arrow-up')}${t('upload')}</span><b>${fb(R.sum.up)}</b></div></div></div>
      <div class="u-tiles"><div class="u-tile"><span>${t('uTime')}</span><b>${fmtDur(R.sum.secs)}</b></div><div class="u-tile"><span>${t('uAvg')}</span><b>${fb(total / R.nDays)}</b></div><div class="u-tile"><span>${t('uPeak')}</span><b>${peak.up + peak.down ? esc(peak.label) : '—'}</b></div></div>
      ${total ? `<div class="u-chart"><h4><span>${t(R.bars.length === 24 ? 'uChartHour' : 'uChartDay')}</span><small>max ${fb(max)}</small></h4><div class="u-bars" id="uBars">${bars}</div><div class="u-axis">${axis.map((a) => `<span>${esc(a)}</span>`).join('')}</div><div class="u-tip" id="uTip"></div><div class="u-legend"><span><i style="background:var(--green-2)"></i>${t('download')}</span><span><i style="background:var(--primary)"></i>${t('upload')}</span></div></div>
      <div class="u-list"><h4>${t('uByConfig')}</h4>${list || `<div class="empty" style="padding:18px">${t('uEmpty')}</div>`}</div>` : `<div class="empty"><div class="em-ic">${ic('chart-column')}</div><b>${t('uEmpty')}</b></div>`}</div>`;
    if ($('#v-usage .scroll')) $('#v-usage .scroll').scrollTop = top0;
    const ub = $('#uBars'); if (ub) ub.addEventListener('mousemove', (e) => { const b = e.target.closest('.u-bar'); const tip = $('#uTip'); if (!b || !tip) return; const x = R.bars[Number(b.dataset.i)]; tip.textContent = `${x.label}   ↓ ${fb(x.down)}   ↑ ${fb(x.up)}`; });
  }
  // pushed by the main process every second while connected: keeps the numbers live
  let usageDraw = 0;
  function onUsageTick(x) {
    const el = $('#usageToday'); if (el) el.textContent = x.today > 0 ? fb(x.today) : '';
    if (S.view === 'usage' && !document.hidden && !menuEl && !overlay && Date.now() - usageDraw > 1900) { usageDraw = Date.now(); renderUsage(); }
  }
  async function updateUsageToday() {
    const el = $('#usageToday'); if (!el) return;
    const U = await window.api.invoke('usage:get').catch(() => null); if (!U) return;
    const d = U.days[dKey(new Date(U.now))]; el.textContent = d && (d.up + d.down) > 0 ? fb(d.up + d.down) : '';
  }
  function hideSplash() { const sp = $('#splash'); if (sp) sp.classList.add('done'); }

  // ---------- navigation ----------
  function renderNav() {
    const items = [['home', 'house'], ['locations', 'earth'], ['subs', 'layers'], ['settings', 'sliders-horizontal']];
    $('#nav').innerHTML = items.map(([v, i]) => `<button class="nav-btn ${S.view === v ? 'active' : ''}" data-act="nav" data-v="${v}">${ic(i)}<span class="lbl">${t(v)}</span></button>`).join('');
  }
  function go(view) {
    S.view = view; closeMenu();
    // a settings page left open must not stay (invisibly) on top of the other screens and swallow their clicks
    if (view !== 'settings' && S.subpage) { S.subpage = null; const sp = $('#subpage'); if (sp) sp.classList.remove('open'); if (logTimer) { clearInterval(logTimer); logTimer = null; } }
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'v-' + view));
    renderNav();
    if (view !== 'usage') S.prevView = view;
    if (view === 'locations') renderLocations(); if (view === 'subs') renderSubs(); if (view === 'settings') { S.subpage = null; renderSettings(); }
    if (view === 'usage') renderUsage();
    if (view === 'home') { updateHome(); layoutMap(); if (S.map) S.map.start(); } else if (S.map) S.map.stop();
  }
  function applyChrome() {
    const s = st();
    window.I18N.setLang(s.language);
    const dark = s.theme === 'dark' || (s.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.classList.toggle('reduce', !!s.reduceMotion);
    $('#tbTitle').innerHTML = `<span>Paradis</span>${S.data.admin && isWin() ? '<span class="tb-badge">Admin</span>' : ''}`;
    $('#tbMin').innerHTML = ic('minus'); $('#tbClose').innerHTML = ic('x');
    $('#tbMin').title = t('minimize'); $('#tbClose').title = t('close');
  }
  function renderAll() { applyChrome(); renderHome(); renderNav(); go(S.view); }

  // ---------- actions ----------
  const A = {
    'win-min': () => api.invoke('win:minimize'), 'win-close': () => api.invoke('win:close'),
    nav: (el) => go(el.dataset.v), 'go-locations': () => go('locations'), toggle: toggleConn,
    theme: async () => { await setS({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }); renderAll(); },
    lang: async () => { await setS({ language: st().language === 'fa' ? 'en' : 'fa' }); renderAll(); },
    'set-mode': async (el) => { if (st().mode === el.dataset.v) return; await setS({ mode: el.dataset.v }); updateHome(); },
    'go-locations': () => go('locations'),
    best: () => connectBest(),
    speed: () => openSpeed(),
    'backup-export': async () => { const r = await api.invoke('backup:export') || {}; if (r.ok) toast('ok', t('backupSaved').replace('{n}', num(r.count))); },
    'backup-import': async () => { const r = await api.invoke('backup:import') || {}; if (r.canceled) return; if (r.ok) { toast('ok', t('backupRestored').replace('{n}', num(r.added)).replace('{s}', num(r.subs))); renderSettingsKeepScroll(); } else toast('err', t('backupBad')); },
    'ks-release': async (el) => { if (el) el.disabled = true; toast('info', t('ksReleasing')); const r = await api.invoke('conn:releaseKs') || {}; if (r.ok) toast('ok', t('ksReleased')); else { toast('err', t('ksReleaseFail')); if (el) el.disabled = false; } },
    'ks-use-tun': async () => { await setS({ mode: 'tun', killSwitch: true }); renderSettingsKeepScroll(); },
    'vpn-settings': () => api.invoke('vpn:settings'), 'add-camera': async () => reportImport(await api.invoke('import:qrCamera')),
    'app-toggle': async (el) => { const cur = (st().splitApps || []).slice(); const i = cur.findIndex((a) => a.pkg === el.dataset.pkg); if (i >= 0) cur.splice(i, 1); else cur.push({ pkg: el.dataset.pkg, name: el.dataset.name }); const top = $('#subpage .scroll').scrollTop; await setS({ splitApps: cur, splitMode: st().splitMode === 'off' && cur.length ? 'exclude' : st().splitMode }); renderSubpage(); $('#subpage .scroll').scrollTop = top; },
    usage: () => go('usage'), 'usage-back': () => go(S.prevView || 'home'),
    'usage-range': (el) => { S.usageRange = el.dataset.v; renderUsage(); },
    'usage-menu': (el) => openMenu(el, [
      { k: 'e', icon: 'file-down', label: t('uExport'), fn: async () => { const r = await api.invoke('usage:export'); if (r && r.ok) toast('ok', t('uSaved'), r.path); } },
      '-',
      { k: 'r', icon: 'trash-2', label: t('uReset'), danger: true, fn: async () => { if (await confirmDlg(t('uResetQ'), t('delete'), true)) { await api.invoke('usage:reset'); renderUsage(); } } },
    ]),
    'copy-ip': async () => { if (S.status.ipInfo) { await api.invoke('clipboard:write', S.status.ipInfo.ip); toast('ok', t('copied'), S.status.ipInfo.ip); } },
    'tun-repair': async () => { if (!(await confirmDlg(t('tunRepairQ'), t('tunRepair')))) return; toast('info', t('tunRepairing')); const x = await api.invoke('tun:repair'); if (x && x.ok) toast('ok', t('tunRepaired')); else toast('err', t('eERROR'), x && x.error); },
    add: openAdd, 'add-clip': async () => reportImport(await api.invoke('import:clipboard')), 'add-sub': () => openSubDialog(''),
    'add-screen': async () => reportImport(await api.invoke('import:qrScreen')), 'add-qrimg': async () => reportImport(await api.invoke('import:qrImage')),
    'add-warp': openWarp, 'add-manual': openManual, 'add-file': async () => reportImport(await api.invoke('import:file')),
    'ping-all': () => { if (S.pingRunning) api.invoke('ping:stop'); else api.invoke('ping:run', filtered().map((p) => p.id)); },
    'loc-menu': (el) => openMenu(el, [
      { k: 'p', icon: 'clipboard-paste', label: t('pasteClipboard'), fn: async () => reportImport(await api.invoke('import:clipboard')) },
      { k: 's', icon: 'gauge', label: t('sortByPing') + (S.sortPing ? ' ✓' : ''), fn: () => { S.sortPing = !S.sortPing; renderList(); } },
      '-',
      { k: 'd', icon: 'trash-2', label: t('deleteDead'), danger: true, fn: async () => { const ids = filtered().filter((p) => p.ping != null && p.ping < 0).map((p) => p.id); if (!ids.length) { toast('info', t('noDead')); return; } if (await confirmDlg(t('deleteDeadQ', { n: num(ids.length) }), t('delete'), true)) { await api.invoke('profiles:delete', ids); toast('ok', t('deleted')); } } },
    ]),
    filter: (el) => { S.filter = el.dataset.v; renderList(); },
    'row-menu': (el, e) => { e.stopPropagation(); rowMenu(el); },
    'sub-menu': (el) => {
      const id = el.closest('.sub-card').dataset.sub; const x = S.data.subs.find((s) => s.id === id); if (!x) return;
      const items = [
        { k: 'e', icon: 'pencil', label: t('editSub'), fn: () => openSubDialog('', x) },
        { k: 'c', icon: 'copy', label: t('copyUrl'), fn: async () => { await api.invoke('clipboard:write', x.url); toast('ok', t('copied')); } },
      ];
      if (x.webUrl) items.push({ k: 'w', icon: 'share-2', label: t('renew'), fn: () => api.invoke('open:external', x.webUrl) });
      items.push('-', { k: 'd', icon: 'trash-2', label: t('delete'), danger: true, fn: async () => { if (await confirmDlg(t('deleteSubQ'), t('delete'), true)) { await api.invoke('subs:delete', id); toast('ok', t('deleted')); } } });
      openMenu(el, items);
    },
    'sub-update': (el) => updateSubs(el.closest('.sub-card').dataset.sub), 'sub-update-all': () => updateSubs(null),
    'sub-show': (el) => { S.filter = 'sub:' + el.closest('.sub-card').dataset.sub; S.query = ''; go('locations'); },
    sw: async (el) => { const k = el.dataset.k; const v = !st()[k]; el.classList.toggle('on', v); await setS({ [k]: v }); if (k === 'reduceMotion') applyChrome(); renderSettingsKeepScroll(); },
    seg: async (el) => { const k = el.dataset.k; await setS({ [k]: el.dataset.v }); if (k === 'language') { renderAll(); return; } renderSettingsKeepScroll(); },
    'open-sub': (el) => openSub(el.dataset.v), 'close-sub': closeSub,
    'map-connect': (el) => mapConnect(el.dataset.v),
    'leak-run': () => runLeak(),
    'copy-text': async (el) => { await api.invoke('clipboard:write', el.dataset.v); toast('ok', t('copied'), el.dataset.v); },
    'share-fw': async () => { const r = await api.invoke('share:fw') || {}; if (r.ok) toast('ok', t('shareFwOk')); else if (!r.cancelled) toast('err', t('shareFwFail')); loadShare(); },
    'share-newpass': async () => { await api.invoke('share:newpass'); loadShare(); },
    'app-pick': async () => { const list = await api.invoke('apps:pick') || []; if (!list.length) return; const cur = (st().splitApps || []).slice(); for (const a of list) if (!cur.find((c) => c.name.toLowerCase() === a.name.toLowerCase())) cur.push(a); await setS({ splitApps: cur, splitMode: st().splitMode === 'off' ? 'exclude' : st().splitMode }); renderSubpage(); },
    'app-add-name': async () => { const v = $('#appName').value.trim().replace(/^.*[\\/]/, ''); if (!v) return; const cur = (st().splitApps || []).slice(); if (!cur.find((c) => c.name.toLowerCase() === v.toLowerCase())) cur.push({ name: v }); await setS({ splitApps: cur, splitMode: st().splitMode === 'off' ? 'exclude' : st().splitMode }); renderSubpage(); },
    'app-del': async (el) => { const cur = (st().splitApps || []).slice(); cur.splice(Number(el.dataset.i), 1); await setS({ splitApps: cur }); renderSubpage(); },
    'logs-copy': async () => { const logs = await api.invoke('logs:get') || []; await api.invoke('clipboard:write', logs.map((l) => l.text).join('\n')); toast('ok', t('copied')); },
    'conn-filter': (el) => { S.connFilter = el.dataset.v; renderSubpage(); }, 'conns-clear': async () => { await api.invoke('conns:clear'); loadConns(); },
    'logs-clear': async () => { await api.invoke('logs:clear'); loadLogs(); },
    'open-data': () => api.invoke('open:dataDir'),
    'relaunch-admin': async () => { const x = await api.invoke('admin:relaunch') || {}; if (!x.ok && x.error === 'dev') toast('info', t('devOnly')); },
    reset: async () => { if (await confirmDlg(t('resetQ'), t('delete'), true)) { await api.invoke('data:reset'); toast('ok', t('deleted')); } },
    quit: () => api.invoke('app:quit'),
  };
  let lastClick = { id: null, t: 0 };
  document.addEventListener('pointerdown', ripple);
  document.addEventListener('click', (e) => {
    if (menuEl && !e.target.closest('.menu')) closeMenu();
    const el = e.target.closest('[data-act]');
    if (el) { const fn = A[el.dataset.act]; if (fn) { fn(el, e); return; } }
    const row = e.target.closest('.row[data-id]');
    if (row) {
      const id = row.dataset.id; const now = Date.now(); const twice = lastClick.id === id && now - lastClick.t < 450; lastClick = { id: twice ? null : id, t: now };
      selectProfile(id, twice);
    }
  });
  document.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset.list) { await setS({ [el.dataset.list]: el.value.split(/[\r\n]+/).map((x) => x.trim()).filter(Boolean) }); return; }
    const k = el.dataset.k; if (!k) return;
    let v = el.value;
    if (k === 'mixedPort') { v = parseInt(v, 10); if (!(v >= 1024 && v <= 65000)) { el.value = st().mixedPort; return; } }
    if (k === 'sharePort') { v = parseInt(v, 10); if (!(v >= 1024 && v <= 65000) || v === Number(st().mixedPort)) { el.value = st().sharePort; return; } }
    if (k === 'tunMtu') { v = parseInt(v, 10); if (!(v >= 1280 && v <= 9000)) { el.value = st().tunMtu; return; } }
    if (k === 'subAutoUpdateHours') v = Number(v);
    if ((k === 'fragmentLength' || k === 'fragmentDelay') && !/^\d+(-\d+)?$/.test(v.trim())) { el.value = st()[k]; return; }
    if (typeof v === 'string') v = v.trim();
    await setS({ [k]: v });
    if (k === 'theme') renderAll();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (menuEl) closeMenu(); else if (overlay) closeOverlay(); else if (S.subpage) closeSub(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { api.invoke('import:clipboard').then(reportImport); }
  });
  window.addEventListener('resize', () => { layoutMap(); });
  setInterval(() => { const el = $('#timer'); if (el && S.status.state === 'connected') el.textContent = fmtTimer(Date.now() - S.status.since); }, 1000);
  document.addEventListener('visibilitychange', () => { if (!S.map) return; if (document.hidden) S.map.stop(); else if (S.view === 'home') S.map.start(); });

  // ---------- push events ----------
  function onStatus(s) {
    const prev = S.status; S.status = s;
    if (s.state !== 'connected') { S.stats = { up: 0, down: 0, totalUp: 0, totalDown: 0 }; S.hist.up = []; S.hist.down = []; }
    if (s.state === 'connected' && prev.state !== 'connected' && s.fallback) toast('info', t('fallbackCore', { c: s.core === 'xray' ? 'Xray' : 'sing-box' }));
    if (s.state === 'connected' && s.delay === -1 && S.noNetToastFor !== s.since) { S.noNetToastFor = s.since; toast('err', t('noInternet')); }
    if (s.state === 'disconnected' && s.error && s.error.code === 'CORE_EXIT' && prev.state === 'connected') toast('err', t('eCORE_EXIT'), (s.error.detail || '').split('\n').pop());
    updateHome();
    if (S.view === 'locations') renderList();
  }
  // A click only counts when it starts and ends on the same element. Live updates redraw the lists, so an
  // update arriving while the button is down used to swallow the click: hold updates until it is released.
  let pressed = false; let pressTimer = null; const held = [];
  function release() { if (!pressed) return; pressed = false; clearTimeout(pressTimer); setTimeout(() => { while (held.length && !pressed) onPush(...held.shift()); }, 0); }
  window.addEventListener('pointerdown', () => { pressed = true; clearTimeout(pressTimer); pressTimer = setTimeout(release, 1500); }, true);
  for (const ev of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(ev, release, true);
  api.on((type, payload) => { if (pressed || held.length) held.push([type, payload]); else onPush(type, payload); });
  function onPush(type, payload) {
    if (type === 'data') {
      const langChanged = S.data && payload.settings.language !== window.I18N.lang;
      const sig = (d) => ({ p: JSON.stringify([d.profiles, d.selectedId]), u: JSON.stringify(d.subs), s: JSON.stringify([d.settings, d.admin, d.versions, d.cores]) });
      const before = S.data ? sig(S.data) : { p: '', u: '', s: '' }; const after = sig(payload);
      S.data = payload; S.status = payload.status;
      if (langChanged) { renderAll(); return; }
      // re-render only what actually changed, so lists do not flicker or jump
      if (before.s !== after.s) applyChrome();
      if (before.p !== after.p || before.s !== after.s) updateHome();
      if (S.view === 'locations' && (before.p !== after.p || before.u !== after.u)) renderList();
      if (S.view === 'subs' && (before.u !== after.u || before.p !== after.p)) renderSubs();
      if (S.view === 'settings' && before.s !== after.s && document.activeElement && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) renderSettingsKeepScroll();
    } else if (type === 'status') {
      const was = S.status ? S.status.state : '';
      onStatus(payload);
      if (payload.state !== was && S.view === 'settings') { if (S.subpage === 'leak') { if (payload.state !== 'connected') S.leak = null; renderLeak(); } else if (S.subpage === 'share' && (payload.state === 'connected' || payload.state === 'disconnected')) loadShare(); }
      if (payload.state !== was) refreshMapCard();
    }
    else if (type === 'connError') showConnError(payload);
    else if (type === 'boot') hideSplash();
    else if (type === 'usage') onUsageTick(payload);
    else if (type === 'bestState') { S.bestRunning = !!payload.running; paintBest(); refreshMapCard(); }
    else if (type === 'speed') onSpeed(payload);
    else if (type === 'notice') toast(payload.kind || 'info', t(payload.key).replace('{name}', payload.name || ''));
    else if (type === 'stats') {
      S.stats = payload; S.hist.up.push(payload.up); S.hist.down.push(payload.down);
      if (S.hist.up.length > 60) { S.hist.up.shift(); S.hist.down.shift(); }
      if (S.view === 'home') updateStats();
    } else if (type === 'ping') {
      S.pinging.delete(payload.id);
      const p = profiles().find((x) => x.id === payload.id); if (p) p.ping = payload.ms;
      const cell = document.querySelector(`[data-ping="${payload.id}"]`); if (cell && p) cell.innerHTML = pingHtml(p);
      const pg = $('#pingProg'); if (pg && S.pingTotal) pg.textContent = t('stop') + ' · ' + t('pingProgress', { a: num(S.pingTotal - S.pinging.size), b: num(S.pingTotal) });
      if (p && p.id === S.data.selectedId) updateHome();
    } else if (type === 'pingState') {
      S.pingRunning = payload.running; S.pinging = new Set(payload.running ? payload.ids : []); S.pingTotal = payload.running ? payload.ids.length : 0;
      if (S.view === 'locations') renderList();
    } else if (type === 'log') {
      const box = $('#logBox'); if (box) { if (!box.querySelector('div')) box.innerHTML = ''; box.insertAdjacentHTML('beforeend', logLine(payload)); const sc = box.parentElement; if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80) sc.scrollTop = sc.scrollHeight; }
    } else if (type === 'warp') { const el = $('#warpState'); if (el) el.textContent = payload.stage === 'scan' ? t('warpScan', { a: num(payload.i), b: num(payload.n) }) : t('warpRegister'); }
  }

  window.__back = () => { if (menuEl) { closeMenu(); return true; } if (overlay) { closeOverlay(); return true; } if (S.subpage) { closeSub(); return true; } if (S.view !== 'home') { go(S.view === 'usage' ? (S.prevView || 'home') : 'home'); return true; } return false; };
  // hooks used by the automated screenshot run
  window.__ui = { go, openAdd, openSub, openEdit, openSpeed, toast, renderUsage, state: S, onStatus, renderLeak, openMapCard, pushStats(up, down) { S.stats = { up, down, totalUp: 0, totalDown: 0 }; S.hist.up.push(up); S.hist.down.push(down); updateStats(); }, renderAll };

  api.invoke('state:get').then((d) => {
    S.data = d; S.status = d.status;
    renderAll();
    setTimeout(hideSplash, 150); updateUsageToday();
    setInterval(() => { if (S.view === 'home' && !document.hidden) updateUsageToday(); if (S.view === 'usage' && !document.hidden && S.status.state === 'connected') renderUsage(); }, 20000);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { layoutMap(); if (S.map) S.map.dirty = true; });
  });
})();
