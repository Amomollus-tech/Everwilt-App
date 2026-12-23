/**
 * Where things sit on the owner-approved Wiltglass picture (artwork/wiltglass/striga-interface.png),
 * in the picture's own 841 x 1870 pixels. The runtime layers come from scripts/wiltglass_art.py.
 */
export const FRAME = { width: 841, height: 1870 } as const;
export type Box = { x: number; y: number; w: number; h: number };

/** Opal centres, top (1) to bottom (7). Keep in step with OPALS in scripts/wiltglass_art.py. */
export const OPALS: ReadonlyArray<readonly [number, number]> = [[144, 410], [128, 494], [127, 576], [128, 658], [129, 740], [131, 822], [132, 906]];
/** Size of a lit-opal layer, halo included. */
export const OPAL_CELL = 120;

const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });

/** Live readouts on the glass. */
export const READOUT = {
  tempo: box(300, 466, 565, 592),
  beat: box(232, 700, 342, 756),
  beatDots: box(228, 762, 346, 776),
  rhythm: box(364, 750, 528, 790),
  elapsed: box(538, 700, 706, 752),
  stop: box(548, 748, 696, 808),
  message: box(222, 790, 690, 892),
} as const;

/** Touch areas over the drawn buttons, a little larger than the art and never overlapping. */
export const BUTTONS = {
  home: box(374, 116, 500, 256),
  minus: box(182, 925, 324, 1048),
  pulse: box(326, 914, 538, 1056),
  plus: box(540, 925, 680, 1048),
  beat: box(94, 1058, 252, 1178),
  rhythm: box(254, 1058, 424, 1176),
  timer: box(426, 1058, 594, 1176),
  tap: box(596, 1058, 752, 1178),
  previous: box(158, 1198, 322, 1336),
  play: box(324, 1178, 520, 1366),
  next: box(522, 1198, 686, 1336),
  sound: box(116, 1376, 242, 1506),
  volume: box(243, 1380, 376, 1508),
  presets: box(478, 1380, 606, 1508),
  settings: box(607, 1376, 740, 1506),
} as const;
export type ButtonId = keyof typeof BUTTONS;

/** Whole instrument visible, centred, never cropped. */
export function fitFrame(width: number, height: number): { scale: number; left: number; top: number; width: number; height: number } {
  const scale = Math.max(0, Math.min(width / FRAME.width, height / FRAME.height));
  const w = FRAME.width * scale, h = FRAME.height * scale;
  return { scale, left: (width - w) / 2, top: (height - h) / 2, width: w, height: h };
}
