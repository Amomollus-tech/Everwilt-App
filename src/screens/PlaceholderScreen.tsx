import React from 'react';
import { Text } from 'react-native';
import { Card, styles } from '../ui/components';

export function PlaceholderScreen({ title, plan }: { title: string; plan: string }) {
  return (
    <Card>
      <Text style={styles.text}>{title} is not built yet</Text>
      <Text style={styles.muted}>{plan}</Text>
    </Card>
  );
}
