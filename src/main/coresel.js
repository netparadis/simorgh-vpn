'use strict';
// Chooses which core (Xray or sing-box) runs a profile. Pure logic, shared with the Android build.
const genX = require('./gen-xray');
const genS = require('./gen-singbox');

function resolveCore(p, s) {
  const x = genX.supports(p); const sb = genS.supports(p);
  if (!x && !sb) {
    const e = new Error('unsupported'); e.code = 'UNSUPPORTED'; throw e;
  }
  const pref = s.core || 'auto';
  if (pref === 'xray' && x) return { core: 'xray', fallback: false };
  if (pref === 'singbox' && sb) return { core: 'singbox', fallback: false };
  let core;
  if (p.protocol === 'custom') core = p.customCore;
  else if (p.protocol === 'wireguard' && sb) core = 'singbox';
  else if (x && !genX.needsRelay(p)) core = 'xray';
  else if (sb) core = 'singbox';
  else core = 'xray';
  return { core, fallback: pref !== 'auto' };
}

module.exports = { resolveCore };
