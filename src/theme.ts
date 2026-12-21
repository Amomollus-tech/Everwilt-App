/**
 * Design tokens.
 *
 * `colors` is the parchment interior (ChatGPT C14 palette, C15 materials; owner-approved 2026-12-21,
 * PR #1 "C15 — Owner decisions"): ink on paper for every screen's content. `shell` is the dark frame
 * around the book (header, chapter tabs, the outer margin, the Wiltglass glass), keeping the APP03
 * dark values (ChatGPT C1) with the C14 outer colour. tests/shell.test.ts enforces WCAG contrast for
 * both, including text on the darkest tone of the paper texture.
 */
export const colors = {
  /** Flat paper: page fallback (ornaments off) and field backgrounds. */
  bg: '#F5E7CC',
  /** Solid backing for cards, so live text never sits on texture. */
  panel: '#F7EBD3',
  /** Pressed state. */
  elevated: '#EAD9BA',
  text: '#38251F',
  muted: '#68483A',
  accent: '#642B39',
  accent2: '#2F5B3C',
  border: '#805832',
  borderInteractive: '#805832',
  danger: '#9A2A22',
  focus: '#3A1620',
  onAccent: '#F5E7CC',
  /** Not a fill: the darkest tone in the C15 paper tile's content area (225,201,170), for contrast checks of text set directly on the page. */
  pageShade: '#E1C9AA',
} as const;

/** The dark frame around the page (APP03 values; outer is C14's). */
export const shell = {
  outer: '#24141B',
  nav: '#202D24',
  pressed: '#29382C',
  text: '#F1E8D6',
  muted: '#B5C5B1',
  accent: '#D7B56F',
  border: '#465B49',
} as const;

/** C14 book geometry (dp). */
export const book = { margin: 4, binding: 12, edge: 8, paperTile: 192 } as const;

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
  // Text set straight on the textured page (headings, notes outside cards).
  { fg: 'text', bg: 'pageShade', min: 4.5 },
  { fg: 'muted', bg: 'pageShade', min: 4.5 },
  { fg: 'accent', bg: 'pageShade', min: 4.5 },
  { fg: 'accent2', bg: 'pageShade', min: 4.5 },
  { fg: 'danger', bg: 'pageShade', min: 4.5 },
];

/** Text on the dark frame (header, chapter tabs, Wiltglass glass). */
export const shellTextPairs: ReadonlyArray<{ fg: keyof typeof shell; bg: keyof typeof shell; min: number }> = [
  { fg: 'text', bg: 'outer', min: 4.5 },
  { fg: 'accent', bg: 'outer', min: 4.5 },
  { fg: 'muted', bg: 'outer', min: 4.5 },
  { fg: 'text', bg: 'nav', min: 4.5 },
  { fg: 'muted', bg: 'nav', min: 4.5 },
  { fg: 'accent', bg: 'nav', min: 4.5 },
  { fg: 'text', bg: 'pressed', min: 4.5 },
  { fg: 'muted', bg: 'pressed', min: 4.5 },
];

/** Non-text UI boundaries/indicators that convey state (WCAG 1.4.11: 3:1). */
export const uiPairs: ReadonlyArray<{ fg: keyof typeof colors; bg: keyof typeof colors; min: number }> = [
  { fg: 'borderInteractive', bg: 'bg', min: 3 },
  { fg: 'borderInteractive', bg: 'panel', min: 3 },
  { fg: 'accent', bg: 'panel', min: 3 },
  { fg: 'focus', bg: 'panel', min: 3 },
  { fg: 'borderInteractive', bg: 'pageShade', min: 3 },
  { fg: 'borderInteractive', bg: 'elevated', min: 3 },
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
