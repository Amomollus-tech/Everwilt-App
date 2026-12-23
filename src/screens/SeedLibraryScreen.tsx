import * as Crypto from 'expo-crypto';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Text, TextInput, View } from 'react-native';
import { RecordsBudgetError } from '../budget';
import { playerStatus, SCAN_DEPTH, SCAN_ITEMS, seed, seedErrorMessage, type RepeatMode, type SeedPlayerState } from '../seed/seed';
import { addToPlaylist, createPlaylist, deletePlaylist, listPlaylists, moveInPlaylist, playableQueue, playlistTracks, removeFromPlaylist, renamePlaylist, type PlaylistSummary, type PlaylistTrack } from '../seed/playlists';
import { PlaylistsCard } from './SeedPlaylists';
import { ANNOUNCE_DELAY_MS, filterByQuery, folderCountLine, matchSummary, MAX_QUERY_CHARS, nextLimit, queryTerms, settledSummary, showingLine, showMoreLabel, shownCount } from '../seed/browse';
import { useDebounced } from '../ui/useDebounced';
import { clearSeedSession, seedSession } from '../seed/session';
import { archiveEntry, chooseFromOffer, collectionState, completeSetup, drawOffer, listArchived, listCollection, restoreEntry, setupCandidates, type CollectionEntry, type CollectionState } from '../seed/collection';
import {
  addSource, commitScan, disconnectSource, listItems, listSources, playable, reconnectSource, removeItem, removeSource, SeedLimitError, SeedValidationError, sourceUri,
  type LibraryItem, type ScanCommit, type SourceRow,
} from '../seed/store';
import { getDatabase } from '../storage';
import { loadPractice } from '../practice';
import { colors, font, minTouch, radius, space } from '../theme';
import { Action, Card, ChoiceChip, SectionHeading, styles as ui } from '../ui/components';
import { EmptyEmblem, useOrnamentsVisible } from '../ui/ornaments';

// C14 state glyphs: decorative only, beside the existing copy, never replacing it.
const EMPTY_FOLDER = require('../../assets/everwilt/seed/empty-folder.png');
const UNAVAILABLE = require('../../assets/everwilt/seed/unavailable-entry.png');

type Source = SourceRow & { connected: boolean; items: number };
const REPEAT_NEXT: Record<RepeatMode, RepeatMode> = { off: 'all', all: 'one', one: 'off' };
const REPEAT_LABEL: Record<RepeatMode, string> = { off: 'Repeat off', all: 'Repeat all', one: 'Repeat one' };
const now = () => new Date().toISOString();

function scanSummary(c: ScanCommit): string {
  const parts = [`${c.added} added`];
  if (c.relinked) parts.push(`${c.relinked} reconnected`);
  if (c.updated) parts.push(`${c.updated} already there`);
  if (c.missing) parts.push(`${c.missing} no longer found`);
  if (c.ambiguous) parts.push(`${c.ambiguous} couldn't be matched safely`);
  if (!c.complete) parts.push('stopped before the whole folder was read');
  return `${parts.join(', ')}.`;
}

/** Blighted Seed library (C11 slices 2–4, first pass): folders, entries, play one at a time. */
export function SeedLibraryScreen() {
  const ornaments = useOrnamentsVisible();
  const [sources, setSources] = useState<Source[] | null>(null);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: 'entry'; item: LibraryItem } | { kind: 'folder'; source: Source } | { kind: 'playlist'; playlist: PlaylistSummary } | null>(null);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [openPl, setOpenPl] = useState<{ id: string; tracks: PlaylistTrack[] } | null>(null);
  const openRef = useRef<string | null>(null);
  openRef.current = openPl?.id ?? null;
  const [adding, setAdding] = useState<{ id: string; title: string } | null>(null);
  // C16 collection
  const [cstate, setCstate] = useState<CollectionState | null>(null);
  const [collection, setCollection] = useState<CollectionEntry[]>([]);
  const [archived, setArchived] = useState<CollectionEntry[]>([]);
  const [setupList, setSetupList] = useState<{ id: string; source_id: string | null; title: string }[]>([]);
  const [setupPick, setSetupPick] = useState<Set<string>>(new Set());
  const [setupConfirm, setSetupConfirm] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  // Search and paging (D-SEED-PL-1 follow-up): narrows the collection shown; per-folder page limits.
  const [query, setQuery] = useState('');
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [player, setPlayer] = useState<SeedPlayerState | null>(null);
  const [playingId, setPlayingIdState] = useState<string | null>(seedSession.playingId);
  const setPlayingId = (id: string | null) => { seedSession.playingId = id; setPlayingIdState(id); };
  const inFlight = useRef(false);

  const playingRef = useRef<string | null>(null);
  playingRef.current = playingId;
  const reload = useCallback(async () => {
    try {
      const db = await getDatabase();
      setSources(await listSources(db));
      const list = await listItems(db);
      setItems(list);
      const cs = await collectionState(db);
      setCstate(cs);
      setCollection(await listCollection(db));
      setArchived(await listArchived(db));
      setSetupList(cs.setupDone ? [] : await setupCandidates(db));
      setPlaylists(await listPlaylists(db));
      const oid = openRef.current;
      if (oid) setOpenPl({ id: oid, tracks: await playlistTracks(db, oid) });
      // Never keep playing an entry that was removed or is no longer available (Grok G18 5.2, C11).
      const pid = playingRef.current;
      const gone = (id: string) => !list.some(i => i.id === id && i.available);
      if (seed && ((pid && gone(pid)) || (seedSession.queue && seedSession.queue.some(gone)))) {
        seedSession.queue = null; seedSession.playlistId = null;
        await seed.stopPlayback('stopped').catch(() => undefined);
        setPlayingId(null); setPlayer(null);
        setStatus('Playback stopped: that entry is no longer available.');
      }
    } catch { setProblem('Your media library could not be loaded. Nothing was changed.'); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { if (seed && seedSession.playingId) void seed.playerState().then(setPlayer).catch(() => undefined); }, []);

  // Player status: poll only while something has been played; re-render only on change.
  useEffect(() => {
    if (!seed || !playingId) return;
    const native = seed;
    const id = setInterval(() => {
      void native.playerState().then(n => {
        setPlayer(p => (p && p.playing === n.playing && p.suppressed === n.suppressed && p.lastStop === n.lastStop && p.currentId === n.currentId && p.shuffle === n.shuffle && p.repeat === n.repeat && p.index === n.index && p.count === n.count && p.hasNext === n.hasNext ? p : n));
        if (seedSession.queue && ((n.count ?? 0) === 0 || n.lastStop === 'ended' || n.lastStop === 'app-background')) { seedSession.queue = null; seedSession.playlistId = null; }
        else if (seedSession.queue && n.currentId && n.currentId !== seedSession.playingId) setPlayingId(n.currentId);
      }).catch(() => undefined);
    }, 500);
    return () => clearInterval(id);
  }, [playingId]);

  const run = async (fn: () => Promise<string | void>) => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setProblem(''); setStatus('');
    try { const m = await fn(); if (m) setStatus(m); await reload(); }
    catch (e) { setProblem(e instanceof SeedLimitError || e instanceof SeedValidationError || e instanceof RecordsBudgetError ? e.message : seedErrorMessage(e)); }
    finally { inFlight.current = false; setBusy(false); }
  };

  const scanInto = async (sourceId: string, uri: string) => {
    const r = await seed!.scan(uri, SCAN_DEPTH, SCAN_ITEMS);
    const c = await commitScan(await getDatabase(), sourceId, r.items, !r.truncated && !r.timedOut && r.failedFolders === 0, { newId: () => Crypto.randomUUID(), now: now() });
    return scanSummary(c);
  };

  const addFolder = () => run(async () => {
    const f = await seed!.pickFolder();
    if (!f) return;
    const id = await addSource(await getDatabase(), f.uri, f.name, { id: Crypto.randomUUID(), now: now() });
    return scanInto(id, f.uri);
  });

  const rescan = (s: Source) => run(async () => {
    const uri = await sourceUri(await getDatabase(), s.id);
    if (!uri) throw new Error('not-a-seed-folder');
    return scanInto(s.id, uri);
  });

  /** Forget this phone's access to the folder; its entries stay (unlinked) until reconnected or removed. */
  const disconnect = (s: Source) => run(async () => {
    const uri = await disconnectSource(await getDatabase(), s.id);
    if (uri) { try { seed!.release(uri); } catch { /* already released */ } }
    return `“${s.label}” disconnected. Its entries stay in your library until you reconnect or remove it.`;
  });

  /** After a restore or disconnect: pick the folder again; entries are matched back to their files. */
  const reconnect = (s: Source) => run(async () => {
    const f = await seed!.pickFolder();
    if (!f) return;
    await reconnectSource(await getDatabase(), s.id, f.uri);
    return scanInto(s.id, f.uri);
  });

  const play = (it: { id: string; title: string }) => run(async () => {
    const p = await playable(await getDatabase(), it.id);
    if (!p) throw new SeedValidationError('This file is no longer available. Reconnect it or remove its library entry.');
    // Practice balance (owner, 2026-12-21): music plays at the practice volume when practice is on.
    const pr = await loadPractice(await getDatabase()).catch(() => null);
    await seed!.setVolume(pr?.on ? pr.musicVolume : 1).catch(() => undefined);
    await seed!.play(p.treeUri, p.documentId);
    seedSession.queue = null; seedSession.playlistId = null;
    setPlayingId(it.id);
    setPlayer(await seed!.playerState());
  });

  const playPlaylist = (id: string, shuffle: boolean) => run(async () => {
    const db = await getDatabase();
    const q = await playableQueue(db, id);
    if (!q.entries.length) throw new SeedValidationError('Nothing in this playlist can play on this phone. Reconnect its folders first.');
    const pr = await loadPractice(db).catch(() => null);
    await seed!.setVolume(pr?.on ? pr.musicVolume : 1).catch(() => undefined);
    await seed!.setShuffle(shuffle);
    const start = shuffle ? Math.floor(Math.random() * q.entries.length) : 0;
    await seed!.playQueue(q.entries, start);
    seedSession.queue = q.entries.map(e => e.id);
    seedSession.playlistId = id;
    setPlayingId(q.entries[start]!.id);
    setPlayer(await seed!.playerState());
    if (q.skipped) return `${q.skipped} track${q.skipped === 1 ? ' is' : 's are'} not available on this phone and will be skipped.`;
  });

  /** Changing the playlist that is playing stops it, so the queue never plays a stale order. */
  const stopIfPlaying = async (playlistId: string): Promise<string | undefined> => {
    if (seedSession.playlistId !== playlistId || !seed) return undefined;
    clearSeedSession();
    await seed.stopPlayback('stopped').catch(() => undefined);
    setPlayingId(null); setPlayer(null);
    return 'Playback stopped because that playlist changed. Press Play to hear the new order.';
  };

  const transport = (fn: () => Promise<void>) => run(async () => { await fn(); setPlayer(await seed!.playerState()); });

  const createPl = async (name: string): Promise<boolean> => {
    let ok = false;
    await run(async () => { await createPlaylist(await getDatabase(), Crypto.randomUUID(), name, now()); ok = true; return 'Playlist created.'; });
    return ok;
  };

  const renamePl = async (id: string, name: string): Promise<boolean> => {
    let ok = false;
    await run(async () => { await renamePlaylist(await getDatabase(), id, name, now()); ok = true; return 'Playlist renamed.'; });
    return ok;
  };

  const togglePl = (id: string) => run(async () => {
    if (openRef.current === id) { setOpenPl(null); return; }
    setOpenPl({ id, tracks: await playlistTracks(await getDatabase(), id) });
  });

  // ---- C16 collection actions -------------------------------------------------
  const startCollection = () => run(async () => {
    await completeSetup(await getDatabase(), [...setupPick], now());
    setSetupConfirm(false); setSetupPick(new Set());
    return setupPick.size ? `Your collection starts with ${setupPick.size} entr${setupPick.size === 1 ? 'y' : 'ies'}.` : 'Your collection is set up, empty for now.';
  });
  const discover = () => run(async () => { await drawOffer(await getDatabase(), Crypto.randomUUID(), now()); });
  const choose = (offerId: string, item: { id: string; title: string }) => run(async () => {
    const added = await chooseFromOffer(await getDatabase(), offerId, item.id, now());
    return added ? `“${item.title}” is now in your collection.` : undefined;
  });
  const archive = (e: CollectionEntry) => run(async () => {
    await archiveEntry(await getDatabase(), e.id, now());
    if (seedSession.playingId === e.id || seedSession.queue?.includes(e.id)) {
      clearSeedSession(); await seed?.stopPlayback('stopped').catch(() => undefined); setPlayingId(null); setPlayer(null);
    }
    return `“${e.title}” archived. Restore it any time from Archived.`;
  });
  const restore = (e: CollectionEntry) => run(async () => { await restoreEntry(await getDatabase(), e.id, now()); return `“${e.title}” is back in your collection.`; });

  const stop = () => run(async () => { seedSession.queue = null; seedSession.playlistId = null; await seed!.stopPlayback('stopped'); setPlayer(await seed!.playerState()); });

  const searching = queryTerms(query).length > 0;
  const matchTotal = searching ? filterByQuery(collection, query).length : collection.length;
  // G32: the count line settles once typing pauses, so TalkBack doesn't repeat it per keystroke.
  // C22 #4: while it settles the line is hidden rather than showing the previous search's count.
  const current = searching ? matchSummary(matchTotal) : '';
  const settled = useDebounced(current, ANNOUNCE_DELAY_MS);
  const summary = settledSummary(settled, current);
  // C22 #4: if the last collection entry goes (archive, removal), drop the hidden query so it
  // doesn't silently filter the list when entries come back.
  const emptyCollection = collection.length === 0;
  useEffect(() => { if (emptyCollection) { setQuery(''); setLimits({}); } }, [emptyCollection]);

  if (!seed) return <Card><Text style={ui.text}>Media access is not available in this build.</Text></Card>;
  if (sources === null) return <Text accessibilityLiveRegion="polite" style={ui.muted}>{problem || 'Loading your media library…'}</Text>;

  if (confirm?.kind === 'playlist') {
    const pl = confirm.playlist;
    return (
      <Card>
        <SectionHeading plain>{`Delete the playlist “${pl.name}”?`}</SectionHeading>
        <Text style={ui.muted}>Only the playlist goes. Its tracks stay in your library and the files stay where they are.</Text>
        <View style={ui.actions}>
          <Action label="Delete" a11yLabel={`Confirm delete playlist ${pl.name}`} disabled={busy} onPress={() => void run(async () => {
            await deletePlaylist(await getDatabase(), pl.id);
            if (openRef.current === pl.id) setOpenPl(null);
            setConfirm(null);
            return (await stopIfPlaying(pl.id)) ? 'Playlist deleted. Playback stopped.' : 'Playlist deleted.';
          })} />
          <Action label="Cancel" disabled={busy} onPress={() => setConfirm(null)} />
        </View>
      </Card>
    );
  }

  if (setupConfirm) {
    return (
      <Card>
        <SectionHeading plain>{`Start your collection with ${setupPick.size} entr${setupPick.size === 1 ? 'y' : 'ies'}?`}</SectionHeading>
        <Text style={ui.muted}>This is done once. Everything you didn't choose, and every file found later, stays locked until you discover it.</Text>
        <View style={ui.actions}>
          <Action label="Start collection" a11yLabel="Confirm start collection" disabled={busy} onPress={() => void startCollection()} />
          <Action label="Back" disabled={busy} onPress={() => setSetupConfirm(false)} />
        </View>
      </Card>
    );
  }

  if (adding) {
    const title = adding.title;
    return (
      <Card>
        <SectionHeading plain>{`Add “${title}” to a playlist`}</SectionHeading>
        {playlists.length === 0 ? <Text style={ui.muted}>Create a playlist first, in the Playlists section.</Text> : null}
        <View style={ui.actions}>
          {playlists.map(p => (
            <Action key={p.id} label={p.name} a11yLabel={`Add ${title} to ${p.name}`} disabled={busy} onPress={() => void run(async () => {
              await addToPlaylist(await getDatabase(), p.id, adding.id, now());
              setAdding(null);
              return `Added to “${p.name}”.`;
            })} />
          ))}
          <Action label="Cancel" disabled={busy} onPress={() => setAdding(null)} />
        </View>
      </Card>
    );
  }

  if (confirm) {
    const entry = confirm.kind === 'entry';
    return (
      <Card>
        <SectionHeading plain>{entry ? 'Remove this entry from Blighted Seed?' : `Remove “${confirm.source.label}” from Blighted Seed?`}</SectionHeading>
        <Text style={ui.muted}>{entry ? 'The original file will stay where it is.' : `Its ${confirm.source.items} entr${confirm.source.items === 1 ? 'y' : 'ies'} will be removed from your library, along with any unlocks and archive for them. Adding the folder again finds them as new, locked entries. The original files will stay where they are.`}</Text>
        <View style={ui.actions}>
          <Action label="Remove" a11yLabel={entry ? 'Confirm remove entry' : 'Confirm remove folder'} disabled={busy} onPress={() => void run(async () => {
            const db = await getDatabase();
            if (confirm.kind === 'entry') await removeItem(db, confirm.item.id);
            else { const uri = await removeSource(db, confirm.source.id); if (uri) { try { seed!.release(uri); } catch { /* already released */ } } }
            setConfirm(null);
            return entry ? 'Entry removed.' : 'Folder removed from your library.';
          })} />
          <Action label="Cancel" disabled={busy} onPress={() => setConfirm(null)} />
        </View>
      </Card>
    );
  }

  const playingItem = playingId ? items.find(i => i.id === playingId) : undefined;

  return (
    <>
      {problem ? <Card><Text accessibilityRole="alert" style={ui.text}>{problem}</Text></Card> : null}
      {status ? <Text accessibilityLiveRegion="polite" style={ui.text}>{status}</Text> : null}
      {player && playingItem ? (
        <Card ornate>
          <SectionHeading>Now playing</SectionHeading>
          <Text accessibilityLiveRegion="polite" style={ui.text}>{playingItem.title ?? playingItem.filename}</Text>
          <Text accessibilityLiveRegion="polite" style={ui.muted}>{playerStatus(player)}</Text>
          {seedSession.queue && (player.count ?? 0) > 1 ? <Text accessibilityLiveRegion="polite" style={ui.muted}>{player.shuffle ? `Shuffled · ${player.count} tracks` : `Track ${(player.index ?? 0) + 1} of ${player.count}`}</Text> : null}
          <View style={ui.actions}>
            {player.playing || player.suppressed || player.lastStop === 'playing' ? <Action label="Stop" a11yLabel="Stop playback" disabled={busy} onPress={() => void stop()} /> : null}
            {seedSession.queue && (player.count ?? 0) > 1 ? (
              <>
                <Action label="Previous" a11yLabel="Previous track" disabled={busy} onPress={() => void transport(() => seed!.previous())} />
                <Action label="Next" a11yLabel="Next track" disabled={busy || !player.hasNext} onPress={() => void transport(() => seed!.next())} />
                <Action label={player.shuffle ? 'Shuffle on' : 'Shuffle off'} a11yLabel={player.shuffle ? 'Turn shuffle off' : 'Turn shuffle on'} disabled={busy} onPress={() => void transport(() => seed!.setShuffle(!player.shuffle))} />
                <Action label={REPEAT_LABEL[player.repeat ?? 'off']} a11yLabel={`${REPEAT_LABEL[player.repeat ?? 'off']}, change`} disabled={busy} onPress={() => void transport(() => seed!.setRepeat(REPEAT_NEXT[player.repeat ?? 'off']))} />
              </>
            ) : null}
          </View>
        </Card>
      ) : null}
      {sources.length > 0 && cstate?.setupDone && collection.length > 0 ? (
        // C22 #1: search sits right below Now playing, above Discovery and Playlists, so it is
        // reachable without scrolling past them. It filters only the folder lists below.
        <Card>
          <SectionHeading plain>Your collection</SectionHeading>
          <Text style={ui.muted}>Searches the titles in your collection.</Text>
          <TextInput
            value={query} onChangeText={q => { setQuery(q); setLimits({}); }} maxLength={MAX_QUERY_CHARS} placeholder="Search your collection"
            placeholderTextColor={colors.placeholder} accessibilityLabel="Search your collection" style={searchStyle}
            autoCorrect={false} autoCapitalize="none" returnKeyType="search"
          />
          {searching && summary ? <Text accessibilityLiveRegion="polite" style={ui.muted}>{summary}</Text> : null}
          {query !== '' ? <Action label="Clear search" disabled={busy} onPress={() => { setQuery(''); setLimits({}); }} /> : null}
        </Card>
      ) : null}
      {sources.length > 0 && cstate && !cstate.setupDone ? (
        <Card ornate>
          <SectionHeading>Choose your starting collection</SectionHeading>
          <Text style={ui.muted}>Pick the entries you start with. Everything else stays locked until you discover it. You do this once.</Text>
          <View style={ui.actions}>
            <Action label="Select all" disabled={busy} onPress={() => setSetupPick(new Set(setupList.map(e => e.id)))} />
            <Action label="Select none" disabled={busy} onPress={() => setSetupPick(new Set())} />
          </View>
          <View style={ui.actions}>
            {setupList.map(e => (
              <ChoiceChip key={e.id} label={e.title} a11yLabel={`Include ${e.title}`} selected={setupPick.has(e.id)} disabled={busy}
                onPress={() => setSetupPick(prev => { const n = new Set(prev); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n; })} />
            ))}
          </View>
          <Action label={`Start with ${setupPick.size}`} a11yLabel="Start my collection" disabled={busy} onPress={() => setSetupConfirm(true)} />
        </Card>
      ) : null}
      {sources.length > 0 && cstate?.setupDone ? (
        <Card ornate>
          <SectionHeading>Discovery</SectionHeading>
          {cstate.offer ? (
            <>
              <Text style={ui.muted}>Choose one to add to your collection. The others stay locked.</Text>
              {cstate.offer.items.map(it => (
                <View key={it.id} style={{ gap: 4, borderTopWidth: 1, borderColor: colors.border, paddingTop: 8 }}>
                  <Text style={ui.text}>{it.title}</Text>
                  <Action label="Choose" a11yLabel={`Choose ${it.title}`} disabled={busy} onPress={() => void choose(cstate.offer!.offerId, it)} />
                </View>
              ))}
              <Text style={ui.muted}>Redraws aren't available yet.</Text>
            </>
          ) : (
            <>
              <Text style={ui.muted}>{`${cstate.unlocked} in your collection · ${cstate.locked} still locked`}</Text>
              {cstate.eligible > 0
                ? <Action label="Discover" a11yLabel="Discover new media" disabled={busy} onPress={() => void discover()} />
                : <Text style={ui.muted}>Nothing can be discovered right now. Locked files must be on this phone to be offered.</Text>}
            </>
          )}
        </Card>
      ) : null}
      {sources.length > 0 && cstate?.setupDone ? (
        <PlaylistsCard playlists={playlists} open={openPl} busy={busy}
          onCreate={createPl}
          onRename={renamePl}
          onPlay={(id, sh) => void playPlaylist(id, sh)}
          onToggleOpen={id => void togglePl(id)}
          onMove={(id, from, to) => void run(async () => { await moveInPlaylist(await getDatabase(), id, from, to, now()); return stopIfPlaying(id); })}
          onRemoveTrack={(id, pos) => void run(async () => { await removeFromPlaylist(await getDatabase(), id, pos, now()); return (await stopIfPlaying(id)) ?? 'Removed from the playlist.'; })}
          onDelete={pl => setConfirm({ kind: 'playlist', playlist: pl })} />
      ) : null}
      {sources.length === 0 ? (
        <Card ornate>
          <EmptyEmblem />
          <SectionHeading>No media yet</SectionHeading>
          <Text style={ui.muted}>Add a folder of music or videos. Everwilt only reads it; your files are never changed, moved or copied.</Text>
        </Card>
      ) : null}
      {sources.length === 0 ? null : sources.map(s => {
        const own = collection.filter(i => i.source_id === s.id);
        const matches = filterByQuery(own, query);
        const shown = matches.slice(0, shownCount(matches.length, limits[s.id]));
        return (
          <Card key={s.id} ornate>
            <SectionHeading>{s.label}</SectionHeading>
            <Text style={ui.muted}>{`${folderCountLine(matches.length, own.length, searching)}${s.connected ? '' : ' · not connected on this phone'}`}</Text>
            {s.connected && own.length === 0 && ornaments ? (
              <Image source={EMPTY_FOLDER} style={{ width: 32, height: 32, tintColor: colors.muted }} accessible={false} importantForAccessibility="no" />
            ) : null}
            <View style={ui.actions}>
              {s.connected
                ? <>
                    <Action label="Rescan" a11yLabel={`Rescan ${s.label}`} disabled={busy} onPress={() => void rescan(s)} />
                    <Action label="Disconnect" a11yLabel={`Disconnect ${s.label}`} disabled={busy} onPress={() => void disconnect(s)} />
                  </>
                : <Action label="Reconnect" a11yLabel={`Reconnect ${s.label}`} disabled={busy} onPress={() => void reconnect(s)} />}
              <Action label="Remove folder" a11yLabel={`Remove folder ${s.label}`} disabled={busy} onPress={() => setConfirm({ kind: 'folder', source: s })} />
            </View>
            {shown.map(it => (
              <View key={it.id} style={{ gap: 4, borderTopWidth: 1, borderColor: colors.border, paddingTop: 8 }}>
                <Text style={ui.text}>{it.title}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {!it.available && ornaments ? (
                    <Image source={UNAVAILABLE} style={{ width: 24, height: 24, tintColor: colors.muted }} accessible={false} importantForAccessibility="no" />
                  ) : null}
                  <Text style={[ui.muted, { flexShrink: 1 }]}>{`${it.kind === 'audio' ? 'Audio' : it.kind === 'video' ? 'Video' : 'Media'}${it.available ? '' : ' · not available — reconnect the folder'}`}</Text>
                </View>
                <View style={ui.actions}>
                  {it.available ? <Action label="Play" a11yLabel={`Play ${it.title}`} disabled={busy} onPress={() => void play(it)} /> : null}
                  <Action label="Add to playlist" a11yLabel={`Add ${it.title} to playlist`} disabled={busy} onPress={() => setAdding(it)} />
                  <Action label="Archive" a11yLabel={`Archive ${it.title}`} disabled={busy} onPress={() => void archive(it)} />
                </View>
              </View>
            ))}
            {matches.length > shown.length ? (
              <>
                <Text style={ui.muted}>{showingLine(shown.length, matches.length, searching)}</Text>
                <Action label={showMoreLabel(matches.length - shown.length)} a11yLabel={`${showMoreLabel(matches.length - shown.length)} from ${s.label}`} disabled={busy}
                  onPress={() => setLimits(prev => ({ ...prev, [s.id]: nextLimit(prev[s.id]) }))} />
              </>
            ) : null}
          </Card>
        );
      })}
      {archived.length ? (
        <Card>
          <SectionHeading plain>{`Archived (${archived.length})`}</SectionHeading>
          <Action label={showArchived ? 'Hide archived' : 'Show archived'} disabled={busy} onPress={() => setShowArchived(v => !v)} />
          {showArchived ? archived.map(e => (
            <View key={e.id} style={{ gap: 4, borderTopWidth: 1, borderColor: colors.border, paddingTop: 8 }}>
              <Text style={ui.text}>{e.title}</Text>
              <Action label="Restore" a11yLabel={`Restore ${e.title}`} disabled={busy} onPress={() => void restore(e)} />
            </View>
          )) : null}
        </Card>
      ) : null}
      <Action label="Add media folder" a11yLabel="Add folder to Blighted Seed" disabled={busy} onPress={() => void addFolder()} />
    </>
  );
}

const searchStyle = { minHeight: minTouch, borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm, paddingHorizontal: space.sm, color: colors.text, backgroundColor: colors.field, ...font.body };
