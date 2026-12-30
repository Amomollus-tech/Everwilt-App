/* nectar.js — organic nectar flow for Everwilt wheel drawings.
   window.EverwiltNectar = { start(k, element, spec), stop(k), destroy() }
   Canvas 2D, real elapsed time, settles, follows drawing scale. */

(function () {
  const MAX_DPR = 2;
  const MAIN = 300, SEC = 150;
  const SETTLE = 40;
  const FADE = 600;
  const TRAIL_MAX_AGE = 1500; // ms (loop time is in ms); trail length in time, the same at any frame rate
  const TRAIL_STEP = 15; // ms, at least, between trail points of one drop: about one a frame at 60 fps, and no more at 90 or 120 fps
  const PAD = 20;

  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const flows = new Map();
  let raf = 0, last = 0;

  function canvasFor(el, left, top, w, h) {
    const c = document.createElement('canvas');
    c.style.cssText = 'position:absolute;pointer-events:none;z-index:2;';
    c.style.left = left + 'px';
    c.style.top = top + 'px';
    const dpr = Math.min(devicePixelRatio || 1, MAX_DPR);
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    c.style.width = w + 'px';
    c.style.height = h + 'px';
    el.appendChild(c);
    return { c, dpr };
  }

  function Thread(seed, reach, thick, ox, oy) {
    this.seed = seed;
    this.reach = reach;
    this.thick = thick;
    this.ox = ox;
    this.oy = oy;
    this.drops = [];
    this.trail = []; // {x,y,r,a,t}
    this.next = 1.5 + Math.random();
    this.age = 0;
    this.settled = false;
  }
  Thread.prototype.step = function (dt, scale, now) {
    this.age += dt;
    if (this.age > SETTLE) this.settled = true;
    // N1: no new drops once settled
    if (!this.settled) {
      this.next -= dt;
      if (this.next <= 0) {
        this.drops.push({ x: this.ox * scale, y: this.oy * scale, r: this.thick * 0.4, v: 0.8, wet: 0, tt: -Infinity });
        this.next = 2.2 + Math.random() * 2 + this.drops.length * 0.3;
      }
    }
    let i = 0;
    while (i < this.drops.length) {
      const d = this.drops[i];
      const wet = i ? this.drops[i - 1].wet : 0;
      const pull = Math.max(0, d.r - 1.8);
      let a = 12 * pull * pull * (1 + 1.8 * wet);
      if (d.v < 1.2) a *= 0.25;
      d.v = Math.min(28, d.v + a * dt);
      d.y += d.v * dt;
      d.x += (Math.sin(d.y * 0.07 + this.seed) * 0.9 + Math.sin(d.y * 0.17 + this.seed * 2) * 0.4) * dt;
      d.r = Math.max(1.1, d.r - dt * 0.07 * (1 - wet * 0.55));
      d.wet = Math.min(1, d.wet + dt * 0.35);
      if (now - d.tt >= TRAIL_STEP) {
        this.trail.push({ x: d.x, y: d.y, r: d.r * 0.6, a: 0.6, t: now });
        d.tt = now;
      }
      // reach measured from the drip
      if (d.y > this.oy + this.reach) {
        this.drops.splice(i, 1);
        continue;
      }
      if (i > 0 && this.drops[i - 1].y - d.y < (this.drops[i - 1].r + d.r) * 0.65) {
        const a = this.drops[i - 1];
        a.r = Math.cbrt(a.r * a.r * a.r + d.r * d.r * d.r);
        a.v = Math.max(a.v, d.v * 0.45);
        this.drops.splice(i, 1);
        continue;
      }
      i++;
    }
    // N3: prune trail by age (ms)
    const cutoff = now - TRAIL_MAX_AGE;
    while (this.trail.length && this.trail[0].t < cutoff) this.trail.shift();
  };
  Thread.prototype.paint = function (ctx, alpha, dt) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.9;
    for (const t of this.trail) {
      if (t.a < 0.05) continue;
      const g = ctx.createRadialGradient(t.x, t.y, 0, t.x, t.y, t.r);
      g.addColorStop(0, 'rgba(255,248,220,' + (t.a * 0.8) + ')');
      g.addColorStop(0.6, 'rgba(240,210,150,' + (t.a * 0.5) + ')');
      g.addColorStop(1, 'rgba(180,120,60,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, 0, 6.28);
      ctx.fill();
      t.a *= Math.pow(0.8, dt); // still fade alpha
    }
    for (const d of this.drops) {
      const g = ctx.createRadialGradient(d.x - d.r * 0.35, d.y - d.r * 0.35, d.r * 0.15, d.x, d.y, d.r);
      g.addColorStop(0, 'rgba(255,250,230,0.98)');
      g.addColorStop(0.35, 'rgba(252,230,190,0.9)');
      g.addColorStop(0.7, 'rgba(210,160,90,0.75)');
      g.addColorStop(1, 'rgba(120,70,30,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, 6.28);
      ctx.fill();
      ctx.fillStyle = 'rgba(50,25,10,0.15)';
      ctx.beginPath();
      ctx.ellipse(d.x + 0.8, d.y + d.r * 0.55, d.r * 0.65, d.r * 0.3, 0, 0, 6.28);
      ctx.fill();
    }
    ctx.restore();
  };

  function start(k, el, spec) {
    const old = flows.get(k);
    if (old) {
      old.c.remove();
      flows.delete(k);
    }
    const pic = el.querySelector('.pic');
    if (!pic) return;
    const w = pic.offsetWidth || 0;
    const h = pic.offsetHeight || 0;
    if (w <= 0 || h <= 0) return;
    const a = ((spec.t || 0) * Math.PI) / 180;
    const room = spec.room;
    const positions = spec.drip.map(([u, v], n) => {
      const X = (u - 0.5) * w;
      const Y = (v - 0.5) * h;
      const x = w / 2 + X * Math.cos(a) - Y * Math.sin(a);
      const y = h / 2 + X * Math.sin(a) + Y * Math.cos(a);
      let reach = n ? SEC : MAIN;
      if (room != null && Number.isFinite(room)) reach = Math.max(60, Math.min(reach, room - y - 40));
      return { x, y, reach };
    });
    if (positions.length === 0) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of positions) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y + p.reach);
    }
    minX -= PAD;
    minY -= PAD;
    maxX += PAD;
    maxY += PAD;
    const cw = Math.max(1, maxX - minX);
    const ch = Math.max(1, maxY - minY);
    const { c, dpr } = canvasFor(el, minX, minY, cw, ch);
    const ctx = c.getContext('2d');
    const threads = positions.map((p, n) => new Thread(k * 2.7 + n * 1.4, p.reach, n ? 5.5 : 7.8, p.x - minX, p.y - minY));
    const f = { el, c, ctx, dpr, threads, run: true };
    flows.set(k, f);
    if (reduced) {
      // N6: draw settled once, no animation
      threads.forEach(t => { t.settled = true; t.age = SETTLE + 1; });
      f.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      f.ctx.clearRect(0, 0, c.width, c.height);
      threads.forEach(t => t.paint(f.ctx, 1, 0));
      return;
    }
    if (!raf) loop();
  }

  function stop(k) {
    const f = flows.get(k);
    if (f) {
      f.run = false;
      if (!raf) loop(); // N7: restart loop so fade/remove can happen
    }
  }

  function destroy() {
    flows.forEach(f => { if (f.c && f.c.parentNode) f.c.remove(); });
    flows.clear();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function loop(now) {
    now = now || performance.now();
    // A frame's timestamp can be earlier than a performance.now() read just before it
    // (start or stop from an event in the same frame): never step backwards.
    const dt = Math.max(0, Math.min(0.04, (now - last) / 1000 || 0.016));
    last = now;
    let live = false;
    flows.forEach((f, k) => {
      const alpha = f.run ? 1 : Math.max(0, 1 - (now - (f.stopT || (f.stopT = now))) / FADE);
      if (alpha <= 0) {
        f.c.remove();
        flows.delete(k);
        return;
      }
      // keep drawing until the trail has faded too, so the last frame on the canvas is empty
      const moving = f.threads.some(t => !t.settled || t.drops.length > 0 || t.trail.length > 0);
      if (moving || !f.run) live = true;
      f.threads.forEach(t => t.step(dt, 1, now));
      f.ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
      f.ctx.clearRect(0, 0, f.c.width, f.c.height);
      f.threads.forEach(t => t.paint(f.ctx, alpha, dt));
    });
    // N1: stop when nothing live (no flows.size)
    if (live) raf = requestAnimationFrame(loop);
    else raf = 0;
  }

  window.EverwiltNectar = { start, stop, destroy };
})();
