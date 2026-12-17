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
  muted: { color: colors.muted, fontSize: font.body, lineHeight: 21 },
  text: { color: colors.text, fontSize: font.bodyLarge, lineHeight: 24, fontWeight: '600' },
  value: { color: colors.accent, fontSize: font.value, fontWeight: '700' },
  card: { backgroundColor: colors.panel, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: 18, gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  button: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, justifyContent: 'center' },
  pressed: { backgroundColor: colors.bg },
  disabled: { opacity: 0.4 },
  buttonText: { color: colors.text, fontSize: font.body, fontWeight: '600', textAlign: 'center' },
});
