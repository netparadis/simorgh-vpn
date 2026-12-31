'use strict';
// Automated UI walk-through used by CI: fills the (temporary) store with demo data,
// visits every screen and saves PNG captures. Never runs in normal use.
const fs = require('fs');
const path = require('path');
const parser = require('./parser');

const U = '8f3a1b2c-1111-4222-8333-444455556666';
const DEMO = [
  [`vless://${U}@de.example.net:443?type=tcp&security=reality&pbk=jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0&sid=01ab&sni=www.example.org&fp=chrome&flow=xtls-rprx-vision#%F0%9F%87%A9%F0%9F%87%AA%20Frankfurt%2001`, 42, 's'],
  [`trojan://pw@nl.example.net:443?type=grpc&serviceName=g&sni=nl.example.net#NL%20Amsterdam`, 58, 's'],
  [`vless://${U}@fi.example.net:443?type=xhttp&security=tls&sni=fi.example.net&path=%2Fx&mode=auto#Finland%20Helsinki`, 71, 's'],
  ['hysteria2://pw@tr.example.net:443?sni=tr.example.net#Turkey%20Istanbul', 68, 's'],
  ['ss://' + Buffer.from('chacha20-ietf-poly1305:pw').toString('base64') + '@ru.example.net:8388#Russia%20Moscow', -1, 's'],
  ['vmess://' + Buffer.from(JSON.stringify({ v: '2', ps: 'Singapore', add: 'sg.example.net', port: '443', id: U, aid: '0', net: 'ws', path: '/v', tls: 'tls', host: 'sg.example.net' })).toString('base64'), 184, 's'],
  [`vless://${U}@jp.example.net:443?type=grpc&security=tls&sni=jp.example.net&serviceName=g#Japan%20Tokyo`, 210, null],
  [`tuic://${U}:pw@us.example.net:443?sni=us.example.net&alpn=h3#US%20New%20York`, 142, null],
  [`vless://${U}@ae.example.net:80?type=ws&host=ae.example.net&path=%2Fws#UAE%20Dubai`, 96, null],
  [`vless://${U}@gb.example.net:443?type=httpupgrade&security=tls&sni=gb.example.net&path=%2Fh#UK%20London`, 88, null],
];

async function run({ usage, win, engine, store, dir, pushData, app }) {
  fs.mkdirSync(dir, { recursive: true });
  const geo = require('./geo');
  store.data.profiles = []; store.data.subs = [{ id: 'demo', name: 'Demo Plus', url: 'https://example.com/sub/demo', updatedAt: Date.now() - 7 * 60000, count: 6, info: { upload: 12 * 2 ** 30, download: 135 * 2 ** 30, total: 200 * 2 ** 30, expire: Math.floor(Date.now() / 1000) + 29 * 86400 } }];
  for (const [link, ping, sub] of DEMO) { const p = parser.parseLink(link); p.ping = ping; p.country = geo.fromName(p.name); if (sub) p.subId = 'demo'; store.data.profiles.push(p); }
  store.data.profiles[0].favorite = true; store.data.profiles[2].favorite = true;
  store.data.selectedId = store.data.profiles[0].id;
  Object.assign(store.settings, { language: 'fa', theme: 'dark', splitMode: 'exclude', splitApps: [{ name: 'chrome.exe' }, { name: 'Telegram.exe' }] });
  // demo usage history
  if (usage) {
    usage.data = { days: {}, hours: {}, profiles: {} };
    const ps = store.data.profiles; const now = Date.now();
    for (let d = 0; d < 34; d++) for (let h = 8; h < 24; h += 1) {
      const p = ps[(d + (h > 16 ? 1 : 0)) % 4]; const w = (Math.sin(d * 1.7 + h) + 1.4) * (h > 18 ? 2.2 : 1);
      const when = new Date(now - d * 86400000); when.setHours(h, 5, 0, 0); if (when.getTime() > now) continue;
      usage.add({ id: p.id, name: p.name, country: p.country }, w * 9e6, w * 7.5e7, 2400, when);
    }
    for (const p of ps.slice(0, 4)) usage.data.profiles[p.id].sessions = 12;
  }
  win.setSize(504, 880); win.showInactive();
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name) => { await wait(900); const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(dir, name + '.png'), img.toPNG()); console.log('screenshot', name); };
  await new Promise((r) => { if (win.webContents.isLoading()) win.webContents.once('did-finish-load', r); else r(); });
  await wait(1200); pushData(); await wait(1500);
  const fakeOn = `(()=>{const u=window.__ui;u.onStatus({state:'connected',profileId:u.state.data.selectedId,core:'xray',mode:'proxy',since:Date.now()-767000,port:10808,delay:42,ipInfo:{ip:'185.199.110.153',countryCode:'DE',city:'Frankfurt',isp:'Example Hosting'}});let a=9e6,b=4.5e6;for(let i=0;i<40;i++){a=Math.max(2e6,a+(Math.sin(i/3)+Math.random()-.4)*9e5);b=Math.max(1e6,b+(Math.cos(i/4)+Math.random()-.5)*5e5);u.pushStats(b,a)}})()`;
  const fakeOff = "window.__ui.onStatus({state:'disconnected'})";
  try {
    await shot('01-home-dark-off');
    await js(fakeOn); await shot('02-home-dark-on');
    await js("window.__ui.go('locations')"); await shot('03-locations-dark');
    await js("window.__ui.openAdd()"); await shot('04-add-dark');
    await js("document.querySelector('.scrim').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));window.__ui.go('subs')"); await shot('05-subs-dark');
    await js("window.__ui.go('usage')"); await wait(500); await shot('05b-usage-today-dark');
    await js('document.querySelector(\'[data-act=usage-range][data-v="30"]\').click()'); await wait(500); await shot('05c-usage-30-dark');
    await js("window.__ui.go('settings')"); await shot('06-settings-dark');
    await js("window.__ui.openSub('routing')"); await shot('07-routing-dark');
    await js("window.__ui.openSub('split')"); await shot('08-split-dark');
    await js("window.__ui.openSub('advanced')"); await shot('09-advanced-dark');
    store.settings.theme = 'light'; pushData(); await wait(300);
    await js("window.__ui.renderAll();window.__ui.go('home')"); await js(fakeOn); await shot('10-home-light-on');
    await js("window.__ui.go('locations')"); await shot('11-locations-light');
    await js("window.__ui.go('settings')"); await shot('12-settings-light');
    store.settings.language = 'en'; pushData(); await wait(600);
    await js("window.__ui.go('home')"); await js(fakeOff); await shot('13-home-light-en-off');
    store.settings.theme = 'dark'; pushData(); await wait(300);
    await js("window.__ui.renderAll();window.__ui.go('locations')"); await shot('14-locations-dark-en');
    await js("window.__ui.go('home')"); await js(fakeOn); await shot('15-home-dark-en-on');
    // ---- clipboard round trips through the real UI / IPC
    const { nativeImage } = require('electron');
    const clip = require('./clip');
    const checks = {};
    const count = () => store.data.profiles.length;
    const link = `trojan://clip-pass@clip.example.net:443?sni=clip.example.net#Clipboard%20Test`;
    let n0 = count();
    await clip.writeText('\u200f  ' + link + '  ');
    const peek = await js("window.api.invoke('clipboard:peek')");
    checks.peek = !!(peek && peek.kind === 'config' && peek.name === 'Clipboard Test');
    const r1 = await js("window.api.invoke('import:clipboard')");
    checks.pasteText = !!(r1 && r1.added === 1) && count() === n0 + 1;
    const added = store.data.profiles.find((p) => p.name === 'Clipboard Test');
    await clip.writeText('');
    await js(`window.api.invoke('profiles:export', [${JSON.stringify(added ? added.id : '')}])`);
    checks.copyLink = (await clip.readText()) === link;
    const QR = require('qrcode');
    const link2 = `vless://${U}@qr.example.net:443?security=tls&sni=qr.example.net#QR%20Image`;
    n0 = count();
    await clip.writeImage(nativeImage.createFromDataURL(await QR.toDataURL(link2, { margin: 2, width: 420 })));
    const r2 = await js("window.api.invoke('import:clipboard')");
    checks.pasteQrImage = !!(r2 && r2.added === 1) && count() === n0 + 1;
    // QR code visible on screen (shown in a separate window); macOS would stop to ask for screen-recording permission
    if (process.platform !== 'darwin') try {
      const { BrowserWindow } = require('electron');
      const link3 = `trojan://scr@screen.example.net:443?sni=screen.example.net#Screen%20QR`;
      const qw = new BrowserWindow({ width: 460, height: 480, x: 560, y: 40, frame: false, alwaysOnTop: true, backgroundColor: '#ffffff' });
      await qw.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0;display:grid;place-items:center;height:100vh;background:#fff"><img width="400" height="400" src="${await QR.toDataURL(link3, { margin: 3, width: 400 })}"></body>`));
      await wait(1200);
      n0 = count();
      const r3 = await js("window.api.invoke('import:qrScreen')");
      qw.destroy();
      checks.scanScreenQr = !!(r3 && r3.added === 1) && count() === n0 + 1;
      if (process.platform !== 'win32' && !checks.scanScreenQr) { console.log('screen capture unavailable on this platform, skipping'); delete checks.scanScreenQr; }
    } catch (e) { if (process.platform === 'win32') checks.scanScreenQr = false; console.log('screen qr error', e.message); }
    // real paste keystroke path into a text field
    await clip.writeText(link);
    await js("window.__ui.go('locations'); document.querySelector('[data-act=add]').click()"); await wait(700);
    await js("document.querySelector('[data-act=add-manual]').click()"); await wait(700);
    await js("document.querySelector('.dialog textarea').focus()");
    win.focus(); win.webContents.focus(); win.webContents.paste(); await wait(500);
    checks.pasteIntoField = (await js("document.querySelector('.dialog textarea').value")) === link;
    await shot('16-manual-paste');
    // field-by-field editor: open it, change fields, save, and read the result back
    await js("document.querySelector('.scrim') && document.querySelector('.scrim').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))"); await wait(400);
    const pid = await js("window.__ui.state.data.profiles[0].id");
    await js(`window.__ui.openEdit(${JSON.stringify(pid)})`); await wait(900);
    await shot('17-edit-fields');
    checks.editFormFields = (await js("document.querySelectorAll('.dialog.ed [data-f]').length")) >= 8;
    await js("(() => { const set = (k, v) => { const el = document.querySelector('.dialog.ed [data-f=\"' + k + '\"]'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }; set('address', '203.0.113.50'); set('port', '2096'); document.querySelector('.dialog.ed [data-x=\"1\"]').click(); })()"); await wait(900);
    // (the demo config belongs to a subscription, so the edit is stored as a manual copy next to it)
    checks.editFieldsSaved = (await js("window.__ui.state.data.profiles.filter((x) => x.address === '203.0.113.50' && x.port === 2096 && !x.subId).length")) === 1 && !(await js("!!document.querySelector('.dialog.ed')"));
    await js("document.querySelector('.scrim') && document.querySelector('.scrim').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))");
    // backup: a round trip adds nothing twice, restores what was removed, and keeps device-specific settings
    {
      const hooks = global.__paradis; const store = require('./store'); const b = hooks.backupData();
      const same = hooks.restoreBackup(JSON.parse(JSON.stringify(b)));
      const and = hooks.restoreBackup({ app: 'paradis', format: 1, platform: 'android', settings: { mode: 'vpn', blockAds: true }, subs: [{ id: 's9', url: 'https://sub.example.com/x', name: 'From phone' }], profiles: [{ raw: 'trojan://pw@backup.example.com:443?sni=backup.example.com#Backup%20One', favorite: true, sub: '' }, { raw: 'ss://YWVzLTI1Ni1nY206cHc@s.example.com:8388#In%20Sub', sub: 's9' }] });
      await wait(400);
      const st = await js('({ mode: window.__ui.state.data.settings.mode, ads: window.__ui.state.data.settings.blockAds, one: window.__ui.state.data.profiles.filter((p) => p.name === "Backup One" && p.favorite).length, inSub: window.__ui.state.data.profiles.filter((p) => p.name === "In Sub" && p.subId).length, subs: window.__ui.state.data.subs.filter((x) => x.name === "From phone" && x.count === 1).length })');
      checks.backupRoundTrip = same.ok && same.added === 0 && same.subs === 0 && and.ok && and.added === 2 && and.subs === 1 && st.mode !== 'vpn' && st.ads === true && st.one === 1 && st.inSub === 1 && st.subs === 1 && hooks.restoreBackup({ app: 'other' }).ok === false;
      if (!checks.backupRoundTrip) console.log('backup', JSON.stringify({ same, and, st }));
      void store;
    }
    await js("window.__ui.go('locations')"); await wait(500);
    checks.bestRow = await js("!!document.querySelector('#bestRow b') && !document.querySelector('#bestRow').hidden");
    await shot('20-locations-best');
    await js("window.__ui.go('home'); window.__ui.openSpeed()"); await wait(1200);
    await shot('21-speed-test');
    checks.speedDialog = await js("!!document.querySelector('.dialog.speed .sp-num')");
    await js("document.querySelector('.dialog.speed [data-x=\"close\"]').click()"); await wait(9000);
    // connection-health notices on the home screen
    await js("window.__ui.go('home'); window.__ui.onStatus(Object.assign({}, window.__ui.state.status, { state: 'disconnected', health: 'offline', killSwitch: false }))"); await wait(500);
    await shot('18-net-offline');
    await js("window.__ui.onStatus(Object.assign({}, window.__ui.state.status, { state: 'connected', since: Date.now() - 65000, health: 'server' }))"); await wait(500);
    await shot('19-server-not-responding');
    checks.healthNotice = await js("!!document.querySelector('.ks-banner.net')");
    await js("window.__ui.onStatus(Object.assign({}, window.__ui.state.status, { health: '' }))"); await wait(300);
    // real mouse input: a click must survive a list refresh in the middle, and the filter row must scroll
    {
      await js("document.querySelector('.scrim') && document.querySelector('.scrim').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))"); await wait(500);
      for (const n of ['Subscription', '@FPVPNbot', 'Another subscription']) store.data.subs.push({ id: 'x' + n, name: n, url: 'https://example.com/' + n, updatedAt: Date.now(), count: 0, info: null });
      const wc = win.webContents; const at = (sel, i) => js(`(()=>{const r=document.querySelectorAll(${JSON.stringify(sel)})[${i || 0}].getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
      const click = async (pos, mid, n = 1) => { wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: n, ...pos }); await wait(50); if (mid) mid(); await wait(60); wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: n, ...pos }); await wait(500); };
      store.settings.language = 'fa'; pushData(); await wait(500);
      await js("window.__ui.state.filter='all'; window.__ui.state.query=''; window.__ui.go('locations')"); await wait(600);
      const target = await js("document.querySelectorAll('.row')[3].dataset.id"); store.data.selectedId = store.data.profiles[0].id; pushData(); await wait(400);
      await click(await at('.row .row-main', 3), () => { store.data.profiles[5].favorite = !store.data.profiles[5].favorite; pushData(); });
      checks.clickSurvivesRefresh = store.data.selectedId === target;
      const box = await at('#chips'); const vis = "(()=>{const c=document.querySelector('#chips').getBoundingClientRect();const l=[...document.querySelectorAll('#chips .chip')].pop().getBoundingClientRect();return l.left>=c.left-1&&l.right<=c.right+1})()";
      const before = await js(vis);
      for (let i = 0; i < 6; i++) { wc.sendInputEvent({ type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: -120 }); await wait(80); }
      await wait(300); checks.chipsWheel = !before && await js(vis); await shot('22-chips-scrolled');
      await js("document.querySelector('#chips').scrollLeft = 0"); await wait(200);
      wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: 120, y: box.y }); for (let x = 140; x <= 480; x += 20) { wc.sendInputEvent({ type: 'mouseMove', x, y: box.y, modifiers: ['leftButtonDown'] }); await wait(10); } wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: 480, y: box.y }); await wait(300);
      checks.chipsDrag = (await js("document.querySelector('#chips').scrollLeft")) < -200 && (await js('window.__ui.state.filter')) === 'all';
      await click(await js("(()=>{const r=[...document.querySelectorAll('#chips .chip')].pop().getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()"));
      // nothing but the row itself may move: the window's own containers must stay at zero, in both languages and at any width
      const shifted = "[document.scrollingElement,...document.querySelectorAll('*')].filter(e=>e.scrollLeft&&e.id!=='chips'&&!e.closest('#chips')).map(e=>(e.id||e.className||e.tagName)+':'+e.scrollLeft)";
      const moved = [];
      for (const lang of ['en', 'fa']) {
        store.settings.language = lang; pushData(); await wait(500);
        const count = await js("document.querySelectorAll('#chips .chip').length");
        for (let i = 0; i < count; i++) for (const n of [i, count - 1 - i]) { await js(`document.querySelectorAll('#chips .chip')[${n}].click()`); await wait(120); const m = await js(shifted); if (m.length) moved.push(lang + n + ' ' + m); }
        for (const v of ['home', 'subs', 'settings', 'locations']) { await js(`window.__ui.go('${v}')`); await wait(250); const m = await js(shifted); if (m.length) moved.push(lang + v + ' ' + m); }
      }
      checks.windowNeverShifts = !moved.length; if (moved.length) console.log('shifted', JSON.stringify(moved.slice(0, 6)));
      await js("[...document.querySelectorAll('#chips .chip')].pop().click()"); await wait(400); await shot('22b-last-filter');
      checks.chipsClick = (await js('window.__ui.state.filter')) === 'mine' && await js(vis);
      await js("window.__ui.state.filter='all'; window.__ui.go('locations')"); await wait(400);
      // chain: menu -> picker -> stored, shown in the list, removable
      await click(await at('.row [data-act=row-menu]', 1)); await click(await at('.menu [data-k=v]')); await wait(400); await shot('23-chain-picker');
      const pickId = await js("document.querySelectorAll('.pick-list .opt')[1].dataset.v"); await click(await at('.pick-list .opt', 1)); await wait(400);
      const chained = store.data.profiles.find((p) => p.via); checks.chainSet = !!chained && chained.via === pickId && await js("!!document.querySelector('.row .via')"); await shot('24-chain-in-list');
      const hooks = global.__paradis; const bk = hooks.backupData(); checks.chainBackup = bk.profiles.filter((p) => p.via).length === 1;
      await js(`window.api.invoke('profiles:via', ${JSON.stringify(chained ? chained.id : '')}, '')`); checks.chainRemoved = !store.data.profiles.some((p) => p.via);
      await js("document.querySelector('[data-act=add]').click()"); await wait(700); await js("document.querySelector('[data-act=add-warp]').click()"); await wait(600); await shot('25-warp');
      checks.warpDialog = await js("!!document.querySelector('.dialog [data-x=go]')"); await js("document.querySelector('.dialog [data-x=close]').click()"); await wait(500);
      const now = Date.now(); for (const [h, port, route, n] of [['www.aparat.com', 443, 'direct', 4], ['ads.example.com', 443, 'block', 2], ['www.youtube.com', 443, 'proxy', 9], ['web.telegram.org', 443, 'proxy', 1]]) for (let i = 0; i < n; i++) engine.conns.access(`x accepted tcp:${h}:${port} [mixed-in -> ${route}]`, false, now);
      await js("window.__ui.go('settings'); window.__ui.openSub('conns')"); await wait(900); await shot('26-connections');
      checks.connections = (await js("document.querySelectorAll('.conn').length")) === 4; engine.conns.reset();
      await js("window.__ui.go('home')"); await wait(300);
    }
    // ---- the map answers the mouse: drag turns it, a country dot opens its card, the bars above still work
    {
      const wc = win.webContents;
      const click = async (pos) => { wc.sendInputEvent({ type: 'mouseMove', ...pos }); await wait(40); wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...pos }); await wait(60); wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...pos }); await wait(450); };
      store.settings.language = 'fa'; pushData(); await wait(400);
      await js("window.__ui.go('home'); window.__ui.onStatus({ state: 'disconnected' })"); await wait(1500);
      // a settings page left open must not lie invisibly over the other screens
      await js("window.__ui.go('settings'); window.__ui.openSub('dns')"); await wait(500); await js("window.__ui.go('home')"); await wait(600);
      checks.nothingOverMap = (await js("document.elementFromPoint(250, 250).id")) === 'map';
      await js("window.__ui.go('settings'); window.__ui.openSub('dns')"); await wait(500); await js("window.__ui.go('locations')"); await wait(600);
      checks.nothingOverList = await js("(() => { const r = document.querySelector('.row .row-main').getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!e.closest('.row'); })()");
      await js("window.__ui.go('home')"); await wait(1200);
      const lon0 = await js('window.__ui.state.map.view.lon');
      const y = 250;
      wc.sendInputEvent({ type: 'mouseMove', x: 150, y }); wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: 150, y });
      for (let x = 160; x <= 330; x += 10) { wc.sendInputEvent({ type: 'mouseMove', x, y, modifiers: ['leftButtonDown'] }); await wait(12); }
      wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: 330, y }); await wait(500);
      const lon1 = await js('window.__ui.state.map.view.lon');
      checks.mapDrag = Math.abs(lon1 - lon0) > 8 && !(await js("document.querySelector('#mapCard').classList.contains('open')"));
      await shot('27-map-dragged');
      // it stays where it was put while the app keeps refreshing
      pushData(); await wait(700); checks.mapStays = Math.abs((await js('window.__ui.state.map.view.lon')) - lon1) < 0.5;
      const z0 = await js('window.__ui.state.map.target.k'); wc.sendInputEvent({ type: 'mouseWheel', x: 250, y, deltaX: 0, deltaY: 120 }); await wait(400);
      checks.mapZoom = (await js('window.__ui.state.map.target.k')) > z0;
      wc.sendInputEvent({ type: 'mouseWheel', x: 250, y, deltaX: 0, deltaY: -120 }); await wait(300);
      // bring a country other than the chosen one into view and click its dot
      const code = await js("(() => { const m = window.__ui.state.map; const p = m.pins.find((x) => x.code !== m.sel); m.view.lon = m.target.lon = p.lon; m.view.lat = m.target.lat = p.lat + 6; m.touch(); return p.code; })()"); await wait(1800);
      const dot = await js(`(() => { const m = window.__ui.state.map; const h = m.hit.find((x) => x.code === ${JSON.stringify(code)}); const r = m.c.getBoundingClientRect(); return h ? { x: Math.round(r.left + h.x), y: Math.round(r.top + h.y) } : null; })()`);
      if (dot) await click(dot);
      const card = await js("(() => { const el = document.querySelector('#mapCard'); const r = el.getBoundingClientRect(); return { open: el.classList.contains('open'), text: el.innerText, btn: !!el.querySelector('[data-act=map-connect]'), inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0, flag: !!el.querySelector('.mc-flag') }; })()");
      checks.mapCard = !!dot && card.open && card.btn && card.flag && card.inside && /کانفیگ/.test(card.text);
      if (!checks.mapCard) console.log('map card', JSON.stringify({ code, dot, card }));
      await shot('28-map-country-card');
      // one dot per country, however many configs there are
      checks.mapOneDotPerCountry = await js("(() => { const m = window.__ui.state.map; const codes = m.pins.map((p) => p.code); return new Set(codes).size === codes.length && codes.length <= 40; })()");
      // the button connects to the fastest config of that country (the demo servers do not exist, so it reports that none works)
      await js("document.querySelector('#mapCard [data-act=map-connect]').click()");
      let told = false; for (let i = 0; i < 40 && !told; i++) { await wait(500); told = await js("!!document.querySelector('.toast')"); }
      checks.mapConnect = told;
      for (let i = 0; i < 30 && await js("!!document.querySelector('.toast')"); i++) await wait(400);
      // an empty spot of the map: on the canvas itself, away from every dot and from the card
      const empty = await js("(() => { const m = window.__ui.state.map; const r = m.c.getBoundingClientRect(); for (let y = m.viewport.top + 20; y < m.viewport.bottom - 10; y += 12) for (let x = 20; x < r.width - 20; x += 12) { if (document.elementFromPoint(r.left + x, r.top + y) !== m.c) continue; if (m.hit.some((h) => Math.hypot(h.x - x, h.y - y) < h.r + 24)) continue; return { x: Math.round(r.left + x), y: Math.round(r.top + y) }; } return null; })()");
      await click(empty || { x: 60, y: 330 });
      checks.mapCardCloses = !(await js("document.querySelector('#mapCard').classList.contains('open')"));
      const th0 = await js('document.documentElement.dataset.theme'); const tb = await js("(()=>{const r=document.querySelector('#btnTheme').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
      for (let i = 0; i < 30 && await js("!!document.querySelector('.toast')"); i++) await wait(400);
      await click(tb); checks.mapTopButtons = (await js('document.documentElement.dataset.theme')) !== th0; await click(tb);
      // ---- sharing with other devices
      Object.assign(store.settings, { share: false, shareAuth: false, sharePass: '', sharePort: 10810 }); pushData(); await wait(300);
      await js("window.__ui.go('settings')"); await wait(400); await shot('29-settings-tools');
      await js("window.__ui.openSub('share')"); await wait(500);
      await js("document.querySelector('#subpage [data-k=share]').click()"); await wait(1200);
      await js("document.querySelector('#subpage [data-k=shareAuth]').click()");
      for (let i = 0; i < 25; i++) { await wait(400); if (store.settings.sharePass && await js(`(document.querySelector('#shareBox') || { innerText: '' }).innerText.includes(${JSON.stringify(store.settings.sharePass)})`)) break; }
      await wait(300);
      const sh = await js("(() => { const b = document.querySelector('#shareBox'); return { text: b.innerText, qr: !!b.querySelector('.qr-box img'), rows: b.querySelectorAll('.share-kv .kv').length }; })()");
      const info = await js("window.api.invoke('share:info')");
      checks.sharePage = store.settings.share === true && /^[a-z0-9]{8}$/.test(store.settings.sharePass) && info.on && info.auth && info.port === 10810 && (!info.addrs.length || (sh.qr && sh.rows === 4 && sh.text.includes(store.settings.sharePass) && sh.text.includes(info.addrs[0].address) && /^socks:\/\/.+@/.test(info.link)));
      if (!checks.sharePage) console.log('share', JSON.stringify({ sh, info: Object.assign({}, info, { qr: !!info.qr }) }));
      await shot('30-share');
      await js("document.querySelector('#subpage [data-k=share]').click()");
      for (let i = 0; i < 25; i++) { await wait(300); if (store.settings.share === false && (await js("(document.querySelector('#shareBox') || { innerText: 'x' }).innerText.trim()")) === '') break; }
      checks.shareOff = store.settings.share === false && (await js("document.querySelector('#shareBox').innerText.trim()")) === '';
      // ---- leak test page: needs a connection; results are drawn for every verdict
      await js("window.__ui.openSub('leak')"); await wait(500);
      checks.leakNeedsConnection = await js("document.querySelector('[data-act=leak-run]').disabled") && (await js("window.api.invoke('leak:run')")).code === 'NOT_CONNECTED';
      const demo = (state, o) => Object.assign({ ok: true, mode: 'tun', road: 'system', state, ip: { state: 'ok', seen: '185.199.110.153', real: '5.1.1.1', country: 'Germany' }, v6: { state: 'ok', seen: '', has: true }, dns: { state: 'ok', servers: [{ ip: '1.1.1.1', country: 'Germany', org: 'Cloudflare' }] } }, o);
      await js(`(() => { const u = window.__ui; u.state.status = Object.assign({}, u.state.status, { state: 'connected' }); u.state.leak = { running: false, result: ${JSON.stringify(demo('ok', {}))} }; u.renderLeak(); })()`); await wait(300);
      checks.leakOk = await js("!!document.querySelector('.leak-banner.ok') && document.querySelectorAll('#leakBox .tile.green').length === 3"); await shot('31-leak-ok');
      await js(`(() => { const u = window.__ui; u.state.leak = { running: false, result: ${JSON.stringify(demo('leak', { mode: 'proxy', dns: { state: 'leak', servers: [{ ip: '5.5.5.5', country: 'Iran', org: 'ISP' }] } }))} }; u.renderLeak(); })()`); await wait(300);
      checks.leakFound = await js("!!document.querySelector('.leak-banner.leak') && document.querySelectorAll('#leakBox .tile.red').length === 1"); await shot('32-leak-found');
      await js("(() => { const u = window.__ui; u.state.leak = null; u.state.status = Object.assign({}, u.state.status, { state: 'disconnected' }); u.go('home'); })()"); await wait(300);
    }
    const errs = await js('window.__errors || []');
    const failed = Object.keys(checks).filter((k) => !checks[k]);
    console.log('clipboard checks', JSON.stringify(checks));
    if (failed.length) { fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ok: false, error: 'clipboard checks failed: ' + failed.join(', '), checks, errors: errs })); await engine.disconnect().catch(() => {}); app.exit(0); return; }
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ok: true, errors: errs, checks }));
  } catch (e) {
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ok: false, error: String(e && e.stack || e) }));
  }
  await engine.disconnect().catch(() => {});
  app.exit(0);
}
module.exports = { run };
