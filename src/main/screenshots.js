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

async function run({ win, engine, store, dir, pushData, app }) {
  fs.mkdirSync(dir, { recursive: true });
  const geo = require('./geo');
  store.data.profiles = []; store.data.subs = [{ id: 'demo', name: 'Demo Plus', url: 'https://example.com/sub/demo', updatedAt: Date.now() - 7 * 60000, count: 6, info: { upload: 12 * 2 ** 30, download: 135 * 2 ** 30, total: 200 * 2 ** 30, expire: Math.floor(Date.now() / 1000) + 29 * 86400 } }];
  for (const [link, ping, sub] of DEMO) { const p = parser.parseLink(link); p.ping = ping; p.country = geo.fromName(p.name); if (sub) p.subId = 'demo'; store.data.profiles.push(p); }
  store.data.profiles[0].favorite = true; store.data.profiles[2].favorite = true;
  store.data.selectedId = store.data.profiles[0].id;
  Object.assign(store.settings, { language: 'fa', theme: 'dark', splitMode: 'exclude', splitApps: [{ name: 'chrome.exe' }, { name: 'Telegram.exe' }] });
  win.setSize(420, 880); win.showInactive();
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
    await js("window.__ui.go('settings')"); await shot('06-settings-dark');
    await js("document.querySelector('#setScroll').scrollTop=520"); await shot('07-settings2-dark');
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
    const errs = await js('window.__errors || []');
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ok: true, errors: errs }));
  } catch (e) {
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ok: false, error: String(e && e.stack || e) }));
  }
  await engine.disconnect().catch(() => {});
  app.exit(0);
}
module.exports = { run };
