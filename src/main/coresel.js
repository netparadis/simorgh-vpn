'use strict';
// Chooses which core (Xray or sing-box) runs a profile. Pure logic, shared with the Android build.
const genX = require('./gen-xray');
const genS = require('./gen-singbox');

/** Two chained servers run inside one core process, so both have to be supported by it. */
function resolveCore(p, s, front) {
  if (front) p = innerOf(p);
  const chainable = !front || (p.protocol !== 'custom' && front.protocol !== 'custom');
  const x = chainable && genX.supports(p) && (!front || genX.supports(front)); const sb = chainable && genS.supports(p) && (!front || genS.supports(front));
  if (!x && !sb) {
    const e = new Error('unsupported'); e.code = front ? 'CHAIN_UNSUPPORTED' : 'UNSUPPORTED'; throw e;
  }
  const pref = s.core || 'auto';
  if (pref === 'xray' && x) return { core: 'xray', fallback: false };
  if (pref === 'singbox' && sb) return { core: 'singbox', fallback: false };
  let core;
  if (p.protocol === 'custom') core = p.customCore;
  else if (p.protocol === 'wireguard' && sb) core = 'singbox';
  else if (x && !genX.needsRelay(p) && !(front && genX.needsRelay(front))) core = 'xray';
  else if (sb) core = 'singbox';
  else core = 'xray';
  return { core, fallback: pref !== 'auto' };
}

/** The second server of a chain is reached through a tunnel already: WireGuard noise would only be in the way. */
function innerOf(p) { return p.wg && p.wg.noise ? Object.assign({}, p, { wg: Object.assign({}, p.wg, { noise: false }) }) : p; }

module.exports = { resolveCore, innerOf };
