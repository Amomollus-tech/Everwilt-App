import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homeTab, onBack, tabLabel, tabs } from '../src/navigation.ts';
import { colors, contrast, luminance, minTouch, textPairs } from '../src/theme.ts';

test('tabs are unique, labelled and include the home tab', () => {
  const ids = tabs.map(t => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes(homeTab));
  for (const t of tabs) assert.equal(tabLabel(t.id), t.label);
});

test('back returns to dashboard, then lets the system exit', () => {
  for (const t of tabs) {
    const r = onBack(t.id);
    if (t.id === homeTab) assert.deepEqual(r, { handled: false, next: homeTab });
    else assert.deepEqual(r, { handled: true, next: homeTab });
  }
});

test('contrast math matches WCAG reference values', () => {
  assert.equal(Math.round(contrast('#000000', '#FFFFFF') * 100) / 100, 21);
  assert.equal(contrast('#777777', '#777777'), 1);
  assert.throws(() => luminance('#fff'));
});

test('every text colour pair meets its WCAG minimum', () => {
  for (const { fg, bg, min } of textPairs) {
    const ratio = contrast(colors[fg], colors[bg]);
    assert.ok(ratio >= min, `${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
  }
});

test('touch target minimum follows Android guidance', () => {
  assert.ok(minTouch >= 48);
});
