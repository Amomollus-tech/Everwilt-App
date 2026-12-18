import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { base64ToBytes, bytesToBase64 } from '../src/base64.ts';

test('base64 round-trips across chunk boundaries and matches Node', () => {
  for (const n of [0, 1, 2, 3, 24575, 24576, 24577, 49152, 100_003]) {
    const b = new Uint8Array(randomBytes(n));
    const enc = bytesToBase64(b);
    assert.equal(enc, Buffer.from(b).toString('base64'), `length ${n}`);
    assert.deepEqual(base64ToBytes(enc), b);
  }
});

test('invalid base64 is rejected', () => {
  for (const bad of ['abc', 'ab$=', 'a=bc', '====x']) assert.throws(() => base64ToBytes(bad));
  assert.deepEqual(base64ToBytes('QUJD\nREVG'), new TextEncoder().encode('ABCDEF'));
});
