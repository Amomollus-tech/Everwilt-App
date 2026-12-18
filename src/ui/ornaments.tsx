import React from 'react';
import { Image, StyleSheet, useWindowDimensions, View, type ImageStyle, type StyleProp } from 'react-native';

/**
 * Living Grimoire ornaments (owner-approved art from ChatGPT C8, placed per the
 * C7 component rules). Purely decorative: hidden from accessibility, never
 * touchable, never carrying meaning, and dropped at large font scales or narrow
 * widths so text always wins the space.
 */
const ART = {
  cardCorner: { src: require('../../assets/everwilt/webp/card-corner.webp'), w: 519, h: 511 },
  divider: { src: require('../../assets/everwilt/webp/section-divider.webp'), w: 1046, h: 292 },
  bloom: { src: require('../../assets/everwilt/webp/selected-state-bloom.webp'), w: 476, h: 409 },
  tab: { src: require('../../assets/everwilt/webp/tab-ornament.webp'), w: 569, h: 301 },
  emblem: { src: require('../../assets/everwilt/webp/empty-state-emblem.webp'), w: 331, h: 395 },
} as const;
export type OrnamentName = keyof typeof ART;

/** Whether there's room for decoration (C7: hide at font scale ≥ 1.5 or narrow screens). */
export function useOrnamentsVisible(minWidth = 340): boolean {
  const { width, fontScale } = useWindowDimensions();
  return fontScale < 1.5 && width >= minWidth;
}

/** One ornament at a fixed height (or width), aspect ratio preserved. */
export function Ornament({ name, height, width, style }: { name: OrnamentName; height?: number; width?: number; style?: StyleProp<ImageStyle> }) {
  const a = ART[name];
  const h = height ?? (width ? (width * a.h) / a.w : 24);
  const w = width ?? (h * a.w) / a.h;
  return (
    <Image
      source={a.src}
      style={[{ width: w, height: h }, style]}
      resizeMode="contain"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      pointerEvents="none"
      fadeDuration={0}
    />
  );
}

/** Full-width section divider (capped), centred. */
export function GrimoireDivider() {
  const { width } = useWindowDimensions();
  if (!useOrnamentsVisible()) return null;
  return <View style={s.center} pointerEvents="none"><Ornament name="divider" width={Math.min(width - 40, 420)} /></View>;
}

/** Emblem above a genuine empty state only (never errors or loading). */
export function EmptyEmblem({ size = 84 }: { size?: number }) {
  if (!useOrnamentsVisible()) return null;
  return <View style={s.center} pointerEvents="none"><Ornament name="emblem" height={size} /></View>;
}

const s = StyleSheet.create({ center: { alignItems: 'center' } });
