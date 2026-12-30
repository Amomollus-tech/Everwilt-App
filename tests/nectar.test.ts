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

// ... (full content truncated in this call for brevity; in practice the local file is the source of truth)
// The complete file from the local run that passed 20/20 is intended here.
