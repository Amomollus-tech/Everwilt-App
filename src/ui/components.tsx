import React, { type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, Image } from 'react-native';
import { colors, font, minTouch, radius, space } from '../theme';
import { Ornament, useOrnamentsVisible } from './ornaments';

export function Action({ label, a11yLabel, onPress, disabled = false }: { label: string; a11yLabel?: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

/**
 * Card. `ornate` makes it a Living Grimoire section card (C7 GrimoireFrame): a
 * corner flourish grows from the top-right, with room kept so it never covers
 * text. Use it for a screen's main section cards, not for list rows or forms.
 */
export function Card({ children, ornate = false }: { children: ReactNode; ornate?: boolean }) {
  const show = useOrnamentsVisible() && ornate;
  // A SectionHeading first child keeps clear of the corner itself; anything else
  // gets the card's right edge reserved instead (Grok G17 #1).
  const first = React.Children.toArray(children)[0];
  const headed = React.isValidElement(first) && first.type === SectionHeading;
  return (
    <View style={[styles.card, show && styles.cardOrnate, show && !headed && styles.cardReserve]}>
      {show ? <Ornament name="cardCorner" height={CORNER} style={styles.corner} /> : null}
      {children}
    </View>
  );
}

const CORNER = 52;

/** Section heading (C7 GrimoireSectionHeader): a real header for TalkBack, with the divider grown beneath it. `plain` for confirmations and errors, which stay unadorned. */
export function SectionHeading({ children, plain = false }: { children: ReactNode; plain?: boolean }) {
  const show = useOrnamentsVisible() && !plain;
  return (
    <View style={styles.headingWrap}>
      <Text accessibilityRole="header" style={styles.heading}>{children}</Text>
      {show ? <Ornament name="divider" height={16} style={styles.headingRule} /> : null}
    </View>
  );
}

/**
 * Selectable choice (C7 SelectionBloom). Selection is carried by the filled
 * style and accessibility state; the bloom only decorates it.
 */
export function ChoiceChip({ label, selected, onPress, a11yLabel, disabled, icon }: { label: string; selected: boolean; onPress: () => void; a11yLabel?: string; disabled?: boolean; icon?: number }) {
  const show = useOrnamentsVisible();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11yLabel ?? label} accessibilityState={{ selected, disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.chip, selected && styles.chipOn, disabled && styles.chipOff, pressed && !selected && styles.pressed]}>
      {selected && show ? <Ornament name="bloom" height={18} /> : null}
      {icon !== undefined ? <Image source={icon} style={[styles.chipIcon, { tintColor: selected ? colors.onAccent : disabled ? colors.muted : colors.text }]} accessible={false} importantForAccessibility="no" fadeDuration={0} /> : null}
      <Text style={[styles.chipText, selected && styles.chipTextOn, disabled && styles.chipTextOff]}>{label}</Text>
    </Pressable>
  );
}

export const styles = StyleSheet.create({
  muted: { color: colors.muted, ...font.secondary },
  text: { color: colors.text, ...font.body, fontWeight: '600' },
  heading: { color: colors.text, ...font.cardHeading },
  value: { color: colors.accent, ...font.stat },
  card: { backgroundColor: colors.panel, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: space.md, gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  button: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: space.sm, paddingVertical: 10, borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm, justifyContent: 'center', backgroundColor: colors.panel },
  pressed: { backgroundColor: colors.elevated },
  disabled: { opacity: 0.4 },
  buttonText: { color: colors.text, ...font.button, textAlign: 'center' },
  cardOrnate: { overflow: 'hidden' },
  cardReserve: { paddingRight: space.md + CORNER - 8 },
  corner: { position: 'absolute', top: -4, right: -4, transform: [{ scaleX: -1 }] },
  // Headings keep clear of an ornate card's corner (the only part it can overlap).
  headingWrap: { gap: 2, paddingRight: CORNER - 8 },
  headingRule: { alignSelf: 'flex-start', marginLeft: -4 },
  chip: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: space.sm, flexDirection: 'row', gap: space.xxs, justifyContent: 'center', alignItems: 'center', borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderInteractive, backgroundColor: colors.panel },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.focus },
  chipText: { color: colors.text, ...font.button },
  chipIcon: { width: 28, height: 28 },
  chipTextOn: { color: colors.onAccent },
  chipOff: { borderStyle: 'dashed', opacity: 0.55 },
  chipTextOff: { color: colors.muted },
});
