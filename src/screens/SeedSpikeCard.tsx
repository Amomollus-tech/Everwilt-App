import { EmptyEmblem } from '../ui/ornaments';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { SCAN_DEPTH, SCAN_ITEMS, seed, seedErrorMessage, type SeedFolder, type SeedScan } from '../seed/seed';
import { Action, Card, styles as ui } from '../ui/components';

/** Preview-only test card for the Blighted Seed folder access spike. Shows counts, not a library. */
export function SeedSpikeCard() {
  const [folders, setFolders] = useState<SeedFolder[]>([]);
  const [scans, setScans] = useState<Record<string, SeedScan | 'scanning'>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    if (!seed) return;
    try { setFolders(seed.folders()); } catch (e) { setProblem(seedErrorMessage(e)); }
  }, []);
  useEffect(refresh, [refresh]);

  const native = seed;
  if (!native) return null;

  const add = async () => {
    setBusy(true); setProblem('');
    try { await native.pickFolder(); refresh(); } catch (e) { setProblem(seedErrorMessage(e)); } finally { setBusy(false); }
  };
  const scan = async (f: SeedFolder) => {
    setScans(s => ({ ...s, [f.uri]: 'scanning' })); setProblem('');
    try { const r = await native.scan(f.uri, SCAN_DEPTH, SCAN_ITEMS); setScans(s => ({ ...s, [f.uri]: r })); }
    catch (e) { setScans(s => { const n = { ...s }; delete n[f.uri]; return n; }); setProblem(seedErrorMessage(e)); }
  };
  const release = (f: SeedFolder) => {
    try { native.release(f.uri); } catch (e) { setProblem(seedErrorMessage(e)); }
    refresh();
  };

  return (
    <Card>
      <Text accessibilityRole="header" style={ui.heading}>Media folders (test)</Text>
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
            <View style={ui.actions}>
              <Action label="Count media" a11yLabel={`Count media in ${label}`} disabled={!f.readable || r === 'scanning'} onPress={() => void scan(f)} />
              <Action label="Disconnect" a11yLabel={`Disconnect ${label}`} onPress={() => release(f)} />
            </View>
          </View>
        );
      })}
      <Action label="Add media folder" disabled={busy} onPress={() => void add()} />
    </Card>
  );
}
