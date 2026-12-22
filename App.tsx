import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { move, toggle, defaults, type Preferences, type WidgetId } from './src/preferences';
import { CorruptPreferencesError } from './src/preferencesStore';
import { UnsupportedSchemaError } from './src/schema';
import { loadPreferences, savePreferences } from './src/storage';

const info: Record<WidgetId, { title: string; detail: string; value: string }> = {
  agenda: { title: 'Agenda', detail: 'Illustrative event count', value: '3 planned' },
  library: { title: 'Reference library', detail: 'Illustrative collection', value: '12 entries' },
  overview: { title: 'Overview', detail: 'Local preview · no integrations connected', value: 'Offline' },
};
const colors = { bg: '#101711', panel: '#202D24', text: '#F1E8D6', muted: '#B5C5B1', gold: '#D7B56F', border: '#465B49' };
function Action({ label, a11yLabel, onPress, disabled = false }: { label: string; a11yLabel?: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={a11yLabel ?? label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.button, disabled && styles.disabled]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
}
function Screen() {
  const [tab, setTab] = useState<'Dashboard'|'Settings'>('Dashboard');
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [error, setError] = useState('');
  const [corrupt, setCorrupt] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);
  const load = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setCorrupt(false);
    try { const p = await loadPreferences(); if (alive.current) setPrefs(p); }
    catch (e) {
      if (!alive.current) return;
      if (e instanceof CorruptPreferencesError) { setCorrupt(true); setError('Your saved dashboard layout could not be read. It has not been changed. You can retry, or reset the layout to defaults.'); }
      else if (e instanceof UnsupportedSchemaError) setError('This data was saved by a newer version of Everwilt. Install the newer version; nothing was changed.');
      else setError('Unable to load settings. Existing data was not reset. Retry.');
    }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, []);
  const update = async (next: Preferences) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await savePreferences(next); if (alive.current) { setPrefs(next); setCorrupt(false); } }
    catch { if (alive.current) setError('Settings could not be saved. Try again.'); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  return <SafeAreaView style={styles.screen}>
    <StatusBar barStyle="light-content"/>
    <View style={styles.header}><Text style={styles.eyebrow}>EVERWILT · PREVIEW</Text><Text accessibilityRole="header" style={styles.heading}>{tab}</Text><Text style={styles.muted}>Demonstration data only</Text></View>
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      {error ? <View style={styles.card}><Text accessibilityRole="alert" style={styles.text}>{error}</Text><View style={styles.actions}><Action label="Retry loading" disabled={busy} onPress={() => void load()}/>{corrupt && <Action label="Reset layout" a11yLabel="Reset dashboard layout to defaults" disabled={busy} onPress={() => void update(defaults())}/>}</View></View> : null}
      {!prefs ? <View>{busy && <ActivityIndicator accessibilityLabel="Loading settings" color={colors.gold}/>}</View> : tab === 'Dashboard' ?
        <>{prefs.order.filter(id => !prefs.hidden.includes(id)).map(id => <View key={id} style={styles.card}><Text style={styles.muted}>{info[id].title}</Text><Text style={styles.value}>{info[id].value}</Text><Text style={styles.muted}>{info[id].detail}</Text></View>)}
        {prefs.hidden.length === prefs.order.length && <View style={styles.card}><Text style={styles.text}>All widgets are hidden. Open Settings to show them again.</Text></View>}</> :
        <><Text style={styles.muted}>Edit your dashboard. Changes are stored on this device.</Text>
        {prefs.order.map((id,i) => <View key={id} style={styles.card}><Text style={styles.text}>{info[id].title}</Text><View style={styles.actions}>
          <Action label={prefs.hidden.includes(id) ? 'Show' : 'Hide'} a11yLabel={`${prefs.hidden.includes(id) ? 'Show' : 'Hide'} ${info[id].title}`} disabled={busy} onPress={() => void update(toggle(prefs,id))}/>
          <Action label="Move up" a11yLabel={`Move ${info[id].title} up`} disabled={busy || i === 0} onPress={() => void update(move(prefs,id,-1))}/>
          <Action label="Move down" a11yLabel={`Move ${info[id].title} down`} disabled={busy || i === prefs.order.length-1} onPress={() => void update(move(prefs,id,1))}/>
        </View></View>)}
        <Action label="Restore default layout" disabled={busy} onPress={() => void update(defaults())}/>
        <Text style={styles.muted}>Preview storage is not encrypted. Do not enter sensitive information. External integrations are not connected.</Text></>}
    </ScrollView>
    <View accessibilityRole="tablist" style={styles.nav}>{(['Dashboard','Settings'] as const).map(t => <Pressable key={t} accessibilityRole="tab" accessibilityState={{selected:tab===t}} onPress={() => setTab(t)} style={[styles.tab, tab===t&&styles.selected]}><Text style={styles.buttonText}>{t}</Text></Pressable>)}</View>
  </SafeAreaView>;
}
export default function App() { return <SafeAreaProvider><Screen/></SafeAreaProvider>; }
const styles = StyleSheet.create({
  screen:{flex:1,backgroundColor:colors.bg},
  header:{paddingHorizontal:20,paddingVertical:16,gap:5},
  eyebrow:{color:colors.gold,letterSpacing:2,fontSize:12,fontWeight:'700'},
  heading:{color:colors.text,fontSize:32,fontWeight:'700'},
  muted:{color:colors.muted,fontSize:14,lineHeight:21},
  text:{color:colors.text,fontSize:16,lineHeight:24,fontWeight:'600'},
  scroll:{flex:1},
  content:{padding:20,gap:14},
  card:{backgroundColor:colors.panel,borderColor:colors.border,borderWidth:1,borderRadius:16,padding:18,gap:8},
  value:{color:colors.gold,fontSize:28,fontWeight:'700'},
  actions:{flexDirection:'row',flexWrap:'wrap',gap:8},
  button:{minHeight:48,paddingHorizontal:12,paddingVertical:10,borderWidth:1,borderColor:colors.border,borderRadius:8,justifyContent:'center'},
  disabled:{opacity:0.4},
  buttonText:{color:colors.text,fontSize:14,fontWeight:'600',textAlign:'center'},
  nav:{flexDirection:'row',gap:10,padding:12,borderTopWidth:1,borderColor:colors.border},
  tab:{flex:1,minHeight:48,justifyContent:'center',padding:8,borderRadius:8},
  selected:{backgroundColor:colors.panel,borderColor:colors.gold,borderWidth:1}
});
