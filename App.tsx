import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { onBack, tabLabel, tabs, homeTab, type TabId } from './src/navigation';
import { defaults, type Preferences } from './src/preferences';
import { CorruptPreferencesError } from './src/preferencesStore';
import { UnsupportedSchemaError } from './src/schema';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { PlaceholderScreen } from './src/screens/PlaceholderScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { loadPreferences, savePreferences, storageStatus } from './src/storage';
import { lastBackupAt } from './src/backupService';
import { BackupScreen } from './src/screens/BackupScreen';
import { CalendarScreen } from './src/screens/CalendarScreen';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { RestoreScreen } from './src/screens/RestoreScreen';
import { WiltglassScreen } from './src/screens/WiltglassScreen';
import { EncryptedDatabaseUnreadableError, EncryptionUnavailableError, MissingDatabaseKeyError } from './src/storageErrors';
import { RecoveryConflictError, RecoveryInProgressError } from './src/recovery';
import { colors, font, minTouch, navMinHeight, space } from './src/theme';
import { Action, Card, styles as ui } from './src/ui/components';

function Screen() {
  const [tab, setTab] = useState<TabId>(homeTab);
  const [tabVisits, setTabVisits] = useState(0);
  useEffect(() => { setTabVisits(v => v + 1); }, [tab]);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [error, setError] = useState('');
  const [corrupt, setCorrupt] = useState(false);
  const [storageLine, setStorageLine] = useState('');
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [recoverable, setRecoverable] = useState(false);
  const [sub, setSub] = useState<null | 'backup' | 'restore' | 'recovery' | 'wiltglass'>(null);
  const subBusy = useRef(false);
  const setSubBusy = (b: boolean) => { subBusy.current = b; };
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);

  const load = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setCorrupt(false); setRecoverable(false);
    try {
      const p = await loadPreferences();
      const st = await storageStatus();
      const lb = await lastBackupAt();
      if (alive.current) { setPrefs(p); setLastBackup(lb); setStorageLine(`Storage: encrypted on this device (SQLCipher ${st.cipherVersion}; verified unreadable without key)`); }
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof CorruptPreferencesError) {
        setCorrupt(true);
        setError('Your saved dashboard layout could not be read. It has not been changed. You can retry, or reset the layout to defaults.');
      } else if (e instanceof MissingDatabaseKeyError) {
        setRecoverable(true);
        setError('Your data is encrypted, but this device no longer has the key needed to open it. If you have a backup file and its passphrase, you can restore it. Nothing has been deleted.');
      } else if (e instanceof EncryptedDatabaseUnreadableError) {
        setRecoverable(true);
        setError('Your encrypted data could not be opened. Try again, or restore from a backup. Nothing has been deleted.');
      } else if (e instanceof RecoveryInProgressError) {
        setRecoverable(true);
        setError('A restore was interrupted before it finished. Restore from your backup again to finish. Your old data has been kept aside; nothing has been deleted.');
      } else if (e instanceof RecoveryConflictError) {
        setError('A previous restore left files Everwilt cannot safely sort out on its own. Nothing has been deleted. Do not clear app data; keep this build installed until this is fixed.');
      } else if (e instanceof EncryptionUnavailableError) {
        setError('This build cannot encrypt data, so nothing was stored. Install an official build.');
      } else if (e instanceof UnsupportedSchemaError) {
        setError('This data was saved by a newer version of Everwilt. Install the newer version; nothing was changed.');
      } else {
        setError('Unable to load settings. Existing data was not reset. Retry.');
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const update = async (next: Preferences) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await savePreferences(next);
      if (alive.current) { setPrefs(next); setCorrupt(false); }
    } catch {
      if (alive.current) setError('Settings could not be saved. Try again.');
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sub) {
        if (!subBusy.current) setSub(null);
        return true;
      }
      const r = onBack(tab);
      if (r.handled) setTab(r.next);
      return r.handled;
    });
    return () => handler.remove();
  }, [tab, sub]);

  const needsPrefs = tab === 'dashboard' || tab === 'settings';
  const closeSub = () => { if (!subBusy.current) setSub(null); };
  let body: React.ReactNode;
  if (sub === 'wiltglass') body = <WiltglassScreen onClose={closeSub} />;
  else if (sub === 'backup') body = <BackupScreen onClose={() => { closeSub(); void load(); }} setBusy={setSubBusy} />;
  else if (sub === 'restore' || sub === 'recovery') body = <RestoreScreen recovery={sub === 'recovery'} onClose={closeSub} onRestored={() => { setSubBusy(false); void load(); }} onBackupFirst={() => setSub('backup')} setBusy={setSubBusy} />;
  else if (tab === 'calendar') body = <CalendarScreen />;
  else if (tab === 'library') body = <LibraryScreen />;
  else if (!prefs) body = <View>{busy && <ActivityIndicator accessibilityLabel="Loading settings" color={colors.accent} />}</View>;
  else if (tab === 'dashboard') body = <DashboardScreen prefs={prefs} openWiltglass={() => setSub('wiltglass')} refreshKey={tabVisits} />;
  else body = <SettingsScreen prefs={prefs} busy={busy} storageLine={storageLine} lastBackup={lastBackup} update={next => void update(next)} openBackup={() => setSub('backup')} openRestore={() => setSub('restore')} />;

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.eyebrow}>EVERWILT · PREVIEW</Text>
        <Text accessibilityRole="header" style={styles.heading}>{sub === 'wiltglass' ? 'Wiltglass' : sub ? 'Data & backups' : tabLabel(tab)}</Text>
        <Text style={ui.muted}>Demonstration data only</Text>
      </View>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        {error && needsPrefs && !sub ? (
          <Card>
            <Text accessibilityRole="alert" style={ui.text}>{error}</Text>
            <View style={ui.actions}>
              <Action label="Retry loading" disabled={busy} onPress={() => void load()} />
              {corrupt && <Action label="Reset layout" a11yLabel="Reset dashboard layout to defaults" disabled={busy} onPress={() => void update(defaults())} />}
              {recoverable && <Action label="Restore from backup" disabled={busy} onPress={() => { setTab('settings'); setSub('recovery'); }} />}
            </View>
          </Card>
        ) : null}
        {body}
      </ScrollView>
      <View accessibilityRole="tablist" style={styles.nav}>
        {tabs.map(t => (
          <Pressable
            key={t.id}
            accessibilityRole="tab"
            accessibilityLabel={t.label}
            accessibilityState={{ selected: tab === t.id }}
            onPress={() => { if (subBusy.current) return; setSub(null); setTab(t.id); }}
            style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
          >
            <View style={[styles.indicator, tab === t.id && styles.indicatorOn]} />
            <Text style={[styles.tabText, tab === t.id && styles.tabTextSelected]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  return <SafeAreaProvider><Screen /></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs, gap: space.xxs },
  eyebrow: { color: colors.accent, ...font.eyebrow },
  heading: { color: colors.text, ...font.title },
  scroll: { flex: 1 },
  content: { padding: space.lg, gap: space.sm, paddingBottom: space.xl },
  nav: { flexDirection: 'row', minHeight: navMinHeight, borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.panel },
  tab: { flex: 1, minHeight: Math.max(minTouch, navMinHeight), alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xxs, paddingVertical: space.xs },
  tabPressed: { backgroundColor: colors.elevated },
  // Selected state is shown by a gold bar and heavier, brighter label, not colour alone.
  indicator: { position: 'absolute', top: 0, left: space.sm, right: space.sm, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: 'transparent' },
  indicatorOn: { backgroundColor: colors.accent },
  tabText: { color: colors.muted, ...font.nav, textAlign: 'center' },
  tabTextSelected: { color: colors.text, fontWeight: '800' },
});
