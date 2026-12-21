import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { compatibilityWarnings, containsSummary, copy, openErrorMessage, replacesWiltglass, seedRestoreNote, stopInstrumentFirst, wiltglassResetAfterRestore } from '../backupCopy';
import { engine, instrumentActive, InstrumentPlayingError } from '../wiltglass/engine';
import { seed } from '../seed/seed';
import { clearSeedSession } from '../seed/session';
import type { Snapshot } from '../backupData';
import { openBackup, pickBackupFile, restoreIntoFreshDatabase, restoreSnapshot } from '../backupService';
import { Action, Card, styles, SectionHeading } from '../ui/components';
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
  const [blockedByInstrument, setBlockedByInstrument] = useState(false);
  const working = useRef(false); // synchronous double-tap guard for open/replace (C4 §6)

  const choose = async () => {
    setProblem('');
    setPass(''); setSnap(null); // a new file never reuses an earlier passphrase or result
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
    if (!file || working.current) return;
    working.current = true;
    setProblem('');
    setStage('checking');
    setBusy(true);
    try {
      const s = await openBackup(file, pass);
      setPass(''); // not kept in memory past decryption
      setSnap(s);
      setStage('confirm');
    } catch (e) {
      setProblem(openErrorMessage(e));
      setStage('pass');
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  const replace = async () => {
    if (!snap || working.current) return;
    // Restore never happens under a playing or paused instrument, and never starts one (C9 §7).
    // Checked here for the message and again in the service (fails closed, G13 #3).
    if (instrumentActive()) { setProblem(stopInstrumentFirst); setBlockedByInstrument(true); return; }
    working.current = true;
    // G22 #8: no Blighted Seed track keeps playing across a restore.
    clearSeedSession();
    await seed?.stopPlayback('stopped').catch(() => undefined);
    setProblem(''); setBlockedByInstrument(false);
    setStage('restoring');
    setBusy(true);
    try {
      const r = recovery ? await restoreIntoFreshDatabase(snap) : await restoreSnapshot(snap);
      setPass('');
      setStage(r === 'restored' ? 'done' : r === 'failed-unchanged' ? 'failed' : 'uncertain');
      if (r === 'restored') onRestored();
    } catch (e) {
      if (e instanceof InstrumentPlayingError) { setProblem(stopInstrumentFirst); setBlockedByInstrument(true); setStage('confirm'); }
      else setStage('uncertain');
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  if (stage === 'checking' || stage === 'restoring') {
    return <Card><Text accessibilityLiveRegion="polite" style={styles.text}>{stage === 'checking' ? copy.checking : copy.restoring}</Text></Card>;
  }
  if (stage === 'done' || stage === 'cancelled' || stage === 'failed' || stage === 'uncertain') {
    const [title, body] = {
      done: ['Restore complete', snap && snap.recordSchemaVersion < 4 ? `${copy.restored} ${wiltglassResetAfterRestore}` : copy.restored],
      cancelled: ['Restore cancelled', copy.cancelled],
      // In recovery the old data can't be read, so don't claim it is unchanged (C4 §1).
      failed: ['Restore not completed', recovery ? 'The restore could not be completed. Your unreadable data was kept aside and nothing was deleted.' : 'The restore could not be completed. Your existing records have not changed.'],
      uncertain: ['Restore needs attention', copy.uncertain],
    }[stage];
    return (
      <Card ornate>
        <SectionHeading>{title}</SectionHeading>
        <Text accessibilityLiveRegion="polite" style={styles.text}>{body}</Text>
        <View style={styles.actions}><Action label="Done" onPress={onClose} /></View>
      </Card>
    );
  }
  if (stage === 'confirm' && snap) {
    const created = new Date(snap.exportedAt).toLocaleString();
    const c = snap.counts;
    const contains = containsSummary(c, snap.recordSchemaVersion);
    const warnings = compatibilityWarnings(snap.recordSchemaVersion);
    return (
      <>
        <Card ornate>
          <SectionHeading>Backup ready to restore</SectionHeading>
          <Text style={styles.text}>{`Created: ${created}`}</Text>
          <Text style={styles.text}>{`Contains: ${contains}`}</Text>
          {warnings.map(w => <Text key={w} style={styles.text}>{w}</Text>)}
          {snap.recordSchemaVersion >= 4 ? <Text style={styles.muted}>{replacesWiltglass}</Text> : null}
          {snap.recordSchemaVersion >= 5 && snap.counts.seedItems > 0 ? <Text style={styles.muted}>{seedRestoreNote}</Text> : null}
        </Card>
        <Card>
          <SectionHeading plain>{recovery ? copy.recoveryTitle : copy.replaceTitle}</SectionHeading>
          <Text style={styles.muted}>{recovery ? copy.recoveryBody : copy.replaceBody}</Text>
          {problem ? <Text accessibilityRole="alert" style={styles.text}>{problem}</Text> : null}
          {blockedByInstrument ? <Action label="Stop the instrument" onPress={() => { try { engine?.stop(); } catch { /* reported by the next check */ } setBlockedByInstrument(instrumentActive()); setProblem(instrumentActive() ? stopInstrumentFirst : ''); }} /> : null}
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
      <SectionHeading plain>{stage === 'pass' ? 'Open encrypted backup' : 'Restore from backup'}</SectionHeading>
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
