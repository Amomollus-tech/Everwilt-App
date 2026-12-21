import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homeTab, onBack, tabLabel, tabs } from '../src/navigation.ts';
import { colors, contrast, luminance, minTouch, navMinHeight, shell, shellTextPairs, textPairs, uiPairs } from '../src/theme.ts';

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

test('state-bearing UI boundaries meet 3:1', () => {
  for (const { fg, bg, min } of uiPairs) {
    const ratio = contrast(colors[fg], colors[bg]);
    assert.ok(ratio >= min, `${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
  }
});

test('text on the dark frame meets 4.5:1', () => {
  for (const { fg, bg, min } of shellTextPairs) {
    const ratio = contrast(shell[fg], shell[bg]);
    assert.ok(ratio >= min, `shell ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
  }
});

test('C14 spec contrast values reproduce (paper interior, dark frame)', () => {
  const r = (a: string, b: string) => Math.round(contrast(a, b) * 100) / 100;
  assert.equal(r(colors.text, colors.bg), 11.83); // C14 paperBody
  assert.equal(r(colors.muted, colors.bg), 6.67); // C14 paperSecondary
  assert.equal(r(colors.accent, colors.bg), 8.83); // C14 paperHeading
  assert.equal(r(colors.border, colors.bg), 5.11); // C14 paperBorder
  assert.equal(r(shell.text, shell.nav), 11.8); // C14 inactiveText
  assert.equal(r(shell.muted, shell.nav), 7.92); // C1 muted on panel
});

test('touch and navigation sizes follow spec', () => {
  assert.ok(minTouch >= 48);
  assert.ok(navMinHeight >= 64);
});

test('APP_VERSION matches app.json', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { APP_VERSION } = await import('../src/version.ts');
  const appJson = join(import.meta.dirname, '..', 'app.json');
  assert.equal(APP_VERSION, JSON.parse(readFileSync(appJson, 'utf8')).expo.version);
});
