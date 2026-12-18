import * as Crypto from 'expo-crypto';
import { RecordsBudgetError } from '../budget';
import { addSource, commitScan, disconnectSource, SeedLimitError, sourceIdForUri, type ScanCommit } from '../seed/store';
import { getDatabase } from '../storage';
import { EmptyEmblem } from '../ui/ornaments';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { playerStatus, SCAN_DEPTH, SCAN_ITEMS, seed, seedErrorMessage, type SeedFolder, type SeedPlayerState, type SeedScan } from '../seed/seed';
import { Action, Card, styles as ui, SectionHeading } from '../ui/components';

/** Scan results for this app session only (memory, never stored), so leaving Settings doesn't lose them. */
const sessionScans: Record<string, SeedScan> = {};

/** Preview-only test card for the Blighted Seed folder access spike. Shows counts, not a library. */
export function SeedSpikeCard() {
  const [folders, setFolders] = useState<SeedFolder[]>([]);
  const [scans, setScans] = useState<Record<string, SeedScan | 'scanning'>>(() => ({ ...sessionScans }));
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [player, setPlayer] = useState<SeedPlayerState | null>(null);
  const [saved, setSaved] = useState<Record<string, ScanCommit>>({});

  // Poll the player twice a second only while something has been played.
  useEffect(() => {
    if (!seed || !player) return;
    const native = seed;
    const id = setInterval(() => { void native.playerState().then(n => setPlayer(p => (p && p.playing === n.playing && p.suppressed === n.suppressed && p.lastStop === n.lastStop && p.error === n.error ? p : n))).catch(() => undefined); }, 500);
    return () => clearInterval(id);
  }, [player !== null]);

  const refresh = useCallback(() => {
    if (!seed) return;
    try { setFolders(seed.folders()); } catch (e) { setProblem(seedErrorMessage(e)); }
  }, []);
  useEffect(refresh, [refresh]);
  // The native player outlives this card: show its state again when the card reopens.
  useEffect(() => {
    if (!seed) return;
    void seed.playerState().then(st => { if (st.playing || st.lastStop !== 'none') setPlayer(st); }).catch(() => undefined);
  }, []);

  const native = seed;
  if (!native) return null;

  const add = async () => {
    setBusy(true); setProblem('');
    try { await native.pickFolder(); refresh(); } catch (e) { setProblem(seedErrorMessage(e)); } finally { setBusy(false); }
  };
  const scan = async (f: SeedFolder) => {
    setScans(s => ({ ...s, [f.uri]: 'scanning' })); setProblem('');
    try {
      const r = await native.scan(f.uri, SCAN_DEPTH, SCAN_ITEMS);
      sessionScans[f.uri] = r; setScans(s => ({ ...s, [f.uri]: r }));
      // Slice 2: what was found becomes library entries. Only a complete scan can mark files missing.
      const db = await getDatabase();
      const sid = await addSource(db, f.uri, f.name, { id: Crypto.randomUUID(), now: new Date().toISOString() });
      const c = await commitScan(db, sid, r.items, !r.truncated && !r.timedOut && r.failedFolders === 0, { newId: () => Crypto.randomUUID(), now: new Date().toISOString() });
      setSaved(v => ({ ...v, [f.uri]: c }));
    } catch (e) {
      setScans(s => { const n = { ...s }; delete n[f.uri]; return n; });
      setProblem(e instanceof SeedLimitError || e instanceof RecordsBudgetError ? e.message : seedErrorMessage(e));
    }
  };
  const playFirst = async (f: SeedFolder, r: SeedScan) => {
    const first = r.items[0];
    if (!first) return;
    setProblem('');
    try { await native.play(f.uri, first.id); setPlayer(await native.playerState()); } catch (e) { setProblem(seedErrorMessage(e)); }
  };
  const stopPlaying = async () => { try { await native.stopPlayback('stopped'); setPlayer(await native.playerState()); } catch { /* shown by next poll */ } };
  const release = async (f: SeedFolder) => {
    try {
      // Library entries stay (unlinked) until removed; only this phone's access goes.
      const db = await getDatabase();
      const sid = await sourceIdForUri(db, f.uri);
      if (sid) await disconnectSource(db, sid);
      native.release(f.uri); delete sessionScans[f.uri];
    } catch (e) { setProblem(seedErrorMessage(e)); }
    refresh();
  };

  return (
    <Card ornate>
      <SectionHeading>Media folders (test)</SectionHeading>
      <Text style={ui.muted}>Preview of Blighted Seed folder access. Everwilt only reads the folders you pick and never changes or copies your files. Nothing is added to your records yet.</Text>
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
      {folders.length === 0 ? <><EmptyEmblem size={64} /><Text style={ui.text}>No media folders connected.</Text></> : folders.map((f, i) => {
        const r = scans[f.uri];
        const label = f.name ?? `Folder ${i + 1}`;
        return (
          <View key={f.uri} style={{ gap: 4 }}>
            <Text style={ui.text}>{f.readable ? label : `${label} (not available — moved, deleted or disconnected)`}</Text>
            {r === 'scanning' ? <Text accessibilityLiveRegion="polite" style={ui.muted}>Looking for audio and video…</Text>
              : r ? <Text accessibilityLiveRegion="polite" style={ui.muted}>{`${r.items.length} media file${r.items.length === 1 ? '' : 's'} found in ${r.foldersVisited} folder${r.foldersVisited === 1 ? '' : 's'}${r.truncated ? ' (stopped at the limit)' : ''}${r.failedFolders ? `, ${r.failedFolders} folder${r.failedFolders === 1 ? '' : 's'} could not be read` : ''}.`}</Text> : null}
            {saved[f.uri] ? <Text style={ui.muted}>{`Library: ${saved[f.uri]!.added} added, ${saved[f.uri]!.updated} already there${saved[f.uri]!.missing ? `, ${saved[f.uri]!.missing} no longer found` : ''}.`}</Text> : null}
            <View style={ui.actions}>
              <Action label="Count media" a11yLabel={`Count media in ${label}`} disabled={!f.readable || r === 'scanning'} onPress={() => void scan(f)} />
              {r && r !== 'scanning' && r.items.length > 0 ? <Action label="Play first file" a11yLabel={`Play first file in ${label}`} onPress={() => void playFirst(f, r)} /> : null}
              <Action label="Disconnect" a11yLabel={`Disconnect ${label}`} onPress={() => void release(f)} />
            </View>
          </View>
        );
      })}
      {player ? (
        <View style={ui.actions}>
          <Text accessibilityLiveRegion="polite" style={ui.text}>{`Player: ${playerStatus(player)}`}</Text>
          {player.playing ? <Action label="Stop playback" onPress={() => void stopPlaying()} /> : null}
        </View>
      ) : null}
      <Action label="Add media folder" disabled={busy} onPress={() => void add()} />
    </Card>
  );
}
