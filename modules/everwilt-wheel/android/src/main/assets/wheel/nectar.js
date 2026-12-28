/* nectar.js — organic nectar flow for Everwilt wheel drawings.
   window.EverwiltNectar = { start(k, element, spec), stop(k), destroy() }
   Canvas 2D, real elapsed time, settles, follows drawing scale. */

(function () {
  const MAX_DPR = 2;
  const MAIN = 300, SEC = 130;
  const SETTLE = 40;
  const FADE = 600;
  const TRAIL_FADE_PER_S = 0.8; // time-based fade

  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const flows = new Map();
  let raf = 0, last = 0;

  function canvasFor(el, w, h) {
    const c = document.createElement('canvas');
    c.style.cssText = 'position:absolute;pointer-events:none;z-index:2;left:0;top:0;';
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
    this.trail = [];
    this.next = 1.5 + Math.random();
    this.age = 0;
    this.settled = false;
  }
  Thread.prototype.step = function (dt, scale) {
    this.age += dt;
    if (this.age > SETTLE) this.settled = true;
    // Always step existing drops; only throttle new generation when settled
    if (!this.settled || Math.random() < 0.05) {
      this.next -= dt;
      if (this.next <= 0) {
        this.drops.push({ x: this.ox * scale, y: this.oy * scale, r: this.thick * 0.25, v: 0.4, wet: 0 });
        this.next = 2.2 + Math.random() * 2 + this.drops.length * 0.3;
      }
    }
    for (let i = 0; i < this.drops.length; ) {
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
      this.trail.push({ x: d.x, y: d.y, r: d.r * 0.6, a: 0.6, born: performance.now() });
      if (this.trail.length > 80) this.trail.shift();
      let removed = false;
      if (d.y > this.reach) {
        this.drops.splice(i, 1);
        removed = true;
      }
      // Merge only with remaining previous drop
      if (!removed && i > 0 && this.drops[i - 1].y - d.y < (this.drops[i - 1].r + d.r) * 0.65) {
        const a = this.drops[i - 1];
        a.r = Math.cbrt(a.r * a.r * a.r + d.r * d.r * d.r);
        a.v = Math.max(a.v, d.v * 0.45);
        this.drops.splice(i, 1);
        removed = true;
      }
      if (!removed) i++;
    }
  };
  Thread.prototype.paint = function (ctx, alpha, now) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.9;
    for (const t of this.trail) {
      const age = (now - t.born) / 1000;
      t.a = 0.6 * Math.exp(-TRAIL_FADE_PER_S * age);
      if (t.a < 0.05) continue;
      const g = ctx.createRadialGradient(t.x, t.y, 0, t.x, t.y, t.r);
      g.addColorStop(0, 'rgba(255,248,220,' + (t.a * 0.8) + ')');
      g.addColorStop(0.6, 'rgba(240,210,150,' + (t.a * 0.5) + ')');
      g.addColorStop(1, 'rgba(180,120,60,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, 0, 6.28);
      ctx.fill();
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
    stop(k); // always stop previous on same key (N5)
    const pic = el.querySelector('.pic');
    if (!pic) return;
    const r = pic.getBoundingClientRect();
    const w = r.width + 30;
    const h = MAIN + 50;
    const { c, dpr } = canvasFor(el, w, h);
    const ctx = c.getContext('2d');
    const threads = spec.drip.map(([u, v], n) => new Thread(k * 2.7 + n * 1.4, n ? SEC : MAIN, n ? 5.5 : 7.8, u * r.width, v * r.height * 0.25));
    flows.set(k, { el, c, ctx, dpr, threads, run: true });
    if (!raf) loop();
  }

  function stop(k) {
    const f = flows.get(k);
    if (f) {
      f.run = false;
      f.stopT = performance.now();
    }
  }

  function destroy() {
    flows.forEach((_, k) => stop(k));
    cancelAnimationFrame(raf);
    raf = 0;
    flows.clear();
  }

  function loop(now) {
    now = now || performance.now();
    const dt = Math.min(0.04, (now - last) / 1000 || 0.016);
    last = now;
    let live = false;
    flows.forEach((f, k) => {
      const stopAge = f.run ? 0 : (now - (f.stopT || now)) / 1000;
      const alpha = f.run ? 1 : Math.max(0, 1 - stopAge / (FADE / 1000));
      if (alpha <= 0) {
        f.c.remove();
        flows.delete(k);
        return;
      }
      // Only mark live if running or fading with motion
      const hasMotion = f.threads.some(t => t.drops.length > 0 || !t.settled);
      if (f.run || hasMotion || alpha < 1) live = true;
      f.threads.forEach(t => t.step(dt, 1));
      f.ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
      f.ctx.clearRect(0, 0, f.c.width / f.dpr, f.c.height / f.dpr);
      f.threads.forEach(t => t.paint(f.ctx, alpha, now));
    });
    if (live) raf = requestAnimationFrame(loop);
    else raf = 0;
  }

  window.EverwiltNectar = { start, stop, destroy };
})();
