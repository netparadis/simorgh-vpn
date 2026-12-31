'use strict';
// Builds the portable Windows folder: dist/Paradis/{Paradis.exe, cores/, ...}
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));

// macOS: an installable disk image - dist/Paradis-<version>-mac-<arch>.dmg holding Paradis.app and a
// shortcut to Applications. The app is signed ad hoc (no Apple developer account), which Apple Silicon
// needs to run it at all; the cores live inside the bundle and user data in Application Support.
async function packMac() {
  const cp = require('child_process');
  const { packager } = require('@electron/packager');
  const out = path.join(root, 'dist');
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  fs.rmSync(out, { recursive: true, force: true });
  const [appDir] = await packager({
    dir: root, out, name: 'Paradis', platform: 'darwin', arch, overwrite: true, asar: false, prune: true,
    icon: path.join(root, 'src', 'renderer', 'img', 'icon.icns'), appVersion: pkg.version, buildVersion: pkg.version, appCopyright: 'MIT License',
    appBundleId: 'com.paradis.client', appCategoryType: 'public.app-category.utilities',
    extendInfo: { LSMinimumSystemVersion: '11.0', NSHumanReadableCopyright: 'MIT License' },
    ignore: [/^\/(cores|dist|test|scripts|data|extras|android|screenshots|\.github|\.git)($|\/)/, /^\/(README.*|\.gitignore|package-lock\.json)$/],
  });
  const app = path.join(appDir, 'Paradis.app');
  const res = path.join(app, 'Contents', 'Resources');
  fs.cpSync(path.join(root, 'cores'), path.join(res, 'cores'), { recursive: true, filter: (src) => !/\.exe$/.test(src) });
  for (const n of ['xray', 'sing-box']) fs.chmodSync(path.join(res, 'cores', n), 0o755);
  const sh = (cmd, args) => cp.execFileSync(cmd, args, { stdio: 'inherit' });
  // sign from the inside out: the cores first, then the whole bundle
  for (const n of ['xray', 'sing-box']) sh('codesign', ['--force', '--sign', '-', path.join(res, 'cores', n)]);
  sh('codesign', ['--force', '--deep', '--sign', '-', app]);
  sh('codesign', ['--verify', '--deep', '--strict', app]);
  const stage = path.join(out, 'dmg');
  fs.mkdirSync(stage, { recursive: true });
  sh('ditto', [app, path.join(stage, 'Paradis.app')]);
  fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
  fs.copyFileSync(path.join(root, 'extras', 'mac', 'README-FA.txt'), path.join(stage, 'راهنمای نصب.txt'));
  const dmg = path.join(out, `Paradis-${pkg.version}-mac-${arch}.dmg`);
  // "Resource busy" happens now and then while the system indexes the new volume: try again
  for (let i = 0; ; i++) {
    try { sh('hdiutil', ['create', '-volname', 'Paradis', '-srcfolder', stage, '-ov', '-format', 'ULMO', dmg]); break; } catch (e) {
      if (i >= 5) throw e;
      console.log('hdiutil failed, retrying in a moment');
      cp.spawnSync('sleep', [String(4 * (i + 1))]);
    }
  }
  console.log('packed ->', dmg);
}

(async () => {
  if (process.platform === 'darwin') { await packMac(); return; }
  const { packager } = require('@electron/packager');
  const out = path.join(root, 'dist');
  fs.rmSync(out, { recursive: true, force: true });
  const [appDir] = await packager({
    dir: root, out, name: 'Paradis', platform: 'win32', arch: 'x64', overwrite: true, asar: false, prune: true,
    icon: path.join(root, 'src', 'renderer', 'img', 'icon.ico'), appVersion: pkg.version, appCopyright: 'MIT License',
    win32metadata: { CompanyName: 'Paradis', ProductName: 'Paradis', FileDescription: 'Paradis', OriginalFilename: 'Paradis.exe' },
    ignore: [/^\/(cores|dist|test|scripts|data|extras|android|screenshots|\.github|\.git)($|\/)/, /^\/(README.*|\.gitignore|package-lock\.json)$/],
  });
  const final = path.join(out, 'Paradis');
  fs.rmSync(final, { recursive: true, force: true });
  fs.renameSync(appDir, final);
  const coresSrc = path.join(root, 'cores');
  if (fs.existsSync(coresSrc)) fs.cpSync(coresSrc, path.join(final, 'cores'), { recursive: true, filter: (src) => !/[\\/](xray|sing-box)$/.test(src) || process.platform !== 'win32' });
  for (const f of fs.readdirSync(path.join(root, 'extras')).filter((x) => x !== 'RELEASE-NOTES.md' && fs.statSync(path.join(root, 'extras', x)).isFile())) fs.copyFileSync(path.join(root, 'extras', f), path.join(final, f));
  fs.mkdirSync(path.join(final, 'data'), { recursive: true });
  fs.writeFileSync(path.join(final, 'data', 'README.txt'), 'Your configs, subscriptions and settings are stored in this folder.\r\nDelete it to reset the app.\r\n');
  // drop Chromium locales that are never shown (the UI is HTML): keeps the zip smaller
  const loc = path.join(final, 'locales');
  if (fs.existsSync(loc)) for (const f of fs.readdirSync(loc)) if (!/^(en-US|fa)\.pak$/.test(f)) fs.rmSync(path.join(loc, f));
  console.log('packed ->', final);
})().catch((e) => { console.error(e); process.exit(1); });
