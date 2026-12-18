import { EmptyEmblem } from '../ui/ornaments';
import { RecordsBudgetError } from '../budget';
import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import {
  createEntry, createTag, deleteEntry, deleteTag, getEntry, LibraryLimitError, LibraryStaleError, LibraryValidationError, listTags, renameTag,
  searchEntries, updateEntry, urlHost, validateTagLabel, type Cursor, type Entry, type SortKey, type Tag,
} from '../library/store';
import { getDatabase } from '../storage';
import { colors, font, minTouch, radius, space } from '../theme';
import { Action, Card, styles as ui } from '../ui/components';

type View_ = { kind: 'list' } | { kind: 'detail'; id: string } | { kind: 'edit'; entry: Entry | null } | { kind: 'tags' };
const SORTS: { key: SortKey; label: string }[] = [
  { key: 'updated', label: 'Recently updated' }, { key: 'added', label: 'Recently added' }, { key: 'title-asc', label: 'Title A–Z' }, { key: 'title-desc', label: 'Title Z–A' },
];

function Chip({ label, selected, onPress, a11y }: { label: string; selected: boolean; onPress: () => void; a11y?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y ?? label} accessibilityState={{ selected }} onPress={onPress} style={[s.chip, selected && s.chipOn]}>
      <Text style={[s.chipText, selected && s.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Field({ label, value, onChange, multiline }: { label: string; value: string; onChange: (v: string) => void; multiline?: boolean }) {
  return (
    <View style={{ gap: space.xxs }}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} multiline={multiline} autoCapitalize={label.includes('address') ? 'none' : 'sentences'}
        style={[s.input, multiline && { minHeight: 120, textAlignVertical: 'top' }]} placeholderTextColor={colors.muted} />
    </View>
  );
}

export function LibraryScreen() {
  const [view, setView] = useState<View_>({ kind: 'list' });
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [sort, setSort] = useState<SortKey>('updated');
  const [tags, setTags] = useState<Tag[]>([]);
  const [items, setItems] = useState<Awaited<ReturnType<typeof searchEntries>>['entries'] | null>(null);
  const [next, setNext] = useState<Cursor>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const reqId = React.useRef(0);

  const load = useCallback(async (after: Cursor = null) => {
    const my = ++reqId.current; // drop stale results from earlier keystrokes
    setError('');
    try {
      const db = await getDatabase();
      const [pg, tg] = await Promise.all([searchEntries(db, { text: query, tagIds: tagFilter, sort, after }), listTags(db)]);
      if (my !== reqId.current) return;
      setTags(tg);
      setTagFilter(f => f.filter(id => tg.some(t => t.id === id)));
      setItems(cur => (after && cur ? [...cur, ...pg.entries] : pg.entries));
      setNext(pg.next);
    } catch (e) {
      if (my !== reqId.current) return;
      setItems(null);
      setError(e instanceof LibraryValidationError ? e.message : 'Your library could not be loaded.');
    }
  }, [query, tagFilter, sort]);

  useEffect(() => { if (view.kind === 'list') void load(); }, [load, view.kind]);

  if (view.kind === 'detail') return <Detail id={view.id} notice={notice} onBack={() => { setNotice(''); setView({ kind: 'list' }); }} onEdit={e => setView({ kind: 'edit', entry: e })} onDeleted={() => { setNotice('Entry deleted.'); setView({ kind: 'list' }); }} />;
  if (view.kind === 'edit') return <Editor entry={view.entry} onDone={(msg, id) => { setNotice(msg); setView(id ? { kind: 'detail', id } : { kind: 'list' }); }} onCancel={() => setView(view.entry ? { kind: 'detail', id: view.entry.id } : { kind: 'list' })} />;
  if (view.kind === 'tags') return <ManageTags onBack={() => setView({ kind: 'list' })} />;

  const filtering = query.trim() !== '' || tagFilter.length > 0;
  return (
    <>
      <View style={s.row}>
        <Action label="Add entry" onPress={() => { setNotice(''); setView({ kind: 'edit', entry: null }); }} />
        <Action label="Manage tags" onPress={() => setView({ kind: 'tags' })} />
      </View>
      <TextInput accessibilityLabel="Search library" placeholder="Search" placeholderTextColor={colors.muted} value={query} onChangeText={setQuery} style={s.input} />
      {tags.length ? (
        <View style={s.chips}>
          {tags.map(t => <Chip key={t.id} label={t.label} a11y={`Filter by tag ${t.label}`} selected={tagFilter.includes(t.id)} onPress={() => setTagFilter(f => (f.includes(t.id) ? f.filter(x => x !== t.id) : [...f, t.id]))} />)}
          {tagFilter.length ? <Action label="Clear filters" onPress={() => setTagFilter([])} /> : null}
        </View>
      ) : null}
      <View style={s.chips}>{SORTS.map(o => <Chip key={o.key} label={o.label} a11y={`Sort by ${o.label}`} selected={sort === o.key} onPress={() => setSort(o.key)} />)}</View>
      {notice ? <Text accessibilityLiveRegion="polite" style={ui.muted}>{notice}</Text> : null}
      {error ? <Card><Text accessibilityRole="alert" style={ui.text}>{error}</Text><Action label="Retry" onPress={() => void load()} /></Card> : null}
      {items === null && !error ? <Text style={ui.muted}>Loading library…</Text> : null}
      {items && items.length === 0 ? (
        <Card>
          {!filtering ? <EmptyEmblem /> : null}
          <Text style={ui.heading}>{filtering ? 'No matching entries' : 'Your library is empty'}</Text>
          <Text style={ui.muted}>{filtering ? 'Try another search or clear your filters.' : 'Add a note or reference to keep it here.'}</Text>
          {filtering ? <Action label="Clear search and filters" onPress={() => { setQuery(''); setTagFilter([]); }} /> : <Action label="Add entry" onPress={() => setView({ kind: 'edit', entry: null })} />}
        </Card>
      ) : null}
      {items?.map(e => (
        <Pressable key={e.id} accessibilityRole="button" accessibilityLabel={`${e.title}${e.summary ? `. ${e.summary}` : ''}`} onPress={() => { setNotice(''); setView({ kind: 'detail', id: e.id }); }}
          style={({ pressed }) => [s.card, pressed && { backgroundColor: colors.elevated }]}>
          <Text style={ui.heading}>{e.title}</Text>
          {e.summary ? <Text style={ui.muted} numberOfLines={2}>{e.summary}</Text> : null}
          {e.sourceLabel ? <Text style={ui.muted}>{e.sourceLabel}</Text> : null}
          {e.tagLabels.length ? <Text style={s.tags}>{e.tagLabels.slice(0, 3).join(' · ')}{e.tagLabels.length > 3 ? ` +${e.tagLabels.length - 3}` : ''}</Text> : null}
        </Pressable>
      ))}
      {next ? <Action label="Show more" onPress={() => void load(next)} /> : null}
    </>
  );
}

function Detail({ id, notice, onBack, onEdit, onDeleted }: { id: string; notice: string; onBack: () => void; onEdit: (e: Entry) => void; onDeleted: () => void }) {
  const [e, setE] = useState<Entry | null | undefined>(undefined);
  const [tags, setTags] = useState<Tag[]>([]);
  const [confirm, setConfirm] = useState<'delete' | 'link' | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { void (async () => {
    try { const db = await getDatabase(); const [entry, tg] = await Promise.all([getEntry(db, id), listTags(db)]); setTags(tg); setE(entry); }
    catch { setE(null); setProblem('This entry could not be loaded.'); }
  })(); }, [id]);
  if (e === undefined) return <Text style={ui.muted}>Loading…</Text>;
  if (e === null) return <Card><Text style={ui.text}>{problem || 'This entry no longer exists.'}</Text><Action label="Back to library" onPress={onBack} /></Card>;
  if (confirm === 'delete') {
    return (
      <Card>
        <Text accessibilityRole="header" style={ui.heading}>Delete this entry?</Text>
        <Text style={ui.text}>This removes the entry and its tags from your library. Other entries and tags will stay.</Text>
        <View style={ui.actions}>
          <Action label="Cancel" onPress={() => setConfirm(null)} />
          <Action label="Delete entry" onPress={() => void (async () => {
            try { await deleteEntry(await getDatabase(), e.id, e.revision); onDeleted(); }
            catch (err) { setConfirm(null); setProblem(err instanceof LibraryStaleError ? err.message : 'The entry could not be deleted. Try again.'); }
          })()} />
        </View>
      </Card>
    );
  }
  if (confirm === 'link' && e.sourceUrl) {
    return (
      <Card>
        <Text accessibilityRole="header" style={ui.heading}>Open link?</Text>
        <Text style={ui.text}>{`This opens ${urlHost(e.sourceUrl)} outside Everwilt.`}</Text>
        <View style={ui.actions}>
          <Action label="Cancel" onPress={() => setConfirm(null)} />
          <Action label="Open link" onPress={() => { setConfirm(null); void Linking.openURL(e.sourceUrl!).catch(() => setProblem('The link could not be opened.')); }} />
        </View>
      </Card>
    );
  }
  const labels = e.tagIds.map(t => tags.find(x => x.id === t)?.label).filter(Boolean) as string[];
  return (
    <>
      {notice ? <Text accessibilityLiveRegion="polite" style={ui.muted}>{notice}</Text> : null}
      <Card>
        <Text accessibilityRole="header" style={ui.heading}>{e.title}</Text>
        {e.summary ? <Text style={ui.text}>{e.summary}</Text> : null}
        {e.notes ? <Text style={ui.muted} selectable>{e.notes}</Text> : null}
        {e.sourceLabel ? <Text style={ui.muted}>{`Source: ${e.sourceLabel}`}</Text> : null}
        {e.sourceUrl ? <Action label={`Open link (${urlHost(e.sourceUrl)})`} onPress={() => setConfirm('link')} /> : null}
        {labels.length ? <Text style={s.tags}>{labels.join(' · ')}</Text> : null}
        <Text style={ui.muted}>{`Added ${new Date(e.createdAt).toLocaleDateString()} · Updated ${new Date(e.updatedAt).toLocaleDateString()}`}</Text>
      </Card>
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
      <View style={ui.actions}>
        <Action label="Edit" onPress={() => onEdit(e)} />
        <Action label="Delete" onPress={() => setConfirm('delete')} />
        <Action label="Back to library" onPress={onBack} />
      </View>
    </>
  );
}

function Editor({ entry, onDone, onCancel }: { entry: Entry | null; onDone: (msg: string, id?: string) => void; onCancel: () => void }) {
  const initial = { title: entry?.title ?? '', summary: entry?.summary ?? '', notes: entry?.notes ?? '', sourceLabel: entry?.sourceLabel ?? '', sourceUrl: entry?.sourceUrl ?? '', tagIds: entry?.tagIds ?? [] };
  const [d, setD] = useState(initial);
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [staged, setStaged] = useState<{ tempId: string; label: string }[]>([]); // new tags created only on Save
  const [newTag, setNewTag] = useState('');
  const [problem, setProblem] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void (async () => { try { setAllTags(await listTags(await getDatabase())); } catch { /* list shows errors */ } })(); }, []);
  const dirty = JSON.stringify(d) !== JSON.stringify(initial) || staged.length > 0;
  const set = (p: Partial<typeof d>) => { setD(x => ({ ...x, ...p })); setProblem(''); };

  const save = async () => {
    setBusy(true);
    try {
      const db = await getDatabase();
      const ids = [...d.tagIds];
      for (const st of staged) {
        if (!ids.includes(st.tempId)) continue;
        const realId = Crypto.randomUUID();
        const created = await createTag(db, st.label, realId);
        ids[ids.indexOf(st.tempId)] = realId;
        // Created now: switch the draft to the real tag so a retry doesn't recreate it.
        setStaged(x => x.filter(y => y.tempId !== st.tempId));
        setAllTags(x => [...x, created]);
        setD(x => ({ ...x, tagIds: x.tagIds.map(t => (t === st.tempId ? realId : t)) }));
      }
      const input = { title: d.title, summary: d.summary || null, notes: d.notes || null, sourceLabel: d.sourceLabel || null, sourceUrl: d.sourceUrl || null, tagIds: ids };
      const saved = entry ? await updateEntry(db, entry.id, entry.revision, input, { now: new Date().toISOString() })
        : await createEntry(db, input, { id: Crypto.randomUUID(), now: new Date().toISOString() });
      onDone('Entry saved.', saved.id);
    } catch (e) {
      setProblem(e instanceof LibraryValidationError || e instanceof LibraryLimitError || e instanceof LibraryStaleError || e instanceof RecordsBudgetError ? e.message : 'The entry could not be saved. Your draft is still here.');
    } finally {
      setBusy(false);
    }
  };

  if (confirmDiscard) {
    return (
      <Card>
        <Text accessibilityRole="header" style={ui.heading}>Discard unsaved changes?</Text>
        <View style={ui.actions}><Action label="Keep editing" onPress={() => setConfirmDiscard(false)} /><Action label="Discard" onPress={onCancel} /></View>
      </Card>
    );
  }
  const tagOptions = [...allTags.map(t => ({ id: t.id, label: t.label })), ...staged.map(st => ({ id: st.tempId, label: `${st.label} (new)` }))];
  return (
    <>
      <Card>
        <Text accessibilityRole="header" style={ui.heading}>{entry ? 'Edit entry' : 'New entry'}</Text>
        <Field label="Title" value={d.title} onChange={v => set({ title: v })} />
        <Field label="Summary (optional)" value={d.summary} onChange={v => set({ summary: v })} />
        <Field label="Notes (optional)" value={d.notes} onChange={v => set({ notes: v })} multiline />
        <Field label="Source (optional)" value={d.sourceLabel} onChange={v => set({ sourceLabel: v })} />
        <Field label="Web address (optional)" value={d.sourceUrl} onChange={v => set({ sourceUrl: v })} />
      </Card>
      <Card>
        <Text style={ui.heading}>Tags</Text>
        {tagOptions.length === 0 ? <Text style={ui.muted}>No tags yet. Create a tag to organize your entries.</Text> : null}
        <View style={s.chips}>
          {tagOptions.map(t => <Chip key={t.id} label={t.label} a11y={`Tag ${t.label}`} selected={d.tagIds.includes(t.id)} onPress={() => set({ tagIds: d.tagIds.includes(t.id) ? d.tagIds.filter(x => x !== t.id) : [...d.tagIds, t.id] })} />)}
        </View>
        <Field label="New tag" value={newTag} onChange={setNewTag} />
        <Action label="Add tag" onPress={() => {
          try {
            const v = validateTagLabel(newTag);
            if (allTags.some(t => t.label.normalize('NFC').toLowerCase() === v.key) || staged.some(st => st.label.normalize('NFC').toLowerCase() === v.key)) { setProblem('A tag with this name already exists.'); return; }
            const tempId = `new:${Crypto.randomUUID()}`;
            setStaged(x => [...x, { tempId, label: v.label }]);
            set({ tagIds: [...d.tagIds, tempId] });
            setNewTag('');
          } catch (e) { setProblem(e instanceof Error ? e.message : 'Invalid tag'); }
        }} />
      </Card>
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
      <View style={ui.actions}>
        <Action label="Save" disabled={busy} onPress={() => void save()} />
        <Action label="Cancel" disabled={busy} onPress={() => (dirty ? setConfirmDiscard(true) : onCancel())} />
      </View>
    </>
  );
}

function ManageTags({ onBack }: { onBack: () => void }) {
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState<Tag | null>(null);
  const [problem, setProblem] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const reload = async () => { try { setTags(await listTags(await getDatabase())); } catch { setProblem('Tags could not be loaded.'); } };
  useEffect(() => { void reload(); }, []);
  if (confirmDel) {
    return (
      <Card>
        <Text accessibilityRole="header" style={ui.heading}>{`Remove “${confirmDel.label}”?`}</Text>
        <Text style={ui.text}>{`Remove this tag from ${confirmDel.count} entr${confirmDel.count === 1 ? 'y' : 'ies'}? The entries will stay in your library.`}</Text>
        <View style={ui.actions}>
          <Action label="Cancel" onPress={() => setConfirmDel(null)} />
          <Action label="Remove tag" onPress={() => void (async () => { try { await deleteTag(await getDatabase(), confirmDel.id); } catch { setProblem('The tag could not be removed.'); } setConfirmDel(null); await reload(); })()} />
        </View>
      </Card>
    );
  }
  return (
    <>
      <Card>
        <Text accessibilityRole="header" style={ui.heading}>Tags</Text>
        {tags && tags.length === 0 ? <Text style={ui.muted}>No tags yet. Create a tag to organize your entries.</Text> : null}
        {tags?.map(t => editing?.id === t.id ? (
          <View key={t.id} style={{ gap: space.xs }}>
            <Field label={`Rename ${t.label}`} value={editing.label} onChange={v => setEditing({ id: t.id, label: v })} />
            <View style={ui.actions}>
              <Action label="Save name" onPress={() => void (async () => { try { await renameTag(await getDatabase(), t.id, editing.label); setEditing(null); setProblem(''); await reload(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not rename'); } })()} />
              <Action label="Cancel" onPress={() => setEditing(null)} />
            </View>
          </View>
        ) : (
          <View key={t.id} style={s.tagRow}>
            <Text style={[ui.text, { flex: 1 }]}>{`${t.label} (${t.count})`}</Text>
            <Action label="Rename" a11yLabel={`Rename tag ${t.label}`} onPress={() => setEditing({ id: t.id, label: t.label })} />
            <Action label="Remove" a11yLabel={`Remove tag ${t.label}`} onPress={() => setConfirmDel(t)} />
          </View>
        ))}
        <Field label="New tag" value={newLabel} onChange={setNewLabel} />
        <Action label="Create tag" onPress={() => void (async () => { try { await createTag(await getDatabase(), newLabel, Crypto.randomUUID()); setNewLabel(''); setProblem(''); await reload(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not create tag'); } })()} />
      </Card>
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
      <Action label="Back to library" onPress={onBack} />
    </>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  label: { color: colors.text, ...font.button },
  input: { minHeight: minTouch, color: colors.text, ...font.body, borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm, paddingHorizontal: space.sm, backgroundColor: colors.bg },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chip: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: space.sm, justifyContent: 'center', alignItems: 'center', borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderInteractive },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.focus },
  chipText: { color: colors.text, ...font.button },
  chipTextOn: { color: colors.onAccent },
  card: { backgroundColor: colors.panel, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: space.md, gap: space.xxs },
  tags: { color: colors.accent2, ...font.secondary },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' },
});
