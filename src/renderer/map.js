'use strict';
// Dotted world map drawn on a canvas with a light perspective tilt, flag pins,
// a pulsing "you" marker and an animated arc to the selected server.
(function () {
  const CITIES = [[40.7, -74], [34, -118], [41.9, -87.6], [29.8, -95.4], [43.7, -79.4], [19.4, -99.1], [-23.5, -46.6], [-34.6, -58.4], [51.5, -0.1], [48.9, 2.3], [52.5, 13.4], [50.1, 8.7], [52.4, 4.9], [40.4, -3.7], [41.9, 12.5], [45.5, 9.2], [59.3, 18.1], [60.2, 24.9], [55.8, 37.6], [59.9, 30.3], [50.4, 30.5], [52.2, 21], [48.2, 16.4], [47.5, 19], [44.4, 26.1], [41, 29], [39.9, 32.9], [35.7, 51.4], [32.7, 51.7], [38.1, 46.3], [29.6, 52.5], [36.3, 59.6], [33.3, 44.4], [24.7, 46.7], [25.2, 55.3], [30, 31.2], [6.5, 3.4], [-1.3, 36.8], [-26.2, 28], [28.6, 77.2], [19.1, 72.9], [12.9, 77.6], [24.9, 67], [23.8, 90.4], [13.8, 100.5], [1.35, 103.8], [-6.2, 106.8], [14.6, 121], [22.3, 114.2], [31.2, 121.5], [39.9, 116.4], [37.6, 127], [35.7, 139.7], [34.7, 135.5], [-33.9, 151.2], [-37.8, 145], [40.2, 44.5], [41.7, 44.8], [40.4, 49.9], [43.2, 76.9]];
  const hash = (a, b) => { let h = (a * 374761393 + b * 668265263) ^ 0x5bd1e995; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };

  class WorldMap {
    constructor(canvas, labelEl) {
      this.c = canvas; this.ctx = canvas.getContext('2d'); this.label = labelEl;
      this.dark = true; this.pins = []; this.you = { lat: 35.7, lon: 51.4 }; this.sel = null; this.state = 'disconnected';
      this.view = { lon: 30, lat: 42, k: 5 }; this.target = { lon: 30, lat: 42, k: 5 };
      this.viewport = { top: 120, bottom: 420 };
      this.base = document.createElement('canvas'); this.baseKey = '';
      this.imgs = {}; this.hit = []; this.running = false; this.reduce = false; this.dirty = true; this.last = 0; this.t0 = performance.now();
      this.onPick = null; this.youLabel = 'You'; this.dots = null;
      this.stars = Array.from({ length: 36 }, (_, i) => ({ x: hash(i, 1), y: hash(i, 2) * 0.55, r: 0.4 + hash(i, 3) * 1.1, p: hash(i, 4) * 6.28 }));
      // the map can be moved by hand: drag to turn it, wheel to zoom, click a dot to open that country
      this.manual = false; this.manualAt = 0; this.follow = null; this.onFollow = null; this.drag = null;
      canvas.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        this.drag = { x: e.clientX, y: e.clientY, lon: this.view.lon, lat: this.view.lat, moved: false };
        try { canvas.setPointerCapture(e.pointerId); } catch { /* not needed */ }
      });
      canvas.addEventListener('pointermove', (e) => {
        const d = this.drag;
        if (!d) { canvas.style.cursor = this.pick(e) ? 'pointer' : 'grab'; return; }
        const dx = e.clientX - d.x; const dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < 5) return;
        d.moved = true; canvas.style.cursor = 'grabbing';
        let lon = d.lon - dx / this.view.k; while (lon > 180) lon -= 360; while (lon < -180) lon += 360;
        const lat = Math.max(-50, Math.min(72, d.lat + dy / (this.view.k * 0.9)));
        this.view.lon = lon; this.view.lat = lat; this.target.lon = lon; this.target.lat = lat;
        this.touch();
      });
      const end = (e) => {
        const d = this.drag; this.drag = null;
        try { canvas.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
        canvas.style.cursor = 'grab';
        if (!d || d.moved || e.type !== 'pointerup') return;
        const h = this.pick(e);
        if (this.onPick) this.onPick(h ? h.code : null);
      };
      canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.target.k = Math.max(2.2, Math.min(12, this.target.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
        this.touch();
      }, { passive: false });
      this.buildDots();
    }

    buildDots() {
      const L = window.LAND; if (!L) { this.dots = []; return; }
      const dots = [];
      L.rows.forEach((runs, r) => {
        const lat = L.top - r * L.step;
        for (let i = 0; i < runs.length; i += 2) {
          for (let j = 0; j < runs[i + 1]; j++) {
            const ix = runs[i] + j; const lon = -180 + ix * L.step;
            let lit = 0;
            for (const c of CITIES) { const d = Math.abs(c[0] - lat) + Math.abs(c[1] - lon) * 0.8; if (d < 3.2) { lit = Math.max(lit, 1 - d / 3.2); } }
            const h = hash(ix, r);
            dots.push({ lat, lon, a: 0.5 + h * 0.5, lit: lit > 0 && h < 0.35 + lit * 0.6 ? lit : 0 });
          }
        }
      });
      this.dots = dots;
    }

    pick(e) {
      const r = this.c.getBoundingClientRect(); const x = e.clientX - r.left; const y = e.clientY - r.top;
      let best = null; let bd = 1e9;
      for (const h of this.hit) { const d = Math.hypot(h.x - x, h.y - y); if (d < h.r + 8 && d < bd) { best = h; bd = d; } }
      return best;
    }

    /** The user moved the map: leave it where they put it for a while. */
    touch() { this.manual = true; this.manualAt = performance.now(); this.dirty = true; }
    /** Keeps a country in view and reports where its dot is (for the card that belongs to it); null lets go. */
    setFollow(code) {
      this.follow = code || null;
      const p = code && this.pins.find((x) => x.code === code);
      if (p) { this.target.lon = p.lon; this.target.lat = p.lat + 6; this.touch(); } else if (!code) { this.manualAt = performance.now() - 9000; }
    }
    setTheme(dark) { if (this.dark !== dark) { this.dark = dark; this.baseKey = ''; this.dirty = true; } }
    setViewport(top, bottom) { if (Math.abs(this.viewport.top - top) > 1 || Math.abs(this.viewport.bottom - bottom) > 1) { this.viewport = { top, bottom }; this.retarget(); this.baseKey = ''; this.dirty = true; } }
    setData({ pins, you, selected, state, youLabel, labelHtml }) {
      // a new choice or a new state brings the map back to it; anything else leaves the user's view alone
      if ((selected || null) !== this.sel || (state || 'disconnected') !== this.state) { if (!this.follow) this.manual = false; }
      this.pins = pins || []; if (you) this.you = you; this.sel = selected || null; this.state = state || 'disconnected';
      if (youLabel) this.youLabel = youLabel; this.labelHtml = labelHtml || '';
      for (const p of this.pins) this.flag(p.code);
      this.retarget(); this.dirty = true;
    }
    flag(code) {
      const k = String(code).toLowerCase();
      if (this.imgs[k]) return this.imgs[k];
      const img = new Image(); img.onload = () => { img.ok = true; this.dirty = true; }; img.src = `assets/flags/${k}.svg`;
      this.imgs[k] = img; return img;
    }
    retarget() {
      if (this.manual) return;
      const W = this.c.clientWidth || 400;
      const sp = this.pins.find((p) => p.code === this.sel);
      const a = this.you; const b = sp || a;
      let dLon = b.lon - a.lon; if (dLon > 180) dLon -= 360; if (dLon < -180) dLon += 360;
      const span = Math.max(Math.abs(dLon), Math.abs(b.lat - a.lat) * 1.9, 26);
      this.target = { lon: a.lon + dLon / 2, lat: (a.lat + b.lat) / 2 + 3, k: Math.max(2.6, Math.min(9.5, (W * 0.56) / span)) };
    }
    resize() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = this.c.clientWidth; const h = this.c.clientHeight;
      if (!w || !h) return;
      if (this.c.width !== Math.round(w * dpr) || this.c.height !== Math.round(h * dpr)) {
        this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr); this.base.width = this.c.width; this.base.height = this.c.height;
        this.dpr = dpr; this.baseKey = ''; this.retarget(); this.dirty = true;
      }
    }

    // plane -> screen with perspective
    project(lat, lon) {
      const v = this.view; const W = this.c.clientWidth;
      let dl = lon - v.lon; if (dl > 180) dl -= 360; if (dl < -180) dl += 360;
      const x = dl * v.k; const y = (v.lat - lat) * v.k * 1.28;
      const s = 1 / Math.max(0.35, 1 - y * 0.0011);
      const cy = (this.viewport.top + this.viewport.bottom) / 2;
      return { x: W / 2 + x * s, y: cy + y * s * 0.7, s };
    }

    renderBase() {
      const key = [this.view.lon.toFixed(2), this.view.lat.toFixed(2), this.view.k.toFixed(3), this.dark].join('|');
      if (key === this.baseKey) return;
      this.baseKey = key;
      const g = this.base.getContext('2d'); const dpr = this.dpr || 1;
      const W = this.c.clientWidth; const H = this.c.clientHeight;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const v = this.view;
      const base = this.dark ? [124, 139, 255] : [79, 94, 232];
      const lit = this.dark ? [255, 190, 90] : [245, 138, 31];
      const lonSpan = (W / v.k) * 0.9 + 12;
      for (const d of this.dots) {
        let dl = d.lon - v.lon; if (dl > 180) dl -= 360; if (dl < -180) dl += 360;
        if (Math.abs(dl) > lonSpan) continue;
        const p = this.project(d.lat, d.lon);
        if (p.x < -6 || p.x > W + 6 || p.y < -6 || p.y > H + 6) continue;
        const r = Math.max(0.8, Math.min(3.4, v.k * 0.27 * p.s));
        if (d.lit) { g.fillStyle = `rgba(${lit[0]},${lit[1]},${lit[2]},${0.45 + d.lit * 0.5})`; } else g.fillStyle = `rgba(${base[0]},${base[1]},${base[2]},${(this.dark ? 0.9 : 0.7) * d.a})`;
        g.beginPath(); g.arc(p.x, p.y, r, 0, 6.2832); g.fill();
      }
    }

    frame(now) {
      const ctx = this.ctx; const dpr = this.dpr || 1; const W = this.c.clientWidth; const H = this.c.clientHeight;
      if (!W || !H) return;
      // left alone for a while (and no card open): drift back to the chosen route
      if (this.manual && !this.follow && !this.drag && now - this.manualAt > 12000) { this.manual = false; this.retarget(); }
      const v = this.view; const tg = this.target;
      let dx = tg.lon - v.lon; if (dx > 180) dx -= 360; if (dx < -180) dx += 360;
      const dy = tg.lat - v.lat; const dk = tg.k - v.k;
      if (Math.abs(dx) > 0.02 || Math.abs(dy) > 0.02 || Math.abs(dk) > 0.004) {
        const f = this.reduce ? 1 : 0.14; v.lon += dx * f; v.lat += dy * f; v.k += dk * f;
        if (v.lon > 180) v.lon -= 360; if (v.lon < -180) v.lon += 360;
      } else { v.lon = tg.lon; v.lat = tg.lat; v.k = tg.k; }
      this.renderBase();
      const t = (now - this.t0) / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      if (this.dark) {
        for (const s of this.stars) { ctx.fillStyle = `rgba(210,220,255,${0.25 + 0.3 * Math.sin(t * 0.8 + s.p)})`; ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, 6.2832); ctx.fill(); }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(this.base, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const you = this.project(this.you.lat, this.you.lon);
      const sp = this.pins.find((p) => p.code === this.sel);
      const on = this.state === 'connected'; const busy = this.state === 'connecting';
      const green = this.dark ? '#2ee6a6' : '#14b886'; const blue = this.dark ? '#8fa0ff' : '#4f5ee8';

      // arc you -> selected
      let selPt = null;
      if (sp) {
        selPt = this.project(sp.lat, sp.lon);
        const stem = 58 * Math.min(1.25, selPt.s);
        const ax = you.x; const ay = you.y; const bx = selPt.x; const by = selPt.y;
        const dist = Math.hypot(bx - ax, by - ay);
        const mx = (ax + bx) / 2; const my = (ay + by) / 2 - Math.min(90, dist * 0.42);
        ctx.lineCap = 'round';
        const path = () => { ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by); };
        if (on) {
          const gr = ctx.createLinearGradient(ax, ay, bx, by); gr.addColorStop(0, blue); gr.addColorStop(1, green);
          ctx.shadowColor = green; ctx.shadowBlur = 12; ctx.strokeStyle = gr; ctx.lineWidth = 2.4; path(); ctx.stroke(); ctx.shadowBlur = 0;
          for (let i = 0; i < 2; i++) {
            const u = ((t * 0.45 + i * 0.5) % 1); const q = 1 - u;
            const px = q * q * ax + 2 * q * u * mx + u * u * bx; const py = q * q * ay + 2 * q * u * my + u * u * by;
            ctx.fillStyle = '#fff'; ctx.shadowColor = green; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(px, py, 2.6, 0, 6.2832); ctx.fill(); ctx.shadowBlur = 0;
          }
        } else {
          ctx.setLineDash([5, 7]); ctx.lineDashOffset = busy ? -t * 40 : 0;
          ctx.strokeStyle = busy ? '#f5a524' : (this.dark ? 'rgba(143,160,255,.5)' : 'rgba(79,94,232,.45)'); ctx.lineWidth = busy ? 2.2 : 1.6; path(); ctx.stroke(); ctx.setLineDash([]);
        }
        selPt.stem = stem;
      }

      // you marker
      const pulse = (t * 0.7) % 1;
      ctx.strokeStyle = blue; ctx.globalAlpha = (1 - pulse) * 0.7; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(you.x, you.y, 6 + pulse * 18, (6 + pulse * 18) * 0.6, 0, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(you.x, you.y, 6.5, 0, 6.2832); ctx.fill();
      ctx.fillStyle = blue; ctx.beginPath(); ctx.arc(you.x, you.y, 4.2, 0, 6.2832); ctx.fill();
      ctx.font = "600 11px Vazirmatn, 'Segoe UI', sans-serif"; ctx.textAlign = 'center'; ctx.fillStyle = this.dark ? 'rgba(220,226,255,.75)' : 'rgba(40,48,90,.7)';
      ctx.fillText(this.youLabel, you.x, you.y + 22);

      // pins (far ones first)
      this.hit = [];
      const list = this.pins.map((p) => ({ p, pt: this.project(p.lat, p.lon) })).filter((o) => o.pt.x > -30 && o.pt.x < W + 30 && o.pt.y > this.viewport.top - 60 && o.pt.y < H).sort((a, b) => (a.p.code === this.sel ? 1 : b.p.code === this.sel ? -1 : a.pt.y - b.pt.y));
      for (const { p, pt } of list) {
        const isSel = p.code === this.sel;
        if (!isSel) {
          // other locations: a quiet dot only
          const c2 = this.dark ? 'rgba(46,230,166,.9)' : 'rgba(20,184,134,.95)';
          ctx.fillStyle = this.dark ? 'rgba(46,230,166,.18)' : 'rgba(20,184,134,.18)'; ctx.beginPath(); ctx.arc(pt.x, pt.y, 7, 0, 6.2832); ctx.fill();
          ctx.fillStyle = c2; ctx.beginPath(); ctx.arc(pt.x, pt.y, 3, 0, 6.2832); ctx.fill();
          this.hit.push({ x: pt.x, y: pt.y, r: 9, code: p.code });
          continue;
        }
        const sc = Math.min(1.25, Math.max(0.7, pt.s));
        const r = (isSel ? 19 : 12.5) * sc; const stem = (isSel ? 58 : 30) * sc;
        const col = isSel ? (on ? green : busy ? '#f5a524' : blue) : (this.dark ? 'rgba(46,230,166,.85)' : 'rgba(20,184,134,.9)');
        // ground rings
        const rp = isSel ? (t * 0.6) % 1 : 0;
        ctx.strokeStyle = col; ctx.lineWidth = 1.2;
        ctx.globalAlpha = 0.55; ctx.beginPath(); ctx.ellipse(pt.x, pt.y, 7 * sc, 4 * sc, 0, 0, 6.2832); ctx.stroke();
        if (isSel) { ctx.globalAlpha = (1 - rp) * 0.6; ctx.beginPath(); ctx.ellipse(pt.x, pt.y, (8 + rp * 22) * sc, (5 + rp * 13) * sc, 0, 0, 6.2832); ctx.stroke(); }
        ctx.globalAlpha = 1;
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.4 * sc, 0, 6.2832); ctx.fill();
        // stem
        const gr = ctx.createLinearGradient(pt.x, pt.y, pt.x, pt.y - stem); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(255,255,255,.9)');
        ctx.strokeStyle = gr; ctx.lineWidth = isSel ? 2 : 1.4; ctx.beginPath(); ctx.moveTo(pt.x, pt.y); ctx.lineTo(pt.x, pt.y - stem); ctx.stroke();
        // flag disc
        const cx = pt.x; const cy = pt.y - stem - r + 2;
        if (isSel) { ctx.shadowColor = col; ctx.shadowBlur = 16; }
        ctx.fillStyle = isSel ? col : '#fff'; ctx.beginPath(); ctx.arc(cx, cy, r + (isSel ? 3.5 : 2), 0, 6.2832); ctx.fill(); ctx.shadowBlur = 0;
        if (isSel) { ctx.fillStyle = this.dark ? '#0f1426' : '#fff'; ctx.beginPath(); ctx.arc(cx, cy, r + 1.5, 0, 6.2832); ctx.fill(); }
        const img = this.flag(p.code);
        ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.2832); ctx.clip();
        if (img.ok) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2); else { ctx.fillStyle = '#5b6bd6'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2); }
        ctx.restore();
        this.hit.push({ x: cx, y: cy, r: r + 3, code: p.code });
        if (isSel && this.label) {
          this.label.style.display = this.labelHtml ? 'flex' : 'none';
          if (this.labelHtml !== this._lh) { this.label.innerHTML = this.labelHtml; this._lh = this.labelHtml; }
          const lw = this.label.offsetWidth || 90;
          let lx = cx + r + 8; if (lx + lw > W - 8) lx = cx - r - 8 - lw;
          this.label.style.transform = `translate(${Math.round(Math.max(8, lx))}px, ${Math.round(cy - 15)}px)`;
        }
      }
      if (!sp && this.label) this.label.style.display = 'none';
      if (this.follow && this.onFollow) {
        const fp = this.pins.find((x) => x.code === this.follow);
        if (fp) { const pt = this.project(fp.lat, fp.lon); this.onFollow({ x: pt.x, y: pt.y, w: W, top: this.viewport.top, bottom: this.viewport.bottom, sel: fp.code === this.sel }); }
      }
    }

    start() {
      if (this.running) return; this.running = true;
      const loop = (now) => {
        if (!this.running) return;
        requestAnimationFrame(loop);
        if (this.manual && !this.follow && !this.drag && now - this.manualAt > 12000) this.dirty = true;
        const moving = Math.abs(this.target.lon - this.view.lon) > 0.02 || Math.abs(this.target.k - this.view.k) > 0.004 || Math.abs(this.target.lat - this.view.lat) > 0.02;
        if (this.reduce) { if (!this.dirty && !moving) return; } else if (now - this.last < 32) return;
        this.last = now; this.dirty = false;
        this.frame(now);
      };
      requestAnimationFrame(loop);
    }
    stop() { this.running = false; }
  }
  window.WorldMap = WorldMap;
})();
