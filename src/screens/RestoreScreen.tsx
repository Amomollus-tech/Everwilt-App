import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { copy, openErrorMessage } from '../backupCopy';
import type { Snapshot } from '../backupData';
import { openBackup, pickBackupFile, restoreIntoFreshDatabase, restoreSnapshot } from '../backupService';
import { Action, Card, styles } from '../ui/components';
import { PassphraseField } from '../ui/PassphraseField';

type Stage = 'intro' | 'pass' | 'checking' | 'confirm' | 'restoring' | 'done' | 'cancelled' | 'failed' | 'uncertain';

export function RestoreScreen({ recovery, onClose, onRestored, onBackupFirst, setBusy }: {
  recovery: boolean;
  onClose: () => void;
  onRestored: () => void;
  onBackupFirst?: () => void;
  setBusy: (b: boolean) => void;
}) {
  usePreventScreenCapture('restore');
  const [stage, setStage] = useState<Stage>('intro');
  const [file, setFile] = useState<Uint8Array | null>(null);
  const [pass, setPass] = useState('');
  const [problem, setProblem] = useState('');
  const [snap, setSnap] = useState<Snapshot | null>(null);

  const choose = async () => {
    setProblem('');
    try {
      const bytes = await pickBackupFile();
      if (!bytes) { setProblem(copy.noFile); return; }
      setFile(bytes);
      setStage('pass');
    } catch (e) {
      setProblem(openErrorMessage(e));
    }
  };

  const open = async () => {
    if (!file) return;
    setProblem('');
    setStage('checking');
    setBusy(true);
    try {
      const s = await openBackup(file, pass);
      setSnap(s);
      setStage('confirm');
    } catch (e) {
      setProblem(openErrorMessage(e));
      setStage('pass');
    } finally {
      setBusy(false);
    }
  };

  const replace = async () => {
    if (!snap) return;
    setStage('restoring');
    setBusy(true);
    try {
      const r = recovery ? await restoreIntoFreshDatabase(snap) : await restoreSnapshot(snap);
      setPass('');
      setStage(r === 'restored' ? 'done' : r === 'failed-unchanged' ? 'failed' : 'uncertain');
      if (r === 'restored') onRestored();
    } catch {
      setStage('uncertain');
    } finally {
      setBusy(false);
    }
  };

  if (stage === 'checking' || stage === 'restoring') {
    return <Card><Text accessibilityLiveRegion="polite" style={styles.text}>{stage === 'checking' ? copy.checking : copy.restoring}</Text></Card>;
  }
  if (stage === 'done' || stage === 'cancelled' || stage === 'failed' || stage === 'uncertain') {
    const [title, body] = {
      done: ['Restore complete', copy.restored],
      cancelled: ['Restore cancelled', copy.cancelled],
      failed: ['Restore not completed', 'The restore could not be completed. Your existing records have not changed.'],
      uncertain: ['Restore needs attention', copy.uncertain],
    }[stage];
    return (
      <Card>
        <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
        <Text accessibilityLiveRegion="polite" style={styles.text}>{body}</Text>
        <View style={styles.actions}><Action label="Done" onPress={onClose} /></View>
      </Card>
    );
  }
  if (stage === 'confirm' && snap) {
    const created = new Date(snap.exportedAt).toLocaleString();
    const c = snap.counts;
    const parts = [c.preferences ? 'dashboard layout' : null, `${c.calendarEvents} calendar event${c.calendarEvents === 1 ? '' : 's'}`, `${c.libraryEntries} library entr${c.libraryEntries === 1 ? 'y' : 'ies'}`, `${c.libraryTags} tag${c.libraryTags === 1 ? '' : 's'}`].filter(Boolean);
    const contains = parts.join(', ');
    const older = snap.recordSchemaVersion < 3 ? 'This backup was made before the Library was added. Restoring it will replace your current library with an empty library.' : null;
    return (
      <>
        <Card>
          <Text accessibilityRole="header" style={styles.heading}>Backup ready to restore</Text>
          <Text style={styles.text}>{`Created: ${created}`}</Text>
          <Text style={styles.text}>{`Contains: ${contains}`}</Text>
          {older ? <Text style={styles.text}>{older}</Text> : null}
        </Card>
        <Card>
          <Text accessibilityRole="header" style={styles.heading}>{recovery ? copy.recoveryTitle : copy.replaceTitle}</Text>
          <Text style={styles.muted}>{recovery ? copy.recoveryBody : copy.replaceBody}</Text>
          <View style={styles.actions}>
            {!recovery && onBackupFirst ? <Action label="Back up current data" onPress={onBackupFirst} /> : null}
            <Action label="Replace records" onPress={() => void replace()} />
            <Action label="Cancel" onPress={() => setStage('cancelled')} />
          </View>
        </Card>
      </>
    );
  }
  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>{stage === 'pass' ? 'Open encrypted backup' : 'Restore from backup'}</Text>
      <Text style={styles.muted}>{stage === 'pass' ? copy.enterPass : copy.restoreIntro}</Text>
      {recovery && stage === 'intro' ? <Text style={styles.muted}>{copy.newPhone}</Text> : null}
      {stage === 'pass' ? <PassphraseField label="Backup passphrase" value={pass} onChange={setPass} onSubmit={() => void open()} /> : null}
      {problem ? <Text accessibilityRole="alert" style={styles.text}>{problem}</Text> : null}
      <View style={styles.actions}>
        {stage === 'pass' ? <Action label="Open backup" disabled={!pass} onPress={() => void open()} /> : null}
        <Action label={stage === 'pass' ? 'Choose another file' : 'Choose backup'} onPress={() => void choose()} />
        <Action label="Cancel" onPress={onClose} />
      </View>
    </Card>
  );
}
