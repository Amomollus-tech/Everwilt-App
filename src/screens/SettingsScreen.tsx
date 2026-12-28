import { ReminderSetting } from './BackupReminder';
import type { LockTimeout } from '../lock/lock';
import { AppLockCard } from './AppLockCard';
import React from 'react';
import { Text, View } from 'react-native';
import { defaults, move, toggle, type Preferences } from '../preferences';
import { widgetInfo } from '../widgets';
import { copy } from '../backupCopy';
import { openingResult } from './OpeningSequence';
import { OpeningSetting } from './OpeningSetting';
import { WheelSetting } from './WheelSetting';
import { Action, Card, styles, SectionHeading } from '../ui/components';

export function SettingsScreen({ prefs, busy, storageLine, lastBackup, update, openBackup, openRestore, lockChanged }: { prefs: Preferences; busy: boolean; storageLine: string; lastBackup: string | null; update: (next: Preferences) => void; openBackup: () => void; openRestore: () => void; lockChanged: (enabled: boolean, timeoutS: LockTimeout) => void }) {
  return (
    <>
      <Text style={styles.muted}>Edit your dashboard. Changes are stored on this device.</Text>
      {prefs.order.map((id, i) => {
        const title = widgetInfo[id].title;
        const hidden = prefs.hidden.includes(id);
        return (
          <Card key={id}>
            <SectionHeading plain>{title}{hidden ? ' (hidden)' : ''}</SectionHeading>
            <View style={styles.actions}>
              <Action label={hidden ? 'Show' : 'Hide'} a11yLabel={`${hidden ? 'Show' : 'Hide'} ${title}`} disabled={busy} onPress={() => update(toggle(prefs, id))} />
              <Action label="Move up" a11yLabel={`Move ${title} up`} disabled={busy || i === 0} onPress={() => update(move(prefs, id, -1))} />
              <Action label="Move down" a11yLabel={`Move ${title} down`} disabled={busy || i === prefs.order.length - 1} onPress={() => update(move(prefs, id, 1))} />
            </View>
          </Card>
        );
      })}
      <Action label="Restore default layout" disabled={busy} onPress={() => update(defaults())} />
      <Card ornate>
        <SectionHeading>{copy.title}</SectionHeading>
        {storageLine ? <Text style={styles.text}>{storageLine}</Text> : null}
        <Text style={styles.muted}>{copy.explain}</Text>
        <Text style={styles.text}>{lastBackup ? `Last successful backup: ${new Date(lastBackup).toLocaleString()}` : copy.noBackup}</Text>
        <Text style={styles.muted}>{copy.helper}</Text>
        <View style={styles.actions}>
          <Action label="Create encrypted backup" disabled={busy} onPress={openBackup} />
          <Action label="Restore from backup" disabled={busy} onPress={openRestore} />
        </View>
        <ReminderSetting />
      </Card>
      <AppLockCard onChanged={lockChanged} />
      <Card>
        <SectionHeading plain>Wheel home page</SectionHeading>
        <WheelSetting />
      </Card>
      <Card>
        <SectionHeading plain>Book opening</SectionHeading>
        <OpeningSetting />
      </Card>
      <Card>
        <SectionHeading plain>Test notes</SectionHeading>
        <Text style={styles.text}>{`Book opening: ${openingResult()}`}</Text>
      </Card>
      <Text style={styles.muted}>Preview build: demonstration data only. External integrations are not connected.</Text>
    </>
  );
}
