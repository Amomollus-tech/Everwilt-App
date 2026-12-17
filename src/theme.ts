/**
 * Design tokens. Provisional values (dark botanical direction) pending the
 * APP03 visual spec; tests/theme.test.ts enforces WCAG contrast so any
 * replacement values must stay readable.
 */
export const colors = {
  bg: '#101711',
  panel: '#202D24',
  text: '#F1E8D6',
  muted: '#B5C5B1',
  accent: '#D7B56F',
  border: '#465B49',
  danger: '#F2A38F',
} as const;

export const space = { xs: 4, sm: 8, md: 14, lg: 20 } as const;
export const radius = { sm: 8, lg: 16 } as const;
export const font = { caption: 12, body: 14, bodyLarge: 16, value: 28, title: 32 } as const;
/** Android accessibility guidance: touch targets at least 48dp. */
export const minTouch = 48;

/** Pairs that carry text, with the WCAG minimum each must meet. */
export const textPairs: ReadonlyArray<{ fg: keyof typeof colors; bg: keyof typeof colors; min: number }> = [
  { fg: 'text', bg: 'bg', min: 4.5 },
  { fg: 'text', bg: 'panel', min: 4.5 },
  { fg: 'muted', bg: 'bg', min: 4.5 },
  { fg: 'muted', bg: 'panel', min: 4.5 },
  { fg: 'accent', bg: 'bg', min: 4.5 },
  { fg: 'accent', bg: 'panel', min: 4.5 },
  { fg: 'danger', bg: 'panel', min: 4.5 },
];

function channel(hex: string, i: number): number {
  const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error(`Expected #RRGGBB, got ${hex}`);
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
