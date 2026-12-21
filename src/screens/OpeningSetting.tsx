import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { loadOpeningMode, OPENING_MODES, saveOpeningMode, type OpeningMode } from '../openingMode';
import { getDatabase } from '../storage';
import { ChoiceChip, styles as ui } from '../ui/components';

const LABEL: Record<OpeningMode, string> = { follow: 'Follow phone', always: 'Always', off: 'Off' };
const HELP: Record<OpeningMode, string> = {
  follow: 'Plays when Everwilt starts, unless your phone has animations turned off.',
  always: 'Plays when Everwilt starts, even if your phone has animations turned off. Tap to skip.',
  off: 'Everwilt opens straight to your dashboard.',
};

/** Owner setting (2026-12-21): Follow phone / Always / Off. Takes effect the next time Everwilt starts. */
export function OpeningSetting() {
  const [m, setM] = useState<OpeningMode | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { void (async () => { try { setM(await loadOpeningMode(await getDatabase())); } catch { setProblem('The book opening setting could not be read.'); } })(); }, []);
  if (!m) return problem ? <Text style={ui.muted}>{problem}</Text> : null;
  return (
    <>
      <View style={ui.actions}>
        {OPENING_MODES.map(k => (
          <ChoiceChip key={k} label={LABEL[k]} selected={m === k} a11yLabel={`Book opening ${LABEL[k].toLowerCase()}`}
            onPress={() => void (async () => {
              try { await saveOpeningMode(await getDatabase(), k); setM(k); setProblem(''); } catch { setProblem('That could not be saved.'); }
            })()} />
        ))}
      </View>
      <Text style={ui.muted}>{`${HELP[m]} Takes effect the next time Everwilt starts.`}</Text>
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
    </>
  );
}
