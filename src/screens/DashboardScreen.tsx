import { GrimoireDivider } from '../ui/ornaments';
import { BackupReminderBanner } from './BackupReminder';
import React from 'react';
import { Text } from 'react-native';
import type { Preferences } from '../preferences';
import { widgetInfo } from '../widgets';
import { Card, styles } from '../ui/components';
import { WiltglassWidget } from './WiltglassWidget';
import { AgendaWidget } from './AgendaWidget';
import { LibraryWidget } from './LibraryWidget';

export function DashboardScreen({ prefs, openWiltglass, refreshKey = 0, lastBackup = null, openBackup }: { prefs: Preferences; openWiltglass: () => void; refreshKey?: number; lastBackup?: string | null; openBackup?: () => void }) {
  const visible = prefs.order.filter(id => !prefs.hidden.includes(id));
  return (
    <>
      <GrimoireDivider />
      {openBackup ? <BackupReminderBanner lastBackup={lastBackup} refreshKey={refreshKey} onBackup={openBackup} /> : null}
      {visible.map(id => id === 'wiltglass' ? <WiltglassWidget key={id} onOpen={openWiltglass} /> : id === 'agenda' ? <AgendaWidget key={id} refreshKey={refreshKey} /> : id === 'library' ? <LibraryWidget key={id} refreshKey={refreshKey} /> : (
        <Card key={id}>
          <Text style={styles.muted}>{widgetInfo[id].title}</Text>
          <Text style={styles.value}>{widgetInfo[id].value}</Text>
          <Text style={styles.muted}>{widgetInfo[id].detail}</Text>
        </Card>
      ))}
      {visible.length === 0 && (
        <Card><Text style={styles.text}>All widgets are hidden. Open Settings to show them again.</Text></Card>
      )}
    </>
  );
}
