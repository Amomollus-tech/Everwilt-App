import React from 'react';
import { Text, View } from 'react-native';
import { defaults, move, toggle, type Preferences } from '../preferences';
import { widgetInfo } from '../widgets';
import { Action, Card, styles } from '../ui/components';

export function SettingsScreen({ prefs, busy, storageLine, update }: { prefs: Preferences; busy: boolean; storageLine: string; update: (next: Preferences) => void }) {
  return (
    <>
      <Text style={styles.muted}>Edit your dashboard. Changes are stored on this device.</Text>
      {prefs.order.map((id, i) => {
        const title = widgetInfo[id].title;
        const hidden = prefs.hidden.includes(id);
        return (
          <Card key={id}>
            <Text style={styles.heading}>{title}{hidden ? ' (hidden)' : ''}</Text>
            <View style={styles.actions}>
              <Action label={hidden ? 'Show' : 'Hide'} a11yLabel={`${hidden ? 'Show' : 'Hide'} ${title}`} disabled={busy} onPress={() => update(toggle(prefs, id))} />
              <Action label="Move up" a11yLabel={`Move ${title} up`} disabled={busy || i === 0} onPress={() => update(move(prefs, id, -1))} />
              <Action label="Move down" a11yLabel={`Move ${title} down`} disabled={busy || i === prefs.order.length - 1} onPress={() => update(move(prefs, id, 1))} />
            </View>
          </Card>
        );
      })}
      <Action label="Restore default layout" disabled={busy} onPress={() => update(defaults())} />
      {storageLine ? <Text style={styles.text}>{storageLine}</Text> : null}
      <Text style={styles.muted}>Demonstration data only. Backups are not available yet, so do not enter real records. External integrations are not connected.</Text>
    </>
  );
}
