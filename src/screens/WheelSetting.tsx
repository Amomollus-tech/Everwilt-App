import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { loadWheelPrefs, saveWheelPrefs } from '../home/wheelPrefs';
import type { WheelPrefs } from '../home/wheelState';
import { getDatabase } from '../storage';
import { ChoiceChip, styles as ui } from '../ui/components';

const ROWS: ReadonlyArray<readonly [keyof WheelPrefs, string]> = [['sound', 'Wheel sounds'], ['buzz', 'Touch feedback'], ['nectar', 'Flowing nectar']];

/** The wheel home page's switches. They take effect the next time the Dashboard is shown. */
export function WheelSetting() {
  const [p, setP] = useState<WheelPrefs | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { void (async () => { try { setP(await loadWheelPrefs(await getDatabase())); } catch { setProblem('The wheel settings could not be read.'); } })(); }, []);
  if (!p) return problem ? <Text style={ui.muted}>{problem}</Text> : null;
  return (
    <>
      <View style={ui.actions}>
        {ROWS.map(([k, label]) => (
          <ChoiceChip key={k} label={`${label}: ${p[k] ? 'on' : 'off'}`} selected={p[k]}
            onPress={() => void (async () => {
              const next = { ...p, [k]: !p[k] };
              try { await saveWheelPrefs(await getDatabase(), next); setP(next); setProblem(''); } catch { setProblem('That could not be saved.'); }
            })()} />
        ))}
      </View>
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
    </>
  );
}
