import React, { type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, font, minTouch, radius, space } from '../theme';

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

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

export const styles = StyleSheet.create({
  muted: { color: colors.muted, ...font.secondary },
  text: { color: colors.text, ...font.body, fontWeight: '600' },
  heading: { color: colors.text, ...font.cardHeading },
  value: { color: colors.accent, ...font.stat },
  card: { backgroundColor: colors.panel, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: space.md, gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  button: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: space.sm, paddingVertical: 10, borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm, justifyContent: 'center' },
  pressed: { backgroundColor: colors.elevated },
  disabled: { opacity: 0.4 },
  buttonText: { color: colors.text, ...font.button, textAlign: 'center' },
});
