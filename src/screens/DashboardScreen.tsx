import React from 'react';
import { Text } from 'react-native';
import type { Preferences } from '../preferences';
import { widgetInfo } from '../widgets';
import { Card, styles } from '../ui/components';
import { WiltglassWidget } from './WiltglassWidget';

export function DashboardScreen({ prefs, openWiltglass }: { prefs: Preferences; openWiltglass: () => void }) {
  const visible = prefs.order.filter(id => !prefs.hidden.includes(id));
  return (
    <>
      {visible.map(id => id === 'wiltglass' ? <WiltglassWidget key={id} onOpen={openWiltglass} /> : (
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
