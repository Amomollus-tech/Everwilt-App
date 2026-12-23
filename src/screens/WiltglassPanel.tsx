import React, { type ReactNode } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, font, radius, space } from '../theme';
import { Action, styles as ui } from '../ui/components';

/** A leaf of the folio slid up over the instrument: what the control does, then the control itself. */
export function WiltglassPanel({ title, about, onClose, seeThrough = false, children }: { title: string; about: string; onClose: () => void; /** Leaves the instrument undimmed, to adjust it by eye. */ seeThrough?: boolean; children: ReactNode }) {
  return (
    <KeyboardAvoidingView behavior="padding" style={StyleSheet.absoluteFill}>
      <View style={s.fill} accessibilityViewIsModal>
        <Pressable accessible={false} importantForAccessibility="no" onPress={onClose} style={[s.backdrop, seeThrough && s.clear]} />
        <View style={s.sheet}>
          <View style={s.head}>
            <Text accessibilityRole="header" style={s.title}>{title}</Text>
            <Action label="Done" a11yLabel={`Close ${title}`} onPress={onClose} />
          </View>
          <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
            <Text style={ui.muted}>{about}</Text>
            {children}
          </ScrollView>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(12,0,4,0.6)' },
  clear: { backgroundColor: 'transparent' },
  sheet: { maxHeight: '74%', backgroundColor: colors.panel, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, borderWidth: 2, borderBottomWidth: 0, borderColor: '#B98242' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xs, borderBottomWidth: 1, borderColor: colors.border },
  title: { flex: 1, color: colors.text, ...font.section, fontFamily: 'CrimsonText-Italic', fontWeight: '400', fontSize: 28, lineHeight: 34 },
  body: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xl, gap: space.sm },
});
