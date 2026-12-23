import React, { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { PlaylistSummary, PlaylistTrack } from '../seed/playlists';
import { colors, font, minTouch, radius, space } from '../theme';
import { Action, Card, SectionHeading, styles as ui } from '../ui/components';

/**
 * Blighted Seed playlists (owner, 2026-12-21). Presentational: the library screen owns the
 * records, the player and the busy state, and passes the actions in.
 */
export function PlaylistsCard(props: {
  playlists: PlaylistSummary[];
  open: { id: string; tracks: PlaylistTrack[] } | null;
  busy: boolean;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (id: string, name: string) => Promise<boolean>;
  onPlay: (id: string, shuffle: boolean) => void;
  onToggleOpen: (id: string) => void;
  onMove: (id: string, from: number, to: number) => void;
  onRemoveTrack: (id: string, position: number) => void;
  onDelete: (p: PlaylistSummary) => void;
}) {
  const [name, setName] = useState('');
  // Rename draft for the open playlist. C22 #3: it is dropped whenever the open playlist
  // changes (Close, opening another, or deleting it), so an unsaved name never comes back on
  // reopen. A failed rename keeps it, so the owner can correct it and retry.
  const [draft, setDraft] = useState<{ id: string; name: string } | null>(null);
  const { playlists, open, busy } = props;
  const openId = open?.id ?? null;
  useEffect(() => { setDraft(null); }, [openId]);
  return (
    <Card ornate>
      <SectionHeading>Playlists</SectionHeading>
      <TextInput
        value={name} onChangeText={setName} maxLength={255} placeholder="New playlist name" placeholderTextColor={colors.placeholder}
        accessibilityLabel="New playlist name" style={inputStyle} editable={!busy} autoCorrect={false}
      />
      <View style={ui.actions}>
        <Action label="Create playlist" disabled={busy || !name.trim()} onPress={() => void props.onCreate(name).then(ok => { if (ok) setName(''); })} />
      </View>
      {playlists.length === 0 ? <Text style={ui.muted}>No playlists yet. Create one, then use “Add to playlist” on any entry.</Text> : null}
      {playlists.map(p => {
        const isOpen = open?.id === p.id;
        const mine = draft !== null && draft.id === p.id && openId === p.id ? draft : null;
        return (
          <View key={p.id} style={{ gap: 4, borderTopWidth: 1, borderColor: colors.border, paddingTop: 8 }}>
            <Text style={ui.text}>{p.name}</Text>
            <Text style={ui.muted}>{`${p.count} track${p.count === 1 ? '' : 's'}`}</Text>
            <View style={ui.actions}>
              {p.count > 0 ? <Action label="Play" a11yLabel={`Play playlist ${p.name}`} disabled={busy} onPress={() => props.onPlay(p.id, false)} /> : null}
              {p.count > 1 ? <Action label="Shuffle" a11yLabel={`Shuffle playlist ${p.name}`} disabled={busy} onPress={() => props.onPlay(p.id, true)} /> : null}
              <Action label={isOpen ? 'Close' : 'Edit'} a11yLabel={`${isOpen ? 'Close' : 'Edit'} playlist ${p.name}`} disabled={busy} onPress={() => props.onToggleOpen(p.id)} />
              <Action label="Delete" a11yLabel={`Delete playlist ${p.name}`} disabled={busy} onPress={() => props.onDelete(p)} />
            </View>
            {isOpen ? (
              <View style={{ gap: 4 }}>
                <Text style={ui.muted} importantForAccessibility="no">Playlist name</Text>
                <TextInput
                  value={mine ? mine.name : p.name} onChangeText={v => setDraft({ id: p.id, name: v })} maxLength={255}
                  placeholder="Playlist name" placeholderTextColor={colors.placeholder} accessibilityLabel={`Name of playlist ${p.name}`}
                  style={inputStyle} editable={!busy} autoCorrect={false}
                />
                <View style={ui.actions}>
                  <Action label="Rename" a11yLabel={`Rename playlist ${p.name}`}
                    disabled={busy || !mine || !mine.name.trim() || mine.name.trim() === p.name}
                    onPress={() => { if (mine) void props.onRename(p.id, mine.name).then(ok => { if (ok) setDraft(null); }); }} />
                </View>
              </View>
            ) : null}
            {isOpen ? open!.tracks.map((t, i) => (
              <View key={`${t.position}`} style={{ gap: 2, paddingLeft: 8 }}>
                <Text style={ui.text}>{`${i + 1}. ${t.title}${t.available ? '' : ' · not available on this phone'}`}</Text>
                <View style={ui.actions}>
                  {i > 0 ? <Action label="Up" a11yLabel={`Move track ${i + 1}, ${t.title}, up`} disabled={busy} onPress={() => props.onMove(p.id, i, i - 1)} /> : null}
                  {i < open!.tracks.length - 1 ? <Action label="Down" a11yLabel={`Move track ${i + 1}, ${t.title}, down`} disabled={busy} onPress={() => props.onMove(p.id, i, i + 1)} /> : null}
                  <Action label="Remove" a11yLabel={`Remove track ${i + 1}, ${t.title}, from ${p.name}`} disabled={busy} onPress={() => props.onRemoveTrack(p.id, t.position)} />
                </View>
              </View>
            )) : null}
            {isOpen && open!.tracks.length === 0 ? <Text style={ui.muted}>Empty. Use “Add to playlist” on an entry below.</Text> : null}
          </View>
        );
      })}
    </Card>
  );
}

const inputStyle = { minHeight: minTouch, borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm, paddingHorizontal: space.sm, color: colors.text, backgroundColor: colors.field, ...font.body };
