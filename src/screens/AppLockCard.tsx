import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import {
  changeLock, disableLock, enableLock, LOCK_TIMEOUTS, LockPassphraseError, lockStatus, LockWaitError, LockWrongError,
  MIN_LOCK_PASSPHRASE, setLockTimeout, type LockTimeout,
} from '../lock/lock';
import { formatWait, lockDeps } from '../lock/lockService';
import { getDatabase } from '../storage';
import { Action, Card, styles as ui, SectionHeading, ChoiceChip } from '../ui/components';
import { PassphraseField } from '../ui/PassphraseField';

const timeoutLabel = (t: LockTimeout) => (t === 0 ? 'Right away' : t === 60 ? 'After 1 minute' : `After ${t / 60} minutes`);

type Mode = 'idle' | 'enable' | 'change' | 'disable';

export function AppLockCard({ onChanged }: { onChanged: (enabled: boolean, timeoutS: LockTimeout) => void }) {
  const [status, setStatus] = useState<{ enabled: boolean; timeoutS: LockTimeout } | null>(null);
  const [mode, setMode] = useState<Mode>('idle');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    void (async () => { try { setStatus(await lockStatus(await getDatabase())); } catch { setProblem('Lock settings could not be read.'); } })();
  }, []);

  const reset = (m: Mode) => { setMode(m); setCurrent(''); setNext(''); setConfirm(''); setProblem(''); setDone(''); };

  const run = async (fn: () => Promise<void>, doneText: string) => {
    setBusy(true); setProblem('');
    try {
      await fn();
      const st = await lockStatus(await getDatabase());
      setStatus(st);
      onChanged(st.enabled, st.timeoutS);
      reset('idle');
      setDone(doneText);
    } catch (e) {
      setCurrent('');
      if (e instanceof LockPassphraseError) setProblem(e.message);
      else if (e instanceof LockWaitError) setProblem(`Too many wrong tries. Try again in ${formatWait(e.waitMs)}.`);
      else if (e instanceof LockWrongError) setProblem(e.waitMs > 0 ? `The current passphrase is not right. Try again in ${formatWait(e.waitMs)}.` : 'The current passphrase is not right.');
      else setProblem('That could not be saved. Nothing changed.');
    } finally {
      setBusy(false);
    }
  };

  if (!status) return <Card ornate><SectionHeading>App lock</SectionHeading>{problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : <Text style={ui.muted}>Loading…</Text>}</Card>;

  return (
    <Card ornate>
      <SectionHeading>App lock</SectionHeading>
      <Text style={ui.text}>{status.enabled ? `On · locks ${timeoutLabel(status.timeoutS).toLowerCase()} in the background` : 'Off'}</Text>
      <Text style={ui.muted}>Asks for a passphrase when you open Everwilt. While it is on, the app is hidden in the recent-apps view and screenshots are blocked. There is no reset: if you forget it, the only way back in is restoring a backup, which replaces what is in the app.</Text>
      {done ? <Text accessibilityLiveRegion="polite" style={ui.text}>{done}</Text> : null}

      {mode === 'idle' && !status.enabled ? <Action label="Turn on app lock" disabled={busy} onPress={() => reset('enable')} /> : null}
      {mode === 'idle' && status.enabled ? (
        <>
          <Text style={ui.muted}>Lock again after leaving the app</Text>
          <View style={ui.actions}>
            {LOCK_TIMEOUTS.map(t => (
              <ChoiceChip key={t} label={timeoutLabel(t)} selected={status.timeoutS === t} a11yLabel={`${timeoutLabel(t)}${status.timeoutS === t ? ', selected' : ''}`} disabled={busy}
                onPress={() => void run(async () => setLockTimeout(await getDatabase(), t), 'Saved.')} />
            ))}
          </View>
          <View style={ui.actions}>
            <Action label="Change passphrase" disabled={busy} onPress={() => reset('change')} />
            <Action label="Turn off app lock" disabled={busy} onPress={() => reset('disable')} />
          </View>
        </>
      ) : null}

      {mode !== 'idle' && mode !== 'enable' ? <PassphraseField label="Current app passphrase" value={current} onChange={setCurrent} editable={!busy} /> : null}
      {mode === 'enable' || mode === 'change' ? (
        <>
          <Text style={ui.muted}>{`At least ${MIN_LOCK_PASSPHRASE} characters. Use something different from your backup passphrase.`}</Text>
          <PassphraseField label="New app passphrase" value={next} onChange={setNext} editable={!busy} />
          <PassphraseField label="Enter it again" value={confirm} onChange={setConfirm} editable={!busy} />
        </>
      ) : null}
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
      {mode !== 'idle' ? (
        <View style={ui.actions}>
          {mode === 'enable' ? <Action label={busy ? 'Saving…' : 'Turn on'} a11yLabel="Confirm turn on app lock" disabled={busy} onPress={() => void run(async () => enableLock(await getDatabase(), next, confirm, lockDeps), 'App lock is on.')} /> : null}
          {mode === 'change' ? <Action label={busy ? 'Saving…' : 'Save new passphrase'} disabled={busy || !current} onPress={() => void run(async () => changeLock(await getDatabase(), current, next, confirm, Date.now(), lockDeps), 'Passphrase changed.')} /> : null}
          {mode === 'disable' ? <Action label={busy ? 'Checking…' : 'Turn off'} a11yLabel="Confirm turn off app lock" disabled={busy || !current} onPress={() => void run(async () => disableLock(await getDatabase(), current, Date.now(), lockDeps), 'App lock is off.')} /> : null}
          <Action label="Cancel" disabled={busy} onPress={() => reset('idle')} />
        </View>
      ) : null}
    </Card>
  );
}
