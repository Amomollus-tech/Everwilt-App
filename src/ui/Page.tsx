import React, { useState, type ReactNode } from 'react';
import { Image, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { book, colors, shell } from '../theme';
import { useOrnamentsVisible } from './ornaments';

/**
 * The parchment page (owner-approved C15 materials, C14 geometry): stitched binding on the left,
 * paper in the middle, page edge on the right, on the dark outer frame. The texture is fixed behind
 * the native scroll content and clipped to the viewport; it is tiled, never stretched vertically.
 * Purely decorative and hidden from accessibility. With ornaments off (large fonts, narrow screens)
 * the page is flat paper edge to edge. Content keeps its own solid backing (cards); the tile's
 * darkest tone is covered by the contrast tests (colors.pageShade).
 */
const PAPER = require('../../assets/everwilt/interior/paper.png');
const BINDING = require('../../assets/everwilt/interior/binding.png');
const EDGE = require('../../assets/everwilt/interior/page-edge.png');

export function Page({ children }: { children: ReactNode }) {
  const textured = useOrnamentsVisible();
  const [height, setHeight] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => {
    const h = Math.ceil(e.nativeEvent.layout.height);
    if (h !== height) setHeight(h);
  };
  if (!textured) return <View style={s.flat}>{children}</View>;
  const tiles = height > 0 ? Math.ceil(height / book.paperTile) : 0;
  return (
    <View style={s.frame}>
      <Image source={BINDING} resizeMode="repeat" style={s.binding} accessible={false} importantForAccessibility="no" fadeDuration={0} />
      <View style={s.paper} onLayout={onLayout}>
        <View style={s.tiles} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {Array.from({ length: tiles }, (_, i) => (
            // Stretched across the page width only (C14: "stretch x only"); 192 dp tall, as drawn.
            <Image key={i} source={PAPER} resizeMode="stretch" style={s.tile} accessible={false} fadeDuration={0} />
          ))}
        </View>
        {children}
      </View>
      <Image source={EDGE} resizeMode="repeat" style={s.edge} accessible={false} importantForAccessibility="no" fadeDuration={0} />
    </View>
  );
}

const s = StyleSheet.create({
  flat: { flex: 1, backgroundColor: colors.bg },
  frame: { flex: 1, flexDirection: 'row', backgroundColor: shell.outer, paddingHorizontal: book.margin },
  binding: { width: book.binding, height: '100%' },
  edge: { width: book.edge, height: '100%' },
  paper: { flex: 1, backgroundColor: colors.bg, overflow: 'hidden' },
  tiles: { ...StyleSheet.absoluteFillObject },
  tile: { width: '100%', height: book.paperTile },
});
