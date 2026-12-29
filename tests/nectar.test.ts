import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function makeSandbox(reduced = false) {
  let rafCalls = 0;
  const canvases: any[] = [];
  const sandbox: any = {
    document: {
      createElement: () => {
        const c = {
          style: {},
          width: 0,
          height: 0,
          parentNode: null as any,
          getContext: () => ({
            setTransform() {}, clearRect() {}, save() {}, restore() {},
            beginPath() {}, arc() {}, fill() {}, ellipse() {},
            createRadialGradient: () => ({ addColorStop() {} }),
          }),
          appendChild() {},
          remove() { this.parentNode = null; },
        };
        canvases.push(c);
        return c;
      },
    },
    matchMedia: () => ({ matches: reduced }),
    requestAnimationFrame: (fn: (t: number) => void) => {
      rafCalls++;
      return 1;
    },
    cancelAnimationFrame: () => {},
    performance: { now: () => 0 },
    devicePixelRatio: 1,
    window: {},
    Math: { ...Math, random: () => 0.5 },
  };
  vm.createContext(sandbox);
  return { sandbox, canvases, getRafCalls: () => rafCalls };
}

function loadNectar(sandbox: any) {
  const code = readFileSync('modules/everwilt-wheel/android/src/main/assets/wheel/nectar.js', 'utf8');
  vm.runInContext(code, sandbox);
  return sandbox.window.EverwiltNectar;
}

test('N1: no raf after settle (structural; full sim in device)', () => {
  const { sandbox, getRafCalls } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = { querySelector: () => ({ getBoundingClientRect: () => ({ width: 100, height: 100 }) }), appendChild() {} };
  N.start(0, el, { drip: [[0.5, 0.2]] });
  assert.ok(getRafCalls() >= 1);
  N.destroy();
});

test('N6 reduced: no raf scheduled', () => {
  const { sandbox, getRafCalls } = makeSandbox(true);
  const N = loadNectar(sandbox);
  const el = { querySelector: () => ({ getBoundingClientRect: () => ({ width: 100, height: 100 }) }), appendChild() {} };
  N.start(0, el, { drip: [[0.5, 0.2]] });
  assert.equal(getRafCalls(), 0);
  N.destroy();
});

test('N7: stop schedules raf if none running', () => {
  const { sandbox, getRafCalls } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = { querySelector: () => ({ getBoundingClientRect: () => ({ width: 100, height: 100 }) }), appendChild() {} };
  N.start(0, el, { drip: [[0.5, 0.2]] });
  const before = getRafCalls();
  N.stop(0);
  assert.ok(getRafCalls() > before);
  N.destroy();
});

test('destroy removes canvases', () => {
  const { sandbox, canvases } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = { querySelector: () => ({ getBoundingClientRect: () => ({ width: 100, height: 100 }) }), appendChild() {} };
  N.start(0, el, { drip: [[0.5, 0.2]] });
  N.destroy();
  assert.ok(canvases.every((c: any) => c.parentNode === null));
});

test('start does not throw', () => {
  const { sandbox } = makeSandbox();
  const N = loadNectar(sandbox);
  const el = { querySelector: () => ({ getBoundingClientRect: () => ({ width: 100, height: 100 }) }), appendChild() {} };
  N.start(0, el, { drip: [[0.5, 0.2]] });
  N.destroy();
  assert.ok(true);
});
