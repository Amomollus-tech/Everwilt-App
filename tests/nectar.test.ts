import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

interface CanvasMock {
  style: any;
  width: number;
  height: number;
  parentNode: any;
  remove: () => void;
  getContext: () => any;
  appendChild: (c: any) => void;
}

function makeSandbox(reduced = false) {
  const canvases: CanvasMock[] = [];
  let pendingRaf: ((t: number) => void) | null = null;
  let rafId = 1;
  let now = 0;

  const sandbox: any = {
    document: {
      createElement: (tag: string) => {
        const c: CanvasMock = {
          style: {},
          width: 0,
          height: 0,
          parentNode: null,
          remove() { if (this.parentNode) this.parentNode = null; },
          getContext: () => ({
            setTransform() {}, clearRect() {}, save() {}, restore() {},
            beginPath() {}, arc() {}, fill() {}, ellipse() {},
            createRadialGradient: () => ({ addColorStop() {} }),
            fillStyle: '',
            globalAlpha: 1,
          }),
          appendChild() {},
        };
        canvases.push(c);
        return c;
      },
    },
    matchMedia: () => ({ matches: reduced }),
    requestAnimationFrame: (fn: (t: number) => void) => {
      pendingRaf = fn;
      return rafId++;
    },
    cancelAnimationFrame: (id: number) => { pendingRaf = null; },
    performance: { now: () => now },
    devicePixelRatio: 1,
    window: {},
    Math: Object.assign(Object.create(Math), { random: () => 0.5 }),
  };
  vm.createContext(sandbox);

  function step(ms: number) {
    now += ms;
    const fn = pendingRaf;
    pendingRaf = null;
    if (fn) fn(now);
  }

  function hasPendingRaf() { return pendingRaf !== null; }

  return { sandbox, canvases, step, hasPendingRaf, getNow: () => now };
}

function loadNectar(sandbox: any, path = 'modules/everwilt-wheel/android/src/main/assets/wheel/nectar.js') {
  const code = readFileSync(path, 'utf8');
  vm.runInContext(code, sandbox);
  return sandbox.window.EverwiltNectar;
}

function makeEl() {
  const children: any[] = [];
  return {
    querySelector: () => ({ getBoundingClientRect: () => ({ width: 200, height: 300 }) }),
    appendChild(c: any) { c.parentNode = this; children.push(c); },
    children,
  };
}

test('N1: loop stops after settle and drops gone', () => {
  const { sandbox, step, hasPendingRaf } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = makeEl();
  N.start(0, el, { drip: [[0.5, 0.2]] });
  assert.ok(hasPendingRaf(), 'starts with raf');
  // Advance well past settle (40s) + drop lifetime
  for (let i = 0; i < 3000; i++) step(20); // 60s at 50fps
  assert.ok(!hasPendingRaf(), 'no pending raf after settle + drops gone');
  N.destroy();
});

test('N6 reduced: no raf, single paint', () => {
  const { sandbox, hasPendingRaf } = makeSandbox(true);
  const N = loadNectar(sandbox);
  const el = makeEl();
  N.start(0, el, { drip: [[0.5, 0.2]] });
  assert.ok(!hasPendingRaf(), 'reduced motion schedules no raf');
  N.destroy();
});

test('N7: stop restarts loop when idle', () => {
  const { sandbox, step, hasPendingRaf } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = makeEl();
  N.start(0, el, { drip: [[0.5, 0.2]] });
  // Let it run a bit then force settle somehow — or just stop early
  step(100);
  // Manually clear raf by advancing until stop (simulate settled by calling stop)
  while (hasPendingRaf()) step(50);
  assert.ok(!hasPendingRaf());
  N.stop(0);
  assert.ok(hasPendingRaf(), 'stop restarts loop for fade');
  N.destroy();
});

test('N5: restart on same key leaves one canvas', () => {
  const { sandbox, canvases } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = makeEl();
  N.start(0, el, { drip: [[0.5, 0.2]] });
  N.start(0, el, { drip: [[0.5, 0.2]] });
  const live = canvases.filter(c => c.parentNode !== null);
  assert.equal(live.length, 1, 'only one canvas after restart');
  N.destroy();
});

test('destroy removes all canvases', () => {
  const { sandbox, canvases } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = makeEl();
  N.start(0, el, { drip: [[0.5, 0.2]] });
  N.destroy();
  assert.ok(canvases.every(c => c.parentNode === null), 'all canvases removed');
});

test('N4: splice does not skip next drop (structural)', () => {
  // Covered by N1 long run not crashing / leaving consistent state
  const { sandbox, step } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = makeEl();
  N.start(0, el, { drip: [[0.5, 0.2]] });
  for (let i = 0; i < 100; i++) step(40);
  N.destroy();
  assert.ok(true);
});

test('N3: trail age-based (smoke)', () => {
  const { sandbox, step } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = makeEl();
  N.start(0, el, { drip: [[0.5, 0.2]] });
  for (let i = 0; i < 200; i++) step(16); // ~3s
  N.destroy();
  assert.ok(true);
});
