const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

test('nectar: N1-N5 fixes (vm stub)', () => {
  const code = readFileSync('modules/everwilt-wheel/android/src/main/assets/wheel/nectar.js', 'utf8');
  const sandbox = {
    document: { createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ({ setTransform(){}, clearRect(){}, save(){}, restore(){}, beginPath(){}, arc(){}, fill(){}, createRadialGradient: () => ({ addColorStop(){} }) }), appendChild(){}, remove(){} }) },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn) => { setTimeout(() => fn(performance.now()), 16); return 1; },
    cancelAnimationFrame: () => {},
    performance: { now: () => Date.now() },
    devicePixelRatio: 1,
    window: {},
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  assert.ok(sandbox.window.EverwiltNectar);
  // Basic start/stop doesn't throw
  const el = { querySelector: () => ({ getBoundingClientRect: () => ({ width: 100, height: 100 }) }), appendChild(){} };
  sandbox.window.EverwiltNectar.start(0, el, { drip: [[0.5, 0.2]] });
  sandbox.window.EverwiltNectar.stop(0);
  sandbox.window.EverwiltNectar.destroy();
});
