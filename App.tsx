import { Ornament, useOrnamentsVisible } from './src/ui/ornaments';
import { Page } from './src/ui/Page';
import { seed } from './src/seed/seed';
import { engine } from './src/wiltglass/engine';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Image, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import * as ScreenCapture from 'expo-screen-capture';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { onBack, tabLabel, tabs, homeTab, type TabId } from './src/navigation';
import { defaults, type Preferences } from './src/preferences';
import { CorruptPreferencesError } from './src/preferencesStore';
import { UnsupportedSchemaError } from './src/schema';
import { closeWheelPage, hasWheel, WheelHome } from './src/home/WheelHome';
import { BackupReminderBanner } from './src/screens/BackupReminder';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { PlaceholderScreen } from './src/screens/PlaceholderScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { loadPreferences, savePreferences, storageStatus } from './src/storage';
import { lastBackupAt } from './src/backupService';
import { BackupScreen } from './src/screens/BackupScreen';
import { CalendarScreen } from './src/screens/CalendarScreen';
import { LibraryTab } from './src/screens/LibraryTab';
import { RestoreScreen } from './src/screens/RestoreScreen';
import { WILTGLASS_BACKDROP, WiltglassScreen } from './src/screens/WiltglassScreen';
import { EncryptedDatabaseUnreadableError, EncryptionUnavailableError, MissingDatabaseKeyError } from './src/storageErrors';
import { RecoveryConflictError, RecoveryInProgressError } from './src/recovery';
import { clearLockAfterRestore, DEFAULT_TIMEOUT, lockStatus, shouldRelock, type LockTimeout } from './src/lock/lock';
import { ForgotLock, LockScreen } from './src/screens/LockScreen';
import { OpeningSequence, shouldPlayOpening } from './src/screens/OpeningSequence';
import { loadOpeningMode, type OpeningMode } from './src/openingMode';
import { clearSeedSession } from './src/seed/session';
import { getDatabase } from './src/storage';
import { colors, font, minTouch, navMinHeight, shell, space } from './src/theme';
import { Action, Card, styles as ui } from './src/ui/components';

function Screen() {
  const [tab, setTab] = useState<TabId>(homeTab);
  const [tabVisits, setTabVisits] = useState(0);
  // Bumped after any verified restore so mounted screens (even under the lock cover) reload (Grok G18 5.1).
  const [dataEpoch, setDataEpoch] = useState(0);
  // A restore from a sub-screen remounts the tabs when that sub-screen closes, never the
  // restore screen itself mid-result (the emulator caught that).
  const restoredInSub = useRef(false);
  const [opening, setOpening] = useState(shouldPlayOpening);
  const [openingMode, setOpeningMode] = useState<OpeningMode | null>(null);
  useEffect(() => { setTabVisits(v => v + 1); }, [tab]);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [error, setError] = useState('');
  const [corrupt, setCorrupt] = useState(false);
  const [storageLine, setStorageLine] = useState('');
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [recoverable, setRecoverable] = useState(false);
  const [sub, setSub] = useState<null | 'backup' | 'restore' | 'recovery' | 'wiltglass' | 'rituals'>(null);
  useEffect(() => {
    if (sub === null && restoredInSub.current) { restoredInSub.current = false; setDataEpoch(e => e + 1); }
  }, [sub]);
  const subBusy = useRef(false);
  // Every new screen (tab or sub-screen) opens at the top, not at the previous one's scroll position.
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => { scrollRef.current?.scrollTo({ y: 0, animated: false }); }, [tab, sub]);
  // App lock (C2 decision 1). `lockKnown` keeps every record off screen until the lock state is read.
  const [lockOn, setLockOn] = useState(false);
  const [lockTimeout, setLockTimeoutState] = useState<LockTimeout>(DEFAULT_TIMEOUT);
  const [locked, setLocked] = useState(false);
  const [lockKnown, setLockKnown] = useState(false);
  const [forgot, setForgot] = useState<null | 'explain' | 'restore'>(null);
  const lockedRef = useRef(false);
  lockedRef.current = locked;
  const lockSettings = useRef({ on: false, timeoutS: DEFAULT_TIMEOUT as LockTimeout });
  lockSettings.current = { on: lockOn, timeoutS: lockTimeout };
  const firstLockCheck = useRef(true);
  const clearing = useRef<Promise<boolean> | null>(null);
  const everUnlocked = useRef(false);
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
      const ls = await lockStatus(await getDatabase());
      const om = await loadOpeningMode(await getDatabase()).catch(() => 'follow' as const);
      if (alive.current) setOpeningMode(om);
      if (alive.current) {
        setLockOn(ls.enabled); setLockTimeoutState(ls.timeoutS);
        if (firstLockCheck.current && ls.enabled) setLocked(true); // same render batch as the data below
        firstLockCheck.current = false;
      }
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
      if (alive.current) { setBusy(false); setLockKnown(true); }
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

  // Relock after the chosen time away. Measured on a monotonic clock.
  // Practice mode (G22 #1, default pending the owner's call): the click holds no audio focus, so
  // when another app takes the audio from the music, the click pauses too instead of playing over it.
  useEffect(() => {
    const eng = engine, native = seed;
    if (!eng || !native) return;
    let musicWasPlaying = false;
    const id = setInterval(() => {
      let st;
      try { st = eng.getState(); } catch { return; }
      if (!st.running || st.paused || !st.mix) { musicWasPlaying = false; return; }
      void native.playerState().then(n => {
        if (n.playing) { musicWasPlaying = true; return; }
        if (musicWasPlaying && (n.lastStop === 'audio-focus-lost' || n.suppressed)) { try { eng.pauseFor('music-focus-lost'); } catch { /* engine reports */ } }
        musicWasPlaying = false;
      }).catch(() => undefined);
    }, 500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let awayAt: number | null = null;
    const now = () => globalThis.performance?.now?.() ?? Date.now();
    const sub = AppState.addEventListener('change', st => {
      // 'inactive' counts as leaving too, so "Right away" can't be skipped (G12 #4).
      if ((st === 'background' || st === 'inactive') && awayAt === null) awayAt = now();
      // No background media playback until the owner enables it (C11 D-SEED-7, Grok G16 #6).
      // The Wiltglass metronome is a separate, documented decision and keeps playing.
      if (st === 'background') { clearSeedSession(); void seed?.stopPlayback('app-background').catch(() => undefined); }
      else if (st === 'active' && awayAt !== null) {
        const { on, timeoutS } = lockSettings.current;
        if (shouldRelock(on, timeoutS, now() - awayAt)) setLocked(true);
        awayAt = null;
      }
    });
    return () => sub.remove();
  }, []);

  // While the lock is on, hide the app in recents and block screenshots.
  useEffect(() => {
    void (lockOn ? ScreenCapture.preventScreenCaptureAsync('app-lock') : ScreenCapture.allowScreenCaptureAsync('app-lock')).catch(() => undefined);
  }, [lockOn]);

  useEffect(() => {
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (lockedRef.current) {
        if (forgot) { setForgot(f => (f === 'restore' ? 'explain' : null)); return true; }
        return false; // leave the app
      }
      if (sub) {
        if (!subBusy.current) setSub(null);
        return true;
      }
      if (tab === 'dashboard' && closeWheelPage()) return true;
      const r = onBack(tab);
      if (r.handled) setTab(r.next);
      return r.handled;
    });
    return () => handler.remove();
  }, [tab, sub, forgot]);

  const ornaments = useOrnamentsVisible();
  const cover = locked || !lockKnown;
  // The grimoire opens once per process, only once nothing is covered (the lock always wins).
  const openingNow = opening && !cover && openingMode !== null && openingMode !== 'off';
  // Until the first unlock there is nothing to preserve, so nothing is rendered behind the lock at all.
  // After that, covered screens stay mounted (drafts, pickers, audio) but are taken out of layout.
  if (!cover) everUnlocked.current = true;
  const renderMain = !cover || everUnlocked.current;
  const needsPrefs = tab === 'dashboard' || tab === 'settings';
  const closeSub = () => { if (!subBusy.current) setSub(null); };
  // The wheel is the Dashboard. The earlier cards (practice game, agenda, Wiltglass, library) are its Rituals
  // page, and stand in for the whole Dashboard if the wheel can't be shown or something needs attention.
  const wheelReady = hasWheel && prefs !== null;
  const onWheel = wheelReady && tab === 'dashboard' && sub === null && !error;
  const cards = prefs ? <DashboardScreen prefs={prefs} openWiltglass={() => setSub('wiltglass')} refreshKey={tabVisits} lastBackup={lastBackup} openBackup={() => setSub('backup')} /> : null;
  let body: React.ReactNode;
  if (sub === 'backup') body = <BackupScreen onClose={() => { closeSub(); void load(); }} setBusy={setSubBusy} />;
  else if (sub === 'restore' || sub === 'recovery') body = <RestoreScreen recovery={sub === 'recovery'} onClose={closeSub} onRestored={() => { setSubBusy(false); restoredInSub.current = true; void load(); }} onBackupFirst={() => setSub('backup')} setBusy={setSubBusy} />;
  else if (sub === 'rituals') body = cards;
  else if (tab === 'calendar') body = <CalendarScreen />;
  else if (tab === 'library') body = <LibraryTab />;
  else if (!prefs) body = <View>{busy && <ActivityIndicator accessibilityLabel="Loading settings" color={colors.accent} />}</View>;
  else if (tab === 'dashboard') body = cards;
  else body = <SettingsScreen prefs={prefs} busy={busy} storageLine={storageLine} lastBackup={lastBackup} update={next => void update(next)} openBackup={() => setSub('backup')} openRestore={() => setSub('restore')} lockChanged={(on, t) => { setLockOn(on); setLockTimeoutState(t); }} />;

  return (
    <SafeAreaView style={[styles.screen, sub === 'wiltglass' && !cover && { backgroundColor: WILTGLASS_BACKDROP }]}>
      <StatusBar barStyle="light-content" />
      {renderMain ? (
      <View
        // Never view-flattened, so locking changes only display and accessibility props on one stable
        // native view (a Fabric "Unable to find viewState" crash was seen once on relock, CI run 51138839852).
        collapsable={false} style={[styles.fill, cover && styles.hidden]} importantForAccessibility={cover || openingNow ? 'no-hide-descendants' : 'auto'} pointerEvents={cover || openingNow ? 'none' : 'auto'}>
      {wheelReady ? (
        // Kept mounted, so awake drawings stay awake when you come back from a tab. Invisible and paused elsewhere.
        <View collapsable={false} style={onWheel ? styles.fill : styles.wheelAway} pointerEvents={onWheel ? 'auto' : 'none'} importantForAccessibility={onWheel ? 'auto' : 'no-hide-descendants'}>
          <BackupReminderBanner lastBackup={lastBackup} refreshKey={tabVisits} onBackup={() => setSub('backup')} />
          <WheelHome active={onWheel && !cover} epoch={dataEpoch} onOpen={to => { if (to === 'wiltglass' || to === 'rituals') setSub(to); else setTab(to); }} />
        </View>
      ) : null}
      {sub === 'wiltglass' ? <WiltglassScreen key={dataEpoch} onClose={closeSub} covered={cover} /> : (<>
      {onWheel ? null : (<>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.eyebrow}>EVERWILT · PREVIEW</Text>
          <Text accessibilityRole="header" style={styles.heading}>{sub === 'rituals' ? 'Rituals' : sub ? 'Data & backups' : tabLabel(tab)}</Text>
        </View>
      </View>
      <Page>
      <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.content}>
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
        <React.Fragment key={dataEpoch}>{body}</React.Fragment>
      </ScrollView>
      </Page>
      </>)}
      <View accessibilityRole="tablist" style={styles.nav}>
        {ornaments ? <View style={styles.navFinial} pointerEvents="none"><Ornament name="tab" height={30} /></View> : null}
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
            {/* Selection is carried by the gold bar, weight and accessibility state; the bloom only decorates it. */}
            {/* C12b chapter icons: decorative (the label is spoken); gold when selected. The bloom marks the selected chapter. */}
            <View style={styles.tabIconRow}>
              <Image source={TAB_ICONS[t.id]} style={[styles.tabIcon, { tintColor: tab === t.id ? shell.accent : shell.muted }]} accessible={false} importantForAccessibility="no" fadeDuration={0} />
              {ornaments && tab === t.id ? <Ornament name="bloom" height={14} style={styles.tabBloom} /> : null}
            </View>
            <Text style={[styles.tabText, tab === t.id && styles.tabTextSelected]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
      </>)}
      </View>
      ) : null}
      {openingNow ? <OpeningSequence mode={openingMode ?? 'follow'} onDone={() => setOpening(false)} /> : null}
      {cover ? (
        <View collapsable={false} style={styles.cover} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text style={styles.eyebrow}>EVERWILT</Text>
          </View>
          <Page>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {!lockKnown ? <ActivityIndicator accessibilityLabel="Opening Everwilt" color={colors.accent} />
              : forgot === 'explain' ? <ForgotLock onRestore={() => setForgot('restore')} onBack={() => setForgot(null)} />
              : forgot === 'restore' ? (
                <RestoreScreen recovery={false} setBusy={() => undefined}
                  onRestored={() => { setDataEpoch(e => e + 1); clearing.current = clearLockAfterRestore(getDatabase()).then(() => { setLockOn(false); return true; }, () => false); }}
                  onClose={() => void (async () => {
                    // Unlock only once the lock is actually cleared (G12 #3); retry the clear once if it failed.
                    const pending = clearing.current;
                    if (!pending) { setForgot('explain'); return; }
                    let ok = await pending;
                    if (!ok) ok = await clearLockAfterRestore(getDatabase()).then(() => { setLockOn(false); return true; }, () => false);
                    clearing.current = null;
                    if (ok) { setForgot(null); setLocked(false); void load(); }
                    else setForgot('explain');
                  })()} />
              ) : <LockScreen onUnlocked={() => setLocked(false)} onForgot={() => setForgot('explain')} />}
          </ScrollView>
          </Page>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

/** ChatGPT C12b chapter icons (SVG masters in assets/everwilt/grimoire/c12b/tabs), rendered white for tinting. */
const TAB_ICONS: Record<string, number> = {
  dashboard: require('./assets/everwilt/tabs/dashboard.png'),
  calendar: require('./assets/everwilt/tabs/calendar.png'),
  library: require('./assets/everwilt/tabs/library.png'),
  settings: require('./assets/everwilt/tabs/settings.png'),
};

export default function App() {
  return <SafeAreaProvider><Screen /></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  // The dark frame around the book; the page itself is <Page> (C15 parchment).
  screen: { flex: 1, backgroundColor: shell.outer },
  fill: { flex: 1 },
  hidden: { display: 'none' },
  wheelAway: { ...StyleSheet.absoluteFillObject, opacity: 0 },
  cover: { ...StyleSheet.absoluteFillObject, backgroundColor: shell.outer },
  header: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs, gap: space.xxs },
  eyebrow: { color: shell.accent, ...font.eyebrow },
  heading: { color: shell.text, ...font.title },
  scroll: { flex: 1 },
  content: { padding: space.lg, gap: space.sm, paddingBottom: space.xl },
  nav: { flexDirection: 'row', minHeight: navMinHeight, borderTopWidth: 1, borderColor: shell.border, backgroundColor: shell.nav },
  navFinial: { position: 'absolute', top: -22, left: 0, right: 0, alignItems: 'center' },
  tabBloom: { marginLeft: 2 },
  tabIconRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  tabIcon: { width: 24, height: 24 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  headerCorner: { marginLeft: -space.xs },
  // No flex here: in this auto-height column it squashed the title to nothing.
  headerText: { gap: space.xxs },
  tab: { flex: 1, minHeight: Math.max(minTouch, navMinHeight), alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xxs, paddingVertical: space.xs },
  tabPressed: { backgroundColor: shell.pressed },
  // Selected state is shown by a gold bar and heavier, brighter label, not colour alone.
  indicator: { position: 'absolute', top: 0, left: space.sm, right: space.sm, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: 'transparent' },
  indicatorOn: { backgroundColor: shell.accent },
  tabText: { color: shell.muted, ...font.nav, textAlign: 'center' },
  tabTextSelected: { color: shell.text, fontWeight: '800' },
});
