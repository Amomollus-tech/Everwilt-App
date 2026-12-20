import React, { useEffect, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { LockWaitError, LockWrongError, verifyLock } from '../lock/lock';
import { formatWait, lockDeps } from '../lock/lockService';
import { getDatabase } from '../storage';
import { Action, Card, styles as ui, SectionHeading } from '../ui/components';
import { PassphraseField } from '../ui/PassphraseField';
import { useOrnamentsVisible } from '../ui/ornaments';

/** Monotonic: changing the device clock can't shorten a wait shown on this screen (G12 #2). */
const mono = () => globalThis.performance?.now?.() ?? Date.now();

/** ChatGPT C13 clasped-grimoire emblem: decorative only, dropped when there's no room. */
function LockEmblem() {
  if (!useOrnamentsVisible()) return null;
  return <View style={{ alignItems: 'center' }}><Image source={require('../../assets/everwilt/lock/clasped-grimoire.png')} style={{ width: 120, height: 120 }} accessible={false} importantForAccessibility="no" fadeDuration={0} /></View>;
}

/** Shown instead of the whole app while locked. Nothing behind it is rendered. */
export function LockScreen({ onUnlocked, onForgot }: { onUnlocked: () => void; onForgot: () => void }) {
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [waitUntil, setWaitUntil] = useState(0);
  const [, setTick] = useState(0);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (waitUntil <= mono()) return;
    const id = setInterval(() => { setTick(t => t + 1); if (mono() >= waitUntil) clearInterval(id); }, 1000);
    return () => clearInterval(id);
  }, [waitUntil]);

  const remaining = Math.max(0, waitUntil - mono());

  const unlock = async () => {
    if (busy || !pass || remaining > 0) return;
    setBusy(true); setMessage('');
    try {
      await verifyLock(await getDatabase(), pass, Date.now(), lockDeps);
      if (!alive.current) return;
      setPass('');
      onUnlocked();
    } catch (e) {
      if (!alive.current) return;
      setPass('');
      if (e instanceof LockWaitError || (e instanceof LockWrongError && e.waitMs > 0)) {
        setWaitUntil(mono() + e.waitMs);
        setMessage(e instanceof LockWaitError ? 'Too many wrong tries.' : 'That passphrase is not right.');
      } else if (e instanceof LockWrongError) {
        setMessage('That passphrase is not right.');
      } else {
        setMessage('Could not check the passphrase. Try again.');
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <Card ornate>
      <LockEmblem />
      <SectionHeading>Everwilt is locked</SectionHeading>
      <PassphraseField label="App passphrase" value={pass} onChange={setPass} editable={!busy} onSubmit={() => void unlock()} />
      {message ? <Text accessibilityRole="alert" style={ui.text}>{message}</Text> : null}
      {remaining > 0 ? <Text accessibilityLiveRegion="polite" style={ui.muted}>{`You can try again in ${formatWait(remaining)}.`}</Text> : null}
      <Action label={busy ? 'Checking…' : 'Unlock'} disabled={busy || !pass || remaining > 0} onPress={() => void unlock()} />
      <Action label="Forgot passphrase?" onPress={onForgot} />
    </Card>
  );
}

/** No reset service: the only way past a forgotten lock is replacing the data with a backup. */
export function ForgotLock({ onRestore, onBack }: { onRestore: () => void; onBack: () => void }) {
  return (
    <Card>
      <SectionHeading plain>Forgot the app passphrase?</SectionHeading>
      <Text style={ui.text}>There is no way to reset it or look it up.</Text>
      <Text style={ui.muted}>If you have a backup file and its backup passphrase, you can restore it. That replaces everything currently in the app with the backup and turns the lock off. Anything added since that backup is lost.</Text>
      <Action label="Restore from a backup" onPress={onRestore} />
      <Action label="Back" onPress={onBack} />
    </Card>
  );
}
