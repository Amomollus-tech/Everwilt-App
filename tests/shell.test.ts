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

test('pageShade is the darkest tone of the real paper tile where text can sit', async () => {
  const { join } = await import('node:path');
  const { readPng } = await import('./support/png.ts');
  const png = readPng(join(import.meta.dirname, '..', 'assets', 'everwilt', 'interior', 'paper@3x.png'));
  // Text keeps 20 dp from the page edge; edge ageing is confined to the outer 3.5% (scripts/parchment_c.py).
  const x0 = Math.floor(png.width * 0.035) + 1, x1 = Math.floor(png.width * 0.965) - 1;
  const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  let darkest = Infinity, tone = '';
  for (let y = 0; y < png.height; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * png.width + x) * png.channels;
      const t = hex(png.data[i], png.data[i + 1], png.data[i + 2]);
      const l = luminance(t);
      if (l < darkest) { darkest = l; tone = t; }
    }
  }
  assert.ok(luminance(colors.pageShade) <= darkest + 1e-9, `pageShade ${colors.pageShade} is lighter than the tile's darkest content tone ${tone}`);
});

test('darker C parchment: ink and selection read on the actual page tones', () => {
  // The approved C reference samples (PARCHMENT_C_REVISION.md): the page stays a deep sepia, not cream.
  assert.ok(luminance(colors.bg) < 0.3, 'the flat page must stay sepia, not cream');
  assert.ok(luminance(colors.panel) < 0.45, 'cards must not be bright cream');
  // Every text colour that may sit on the bare page reaches AA on its darkest tone (textPairs), and the
  // selected-chip fill differs from the page by lightness (uiPairs), not by hue alone.
  for (const fg of ['text', 'muted', 'accent', 'accent2', 'danger'] as const) assert.ok(contrast(colors[fg], colors.pageShade) >= 4.5, fg);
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
