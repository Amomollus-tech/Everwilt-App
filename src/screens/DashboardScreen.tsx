import React from 'react';
import { Text } from 'react-native';
import type { Preferences } from '../preferences';
import { widgetInfo } from '../widgets';
import { Card, styles } from '../ui/components';

export function DashboardScreen({ prefs }: { prefs: Preferences }) {
  const visible = prefs.order.filter(id => !prefs.hidden.includes(id));
  return (
    <>
      {visible.map(id => (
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
