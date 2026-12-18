import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { MIN_PASSPHRASE } from '../backupFormat';
import { copy, createErrorMessage, seedBackupNote } from '../backupCopy';
import { createBackup, saveBackup, type CreatedBackup } from '../backupService';
import { Action, Card, styles, SectionHeading } from '../ui/components';
import { PassphraseField } from '../ui/PassphraseField';

type Stage = 'form' | 'working' | 'saving' | 'saved' | 'saved-unrecorded' | 'notSaved' | 'unverified' | 'failed';

export function BackupScreen({ onClose, setBusy }: { onClose: () => void; setBusy: (b: boolean) => void }) {
  usePreventScreenCapture('backup');
  const [pass, setPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [problem, setProblem] = useState('');
  const [stage, setStage] = useState<Stage>('form');
  const [created, setCreated] = useState<CreatedBackup | null>(null);

  const save = async (c: CreatedBackup) => {
    setStage('saving');
    setBusy(true);
    try {
      const r = await saveBackup(c);
      setStage(r === 'cancelled' ? 'notSaved' : r);
    } catch {
      setStage('failed');
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setProblem('');
    if (pass !== confirm) { setProblem(copy.mismatch); return; }
    if ([...pass.normalize('NFC')].length < MIN_PASSPHRASE) { setProblem(copy.tooShort); return; }
    setStage('working');
    setBusy(true);
    try {
      const c = await createBackup(pass);
      setPass(''); setConfirm('');
      setCreated(c);
      setBusy(false);
      await save(c);
    } catch (e) {
      setBusy(false);
      setProblem(createErrorMessage(e));
      setStage('form');
    }
  };

  if (stage === 'working' || stage === 'saving') {
    return <Card><Text accessibilityLiveRegion="polite" style={styles.text}>{stage === 'working' ? copy.preparing : 'Saving encrypted backup…'}</Text></Card>;
  }
  if (stage !== 'form') {
    const savedOk = stage === 'saved' || stage === 'saved-unrecorded';
    const title = savedOk ? 'Backup saved' : stage === 'notSaved' ? 'Backup not saved' : 'Backup not confirmed';
    const body = stage === 'saved' ? copy.saved : stage === 'saved-unrecorded' ? `${copy.saved} ${copy.savedUnrecorded}` : stage === 'notSaved' ? copy.notSaved : stage === 'unverified' ? copy.unverified : copy.saveFailed;
    return (
      <Card ornate>
        <SectionHeading>{title}</SectionHeading>
        <Text accessibilityLiveRegion="polite" style={styles.text}>{body}</Text>
        {savedOk && created ? <Text style={styles.muted}>{`Preview diagnostic: encrypting took ${(created.kdfMs / 1000).toFixed(1)} s on this phone.`}</Text> : null}
        <View style={styles.actions}>
          {!savedOk && created ? <Action label="Choose location again" onPress={() => void save(created)} /> : null}
          <Action label="Done" onPress={onClose} />
        </View>
      </Card>
    );
  }
  return (
    <>
      <Card ornate>
        <SectionHeading>Create encrypted backup</SectionHeading>
        <Text style={styles.muted}>{copy.createStart}</Text>
        <Text style={styles.muted}>{copy.destination}</Text>
        <Text style={styles.muted}>{seedBackupNote}</Text>
      </Card>
      <Card>
        <PassphraseField label="Backup passphrase" value={pass} onChange={setPass} />
        <PassphraseField label="Confirm passphrase" value={confirm} onChange={setConfirm} onSubmit={() => void start()} />
        <Text style={styles.muted}>{copy.passHelper}</Text>
        {problem ? <Text accessibilityRole="alert" style={styles.text}>{problem}</Text> : null}
        <View style={styles.actions}>
          <Action label="Create backup" onPress={() => void start()} />
          <Action label="Cancel" onPress={onClose} />
        </View>
      </Card>
    </>
  );
}
