import React, { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, font, minTouch, radius, space } from '../theme';

/** Masked by default; reveal is explicit and per field. No autofill or auto-copy. */
export function PassphraseField({ label, value, onChange, editable = true, onSubmit }: { label: string; value: string; onChange: (v: string) => void; editable?: boolean; onSubmit?: () => void }) {
  const [shown, setShown] = useState(false);
  // Re-mask whenever the app leaves the screen (C4 §1).
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s !== 'active') setShown(false); });
    return () => sub.remove();
  }, []);
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChange}
          editable={editable}
          secureTextEntry={!shown}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          importantForAutofill="no"
          contextMenuHidden={false}
          onSubmitEditing={onSubmit}
          style={styles.input}
          placeholderTextColor={colors.placeholder}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${shown ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          onPress={() => setShown(s => !s)}
          style={styles.toggle}
        >
          <Text style={styles.toggleText}>{shown ? 'Hide' : 'Show'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.xxs },
  label: { color: colors.text, ...font.button },
  row: { flexDirection: 'row', gap: space.xs, alignItems: 'stretch' },
  input: { flex: 1, minHeight: minTouch, color: colors.text, ...font.body, borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm, paddingHorizontal: space.sm, backgroundColor: colors.field },
  toggle: { minHeight: minTouch, minWidth: 64, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm },
  toggleText: { color: colors.text, ...font.button },
});
