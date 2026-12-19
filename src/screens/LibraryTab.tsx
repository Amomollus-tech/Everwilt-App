import React, { useState } from 'react';
import { View } from 'react-native';
import { ChoiceChip, styles as ui } from '../ui/components';
import { LibraryScreen } from './LibraryScreen';
import { SeedLibraryScreen } from './SeedLibraryScreen';

/** The Library tab holds the reference library and Blighted Seed (C11 D-SEED-9: a Library sub-screen, no new tab). */
/** Remembered for the app session, so leaving the tab doesn't reset it. */
let lastPart: 'reference' | 'seed' = 'reference';

export function LibraryTab() {
  const [part, setPartState] = useState<'reference' | 'seed'>(lastPart);
  const setPart = (p: 'reference' | 'seed') => { lastPart = p; setPartState(p); };
  return (
    <>
      <View style={ui.actions} accessibilityRole="tablist">
        <ChoiceChip label="Reference" a11yLabel="Reference library" selected={part === 'reference'} onPress={() => setPart('reference')} />
        <ChoiceChip label="Blighted Seed" a11yLabel="Blighted Seed media" selected={part === 'seed'} onPress={() => setPart('seed')} />
      </View>
      {part === 'reference' ? <LibraryScreen /> : <SeedLibraryScreen />}
    </>
  );
}
