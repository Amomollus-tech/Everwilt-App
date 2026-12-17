/**
 * Design tokens. Values from the APP03 visual spec (ChatGPT C1, PR #1); tests/theme.test.ts enforces WCAG contrast so any
 * replacement values must stay readable.
 */
export const colors = {
  bg: '#101711',
  panel: '#202D24',
  elevated: '#29382C',
  text: '#F1E8D6',
  muted: '#B5C5B1',
  accent: '#D7B56F',
  accent2: '#9BC3A1',
  border: '#465B49',
  borderInteractive: '#788C79',
  danger: '#F3A7A0',
  focus: '#E5C77D',
  onAccent: '#101711',
} as const;

/** Spacing scale (dp). */
export const space = { xxs: 4, xs: 8, sm: 12, md: 16, lg: 20, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 24 } as const;

/** Type scale: size / line height / weight. Never fix text container heights. */
export const font = {
  title: { fontSize: 32, lineHeight: 40, fontWeight: '700' },
  stat: { fontSize: 28, lineHeight: 36, fontWeight: '700' },
  section: { fontSize: 22, lineHeight: 28, fontWeight: '600' },
  cardHeading: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  button: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  secondary: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
  nav: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  eyebrow: { fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 2 },
} as const;

/** Android accessibility guidance: touch targets at least 48dp. */
export const minTouch = 48;
/** Bottom navigation minimum height, before system inset; grows with large text. */
export const navMinHeight = 64;

/** Pairs that carry text, with the WCAG minimum each must meet. */
export const textPairs: ReadonlyArray<{ fg: keyof typeof colors; bg: keyof typeof colors; min: number }> = [
  { fg: 'text', bg: 'bg', min: 4.5 },
  { fg: 'text', bg: 'panel', min: 4.5 },
  { fg: 'muted', bg: 'bg', min: 4.5 },
  { fg: 'muted', bg: 'panel', min: 4.5 },
  { fg: 'accent', bg: 'bg', min: 4.5 },
  { fg: 'accent', bg: 'panel', min: 4.5 },
  { fg: 'accent2', bg: 'bg', min: 4.5 },
  { fg: 'accent2', bg: 'panel', min: 4.5 },
  { fg: 'text', bg: 'elevated', min: 4.5 },
  { fg: 'muted', bg: 'elevated', min: 4.5 },
  { fg: 'danger', bg: 'bg', min: 4.5 },
  { fg: 'danger', bg: 'panel', min: 4.5 },
  { fg: 'onAccent', bg: 'accent', min: 4.5 },
];

/** Non-text UI boundaries/indicators that convey state (WCAG 1.4.11: 3:1). */
export const uiPairs: ReadonlyArray<{ fg: keyof typeof colors; bg: keyof typeof colors; min: number }> = [
  { fg: 'borderInteractive', bg: 'bg', min: 3 },
  { fg: 'borderInteractive', bg: 'panel', min: 3 },
  { fg: 'accent', bg: 'panel', min: 3 },
  { fg: 'focus', bg: 'panel', min: 3 },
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
