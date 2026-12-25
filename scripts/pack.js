'use strict';
// Builds the portable Windows folder: dist/Paradis/{Paradis.exe, cores/, ...}
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));

(async () => {
  const { packager } = require('@electron/packager');
  const out = path.join(root, 'dist');
  fs.rmSync(out, { recursive: true, force: true });
  const [appDir] = await packager({
    dir: root, out, name: 'Paradis', platform: 'win32', arch: 'x64', overwrite: true, asar: false, prune: true,
    icon: path.join(root, 'src', 'renderer', 'img', 'icon.ico'), appVersion: pkg.version, appCopyright: 'MIT License',
    win32metadata: { CompanyName: 'Paradis', ProductName: 'Paradis', FileDescription: 'Paradis', OriginalFilename: 'Paradis.exe' },
    ignore: [/^\/(cores|dist|test|scripts|data|extras|\.github|\.git)($|\/)/, /^\/(README.*|\.gitignore|package-lock\.json)$/],
  });
  const final = path.join(out, 'Paradis');
  fs.rmSync(final, { recursive: true, force: true });
  fs.renameSync(appDir, final);
  const coresSrc = path.join(root, 'cores');
  if (fs.existsSync(coresSrc)) fs.cpSync(coresSrc, path.join(final, 'cores'), { recursive: true, filter: (src) => !/[\\/](xray|sing-box)$/.test(src) || process.platform !== 'win32' });
  for (const f of fs.readdirSync(path.join(root, 'extras')).filter((x) => x !== 'RELEASE-NOTES.md')) fs.copyFileSync(path.join(root, 'extras', f), path.join(final, f));
  fs.mkdirSync(path.join(final, 'data'), { recursive: true });
  fs.writeFileSync(path.join(final, 'data', 'README.txt'), 'Your configs, subscriptions and settings are stored in this folder.\r\nDelete it to reset the app.\r\n');
  // drop Chromium locales that are never shown (the UI is HTML): keeps the zip smaller
  const loc = path.join(final, 'locales');
  if (fs.existsSync(loc)) for (const f of fs.readdirSync(loc)) if (!/^(en-US|fa)\.pak$/.test(f)) fs.rmSync(path.join(loc, f));
  console.log('packed ->', final);
})().catch((e) => { console.error(e); process.exit(1); });
