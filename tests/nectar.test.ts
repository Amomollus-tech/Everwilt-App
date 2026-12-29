// Tests for the wheel page's nectar flow (modules/everwilt-wheel/.../wheel/nectar.js).
// The script runs in a node:vm sandbox with a stubbed DOM and 2D context, a simulated
// clock, a seeded Math.random and a requestAnimationFrame that only queues: nothing
// uses real timers. Every loop below is bounded, so a version whose animation never
// stops fails instead of hanging.
//
// To see the tests fail on an older nectar.js, set NECTAR_JS to its path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const NECTAR_JS =
  process.env.NECTAR_JS ?? 'modules/everwilt-wheel/android/src/main/assets/wheel/nectar.js';

interface Drop {
  x: number;
  y: number;
  r: number;
  v: number;
  wet: number;
  [extra: string]: unknown;
}

interface ThreadLike {
  drops: Drop[];
  trail: object[];
  settled: boolean;
  next: number;
  step: (dt: number, scale: number, now: number) => void;
}

interface FlowLike {
  threads: ThreadLike[];
}

interface NectarApi {
  start: (k: number, el: unknown, spec: { drip: Array<[number, number]> }) => void;
  stop: (k: number) => void;
  destroy: () => void;
}

interface FakeCanvas {
  style: Record<string, string>;
  width: number;
  height: number;
  parentNode: unknown;
  remove: () => void;
  getContext: () => Record<string, unknown>;
}

interface Harness {
  api: NectarApi;
  flows: Map<number, FlowLike>;
  Thread: new (seed: number, reach: number, thick: number, ox: number, oy: number) => ThreadLike;
  canvases: FakeCanvas[];
  /**
   * Advance the clock by ms and run the queued frame, if any. Returns whether one ran.
   * The frame gets the clock as its timestamp, or `stamp` if given (a browser's frame
   * timestamp can be earlier than a performance.now() read just before it).
   */
  frame: (ms: number, stamp?: number) => boolean;
  pending: () => boolean;
  now: () => number;
  /** Arcs drawn since the last reset. */
  arcs: () => number;
  resetArcs: () => void;
}

function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function load(reduced = false): Harness {
  const canvases: FakeCanvas[] = [];
  let queued: ((t: number) => void) | null = null;
  let clock = 1000;
  let arcCount = 0;
  const ctx: Record<string, unknown> = {
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    fill() {},
    ellipse() {},
    arc() {
      arcCount++;
    },
    createRadialGradient: () => ({ addColorStop() {} }),
    fillStyle: '',
    globalAlpha: 1,
  };
  const sandbox: Record<string, unknown> = {
    document: {
      createElement: (): FakeCanvas => {
        const c: FakeCanvas = {
          style: {},
          width: 0,
          height: 0,
          parentNode: null,
          remove() {
            this.parentNode = null;
          },
          getContext: () => ctx,
        };
        canvases.push(c);
        return c;
      },
    },
    matchMedia: () => ({ matches: reduced }),
    requestAnimationFrame: (fn: (t: number) => void) => {
      queued = fn;
      return 1;
    },
    cancelAnimationFrame: () => {
      queued = null;
    },
    performance: { now: () => clock },
    devicePixelRatio: 1,
    window: {},
    Math: Object.assign(Object.create(Math), { random: seeded(7) }),
  };
  vm.createContext(sandbox);
  // Test-only hook: expose the closure's flows and Thread. The shipped file is unchanged.
  const src = readFileSync(NECTAR_JS, 'utf8').replace(
    /\}\)\(\);\s*$/,
    'window.__nectarTest = { flows, Thread };\n})();\n',
  );
  vm.runInContext(src, sandbox);
  const win = sandbox.window as {
    EverwiltNectar: NectarApi;
    __nectarTest: { flows: Map<number, FlowLike>; Thread: Harness['Thread'] };
  };
  return {
    api: win.EverwiltNectar,
    flows: win.__nectarTest.flows,
    Thread: win.__nectarTest.Thread,
    canvases,
    frame(ms, stamp) {
      clock += ms;
      const fn = queued;
      queued = null;
      if (!fn) return false;
      fn(stamp ?? clock);
      return true;
    },
    pending: () => queued !== null,
    now: () => clock,
    arcs: () => arcCount,
    resetArcs: () => {
      arcCount = 0;
    },
  };
}

function el() {
  return {
    querySelector: () => ({ getBoundingClientRect: () => ({ width: 200, height: 300 }) }),
    appendChild(c: FakeCanvas) {
      c.parentNode = this;
    },
  };
}

const SPEC = { drip: [[0.5, 0.2], [0.3, 0.6]] as Array<[number, number]> };

/** Run frames of ms each until none is queued or the limit is hit. Returns frames run. */
function runUntilIdle(h: Harness, ms: number, limit: number): number {
  let n = 0;
  while (n < limit && h.frame(ms)) n++;
  return n;
}

function liveCanvases(h: Harness): number {
  return h.canvases.filter((c) => c.parentNode !== null).length;
}

test('N1: once every thread has settled and its drops and trail are gone, no frame is queued', () => {
  const h = load();
  h.api.start(0, el(), SPEC);
  assert.ok(h.pending(), 'start queues a frame');
  // 40 s to settle, then up to 60 s more for the last drops: 100 s at 60 fps.
  const ran = runUntilIdle(h, 1000 / 60, 6000);
  assert.ok(!h.pending(), `still animating after ${ran} frames (100 s)`);
  const flow = h.flows.get(0);
  assert.ok(flow, 'the flow stays in place (it was not stopped)');
  for (const t of flow.threads) {
    assert.ok(t.settled);
    assert.equal(t.drops.length, 0);
  }
  h.api.destroy();
});

test('N1: the last frame left on the canvas draws nothing', () => {
  const h = load();
  h.api.start(0, el(), SPEC);
  let lastArcs = -1;
  for (let n = 0; n < 6000; n++) {
    h.resetArcs();
    if (!h.frame(1000 / 60)) break;
    lastArcs = h.arcs();
  }
  assert.ok(!h.pending(), 'animation stopped');
  assert.equal(lastArcs, 0, 'the final frame still drew trail or drops, which would stay frozen on screen');
  h.api.destroy();
});

test('N1: settled threads start no new drops', () => {
  const h = load();
  h.api.start(0, el(), SPEC);
  for (let n = 0; n < 41 * 60; n++) h.frame(1000 / 60); // just past settle
  const flow = h.flows.get(0);
  assert.ok(flow);
  const before = flow.threads.map((t) => t.drops.length);
  const seen = new Set<Drop>(flow.threads.flatMap((t) => t.drops));
  for (let n = 0; n < 90 * 60 && h.frame(1000 / 60); n++) {
    for (const t of flow.threads) for (const d of t.drops) assert.ok(seen.has(d), 'a new drop appeared after settle');
  }
  assert.ok(before.length > 0);
  h.api.destroy();
});

/** Longest trail span in ms (oldest point still in a trail to now), sampled 5 s to 15 s. */
function trailStats(fps: number): { spanMs: number; points: number } {
  const h = load();
  h.api.start(0, el(), SPEC);
  const firstSeen = new WeakMap<object, number>();
  let spanMs = 0;
  let points = 0;
  const frames = 15 * fps;
  for (let n = 0; n < frames; n++) {
    assert.ok(h.frame(1000 / fps), 'animation stopped early');
    const flow = h.flows.get(0);
    assert.ok(flow);
    for (const t of flow.threads) {
      for (const p of t.trail) if (!firstSeen.has(p)) firstSeen.set(p, h.now());
      if (n >= 5 * fps) {
        points = Math.max(points, t.trail.length);
        const oldest = t.trail[0];
        if (oldest) spanMs = Math.max(spanMs, h.now() - (firstSeen.get(oldest) ?? h.now()));
      }
    }
  }
  h.api.destroy();
  return { spanMs, points };
}

test('N3: the trail spans the same time at 60 and 120 fps, and its point count does not grow with frame rate', () => {
  const at60 = trailStats(60);
  const at120 = trailStats(120);
  assert.ok(at60.spanMs >= 1000, `trail at 60 fps spans only ${at60.spanMs.toFixed(0)} ms`);
  assert.ok(
    Math.abs(at60.spanMs - at120.spanMs) <= 50,
    `trail spans ${at60.spanMs.toFixed(0)} ms at 60 fps but ${at120.spanMs.toFixed(0)} ms at 120 fps`,
  );
  assert.ok(
    at120.points <= at60.points * 1.25,
    `trail holds ${at60.points} points at 60 fps but ${at120.points} at 120 fps`,
  );
});

test('N4: a drop passing the reach is removed without merging into, or removing, another drop', () => {
  const h = load();
  const t = new h.Thread(1, 300, 7.8, 100, 10);
  t.settled = true;
  t.next = 1e9;
  const a: Drop = { x: 100, y: 299, r: 2, v: 1, wet: 0 };
  const b: Drop = { x: 100, y: 200, r: 2, v: 1, wet: 0 };
  const c: Drop = { x: 100, y: 299.9, r: 2, v: 28, wet: 0 };
  t.drops = [a, b, c];
  t.step(0.04, 1, h.now());
  assert.deepEqual(
    t.drops.map((d) => (d === a ? 'A' : d === b ? 'B' : d === c ? 'C' : '?')),
    ['A', 'B'],
  );
});

test('N5: start on a key that is already running leaves exactly one canvas', () => {
  const h = load();
  const e = el();
  h.api.start(0, e, SPEC);
  h.frame(16);
  h.api.start(0, e, SPEC);
  assert.equal(liveCanvases(h), 1, 'right after the second start');
  for (let n = 0; n < 120; n++) h.frame(1000 / 60);
  assert.equal(liveCanvases(h), 1, '2 s later');
  h.api.destroy();
});

test('N7: stop after the animation has gone idle fades the flow and removes its canvas', () => {
  const h = load();
  h.api.start(0, el(), SPEC);
  runUntilIdle(h, 1000 / 60, 6000);
  assert.ok(!h.pending(), 'animation went idle');
  assert.equal(liveCanvases(h), 1);
  h.api.stop(0);
  assert.ok(h.pending(), 'stop queued a frame');
  runUntilIdle(h, 1000 / 60, 120); // fade is 600 ms
  assert.equal(liveCanvases(h), 0, 'canvas removed after the fade');
  assert.ok(!h.pending(), 'and the loop stopped');
  assert.equal(h.flows.size, 0);
});

test('reduced motion: start draws once and queues no frame; stop still removes the canvas', () => {
  const h = load(true);
  h.api.start(0, el(), SPEC);
  assert.ok(!h.pending(), 'a frame was queued under reduced motion');
  assert.equal(liveCanvases(h), 1);
  h.api.stop(0);
  runUntilIdle(h, 1000 / 60, 120);
  assert.equal(liveCanvases(h), 0);
  assert.ok(!h.pending());
});

test('destroy removes every canvas and cancels the queued frame', () => {
  const h = load();
  h.api.start(0, el(), SPEC);
  h.api.start(1, el(), SPEC);
  h.frame(16);
  h.api.destroy();
  assert.equal(liveCanvases(h), 0);
  assert.ok(!h.pending());
  assert.equal(h.flows.size, 0);
});

test('start while the loop is idle animates the new flow and leaves the idle one alone', () => {
  const h = load();
  h.api.start(0, el(), SPEC);
  runUntilIdle(h, 1000 / 60, 6000);
  assert.ok(!h.pending(), 'first flow went idle');
  h.frame(60_000); // a minute with nothing queued
  h.api.start(1, el(), SPEC);
  assert.ok(h.pending(), 'start on an idle loop queued a frame');
  const second = h.flows.get(1);
  assert.ok(second);
  for (const t of second.threads) assert.ok((t as unknown as { age: number }).age <= 0.04, 'the idle minute leaked into the new flow');
  const ran = runUntilIdle(h, 1000 / 60, 6000);
  assert.ok(!h.pending(), `second flow still animating after ${ran} frames`);
  assert.equal(liveCanvases(h), 2, 'both canvases stay (neither flow was stopped)');
  h.api.destroy();
});

test('stopping one of two running flows fades only that one', () => {
  const h = load();
  h.api.start(0, el(), SPEC);
  h.api.start(1, el(), SPEC);
  for (let n = 0; n < 300; n++) h.frame(1000 / 60);
  h.api.stop(0);
  let n = 0;
  while (h.flows.has(0) && n < 120) {
    h.frame(1000 / 60);
    n++;
  }
  assert.ok(!h.flows.has(0), 'stopped flow still there 2 s later');
  assert.ok(n * (1000 / 60) <= 700, `fade took ${(n * 1000) / 60} ms`);
  assert.ok(h.flows.has(1), 'the other flow was removed too');
  assert.equal(liveCanvases(h), 1);
  assert.ok(h.pending(), 'the other flow stopped animating');
  h.api.destroy();
});

test('a second stop during the fade does not restart it; a start during the fade replaces the flow', () => {
  const h = load();
  h.api.start(0, el(), SPEC);
  for (let n = 0; n < 300; n++) h.frame(1000 / 60);
  h.api.stop(0);
  for (let n = 0; n < 18; n++) h.frame(1000 / 60); // 300 ms into the 600 ms fade
  h.api.stop(0);
  let n = 18;
  while (h.flows.has(0) && n < 120) {
    h.frame(1000 / 60);
    n++;
  }
  assert.ok(n * (1000 / 60) <= 700, `flow removed ${(n * 1000) / 60} ms after the first stop`);

  const g = load();
  const e = el();
  g.api.start(0, e, SPEC);
  for (let m = 0; m < 300; m++) g.frame(1000 / 60);
  g.api.stop(0);
  for (let m = 0; m < 18; m++) g.frame(1000 / 60);
  g.api.start(0, e, SPEC);
  for (let m = 0; m < 120; m++) g.frame(1000 / 60);
  assert.equal(liveCanvases(g), 1, 'one canvas after start during the fade');
  assert.ok(g.flows.has(0), 'the new flow was faded out with the old one');
  g.api.destroy();
});

test('a frame timestamp earlier than the last one does not run the flow backwards', () => {
  const h = load();
  h.api.start(0, el(), SPEC); // runs one frame at performance.now()
  for (let n = 0; n < 300; n++) h.frame(1000 / 60);
  const flow = h.flows.get(0);
  assert.ok(flow);
  const t = flow.threads[0] as unknown as { age: number; drops: Drop[] };
  const age = t.age;
  const ys = t.drops.map((d) => d.y);
  assert.ok(ys.length > 0, 'no drop to watch');
  h.frame(0, h.now() - 8); // 8 ms before the previous frame
  assert.ok(t.age >= age, `age went from ${age} to ${t.age}`);
  t.drops.forEach((d, i) => {
    if (ys[i] !== undefined) assert.ok(d.y >= ys[i], `drop ${i} moved up from ${ys[i]} to ${d.y}`);
  });
  h.api.destroy();
});

test('stop on a key that was never started does nothing; destroy during a fade removes the canvas', () => {
  const h = load();
  h.api.stop(42); // never started
  assert.equal(h.flows.size, 0);
  assert.ok(!h.pending());
  h.api.start(0, el(), SPEC);
  for (let n = 0; n < 100; n++) h.frame(1000 / 60);
  h.api.stop(0);
  for (let n = 0; n < 10; n++) h.frame(1000 / 60); // mid-fade
  assert.ok(h.flows.has(0));
  h.api.destroy();
  assert.equal(liveCanvases(h), 0);
  assert.equal(h.flows.size, 0);
  assert.ok(!h.pending());
});

test('start with an element that has no .pic creates no canvas', () => {
  const h = load();
  const noPic = {
    querySelector: () => null,
    appendChild() {},
  };
  h.api.start(0, noPic, SPEC);
  assert.equal(h.canvases.length, 0);
  assert.equal(h.flows.size, 0);
  assert.ok(!h.pending());
  h.api.destroy();
});
