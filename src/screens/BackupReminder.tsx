import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { firstUse, loadReminder, REMINDER_INTERVALS, reminderDue, saveReminder, snooze, type ReminderDue, type ReminderInterval, type ReminderSettings } from '../backupReminder';
import { getDatabase } from '../storage';
import { Action, Card, styles as ui, SectionHeading, ChoiceChip } from '../ui/components';

/** Dashboard banner; renders nothing unless a reminder is due. */
export function BackupReminderBanner({ lastBackup, refreshKey, onBackup }: { lastBackup: string | null; refreshKey: number; onBackup: () => void }) {
  const [due, setDue] = useState<ReminderDue | null>(null);
  const [settings, setSettings] = useState<ReminderSettings | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const db = await getDatabase();
        const s = await loadReminder(db);
        const since = await firstUse(db, new Date().toISOString());
        if (live) { setSettings(s); setDue(reminderDue(s, lastBackup, since, Date.now())); }
      } catch { /* a reminder must never break the dashboard */ }
    })();
    return () => { live = false; };
  }, [lastBackup, refreshKey]);

  if (!due || !settings) return null;
  const text = due.kind === 'never' ? "You haven't made a backup yet." : `Your last backup was ${due.days} days ago.`;
  return (
    <Card ornate>
      <SectionHeading>Backup reminder</SectionHeading>
      <Text style={ui.text}>{text}</Text>
      <Text style={ui.muted}>A backup is the only way to get your records back if this phone is lost or reset.</Text>
      <View style={ui.actions}>
        <Action label="Back up now" onPress={onBackup} />
        <Action label="Not now" a11yLabel="Hide backup reminder for now" onPress={() => void (async () => {
          const next = snooze(settings, Date.now());
          setDue(null);
          try { await saveReminder(await getDatabase(), next); } catch { /* hidden for this session anyway */ }
        })()} />
      </View>
    </Card>
  );
}

const label = (d: ReminderInterval) => (d === 0 ? 'Off' : d === 7 ? 'Weekly' : d === 14 ? 'Every 2 weeks' : 'Monthly');

/** Settings control inside Data & backups. */
export function ReminderSetting() {
  const [s, setS] = useState<ReminderSettings | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { void (async () => { try { setS(await loadReminder(await getDatabase())); } catch { setProblem('Reminder setting could not be read.'); } })(); }, []);
  if (!s) return problem ? <Text style={ui.muted}>{problem}</Text> : null;
  return (
    <>
      <Text style={ui.muted}>Backup reminder on the dashboard</Text>
      <View style={ui.actions}>
        {REMINDER_INTERVALS.map(d => (
          <ChoiceChip key={d} label={label(d)} selected={s.intervalDays === d} a11yLabel={`Backup reminder ${label(d).toLowerCase()}${s.intervalDays === d ? ', selected' : ''}`}
            onPress={() => void (async () => {
              const next = { intervalDays: d, snoozedUntil: null };
              try { await saveReminder(await getDatabase(), next); setS(next); setProblem(''); } catch { setProblem('That could not be saved.'); }
            })()} />
        ))}
      </View>
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
    </>
  );
}
