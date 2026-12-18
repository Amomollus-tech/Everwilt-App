import { EmptyEmblem } from '../ui/ornaments';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import {
  CalendarDataError, cancelOccurrence, createEvent, deleteEvent, getEvent, listOccurrences, replaceOccurrence, updateEvent,
  type EventInput, type EventRecord, type Occurrence,
} from '../calendar/store';
import { addDays, compareDates, formatDate, formatLocal, startOfDay, toLocal, type CivilDate } from '../calendar/time';
import { countsByDate, dateLabel, groupAgenda, monthGrid, monthName, shiftMonth, timeLabel, todayIn } from '../calendar/view';
import { getDatabase } from '../storage';
import { colors, font, minTouch, radius, space } from '../theme';
import { Action, Card, styles as ui } from '../ui/components';
import { draftFromInput, EventEditor, newDraft } from './EventEditor';

const DISPLAY_TZ = 'America/New_York'; // C3 default display zone; configurable later
const AGENDA_DAYS = 31;
const WEEK_HEAD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type Editor =
  | { mode: 'new'; date: string }
  | { mode: 'edit'; event: EventRecord }
  | { mode: 'occurrence'; series: EventRecord; occ: Occurrence }
  | { mode: 'scope'; series: EventRecord; occ: Occurrence };

export function CalendarScreen() {
  const tz = DISPLAY_TZ;
  const [today, setToday] = useState<CivilDate>(() => todayIn(tz));
  const [selected, setSelected] = useState<CivilDate>(() => todayIn(tz));
  const [mode, setMode] = useState<'agenda' | 'month'>('agenda');
  const [ym, setYm] = useState(() => ({ y: todayIn(tz).y, m: todayIn(tz).m }));
  const [occ, setOcc] = useState<Occurrence[] | null>(null);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState('');

  // Recompute "today" when the app returns to the foreground (and so across midnight).
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s === 'active') setToday(todayIn(tz)); });
    const t = setInterval(() => setToday(cur => { const n = todayIn(tz); return compareDates(n, cur) === 0 ? cur : n; }), 60_000);
    return () => { sub.remove(); clearInterval(t); };
  }, [tz]);

  const grid = useMemo(() => monthGrid(ym.y, ym.m), [ym]);
  const range = useMemo(() => {
    const a = grid[0].date, b = addDays(grid[41].date, 1);
    const s = compareDates(selected, a) < 0 ? selected : a;
    const eAgenda = addDays(selected, AGENDA_DAYS);
    const e = compareDates(eAgenda, b) > 0 ? eAgenda : b;
    return { from: startOfDay(s, tz), to: startOfDay(e, tz) };
  }, [grid, selected, tz]);

  const load = useCallback(async () => {
    setError('');
    try {
      setOcc(await listOccurrences(await getDatabase(), range.from, range.to, tz));
    } catch (e) {
      setOcc(null);
      setError(e instanceof CalendarDataError
        ? 'Some calendar data could not be read. It has not been changed. Restore from a backup if this continues.'
        : 'The calendar could not be loaded. Nothing was changed. Try again.');
    }
  }, [range, tz]);

  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => (occ ? countsByDate(occ, tz) : new Map<string, number>()), [occ, tz]);
  const agenda = useMemo(() => (occ ? groupAgenda(occ, selected, mode === 'agenda' ? AGENDA_DAYS : 1, tz) : []), [occ, selected, mode, tz]);

  const done = async (msg: string) => { setEditor(null); setNotice(msg); await load(); };
  const now = () => new Date().toISOString();

  const openOccurrence = async (o: Occurrence) => {
    try {
      const db = await getDatabase();
      const ev = await getEvent(db, o.eventId);
      if (!ev) { await load(); return; }
      setNotice('');
      setEditor(o.recurring ? { mode: 'scope', series: ev, occ: o } : { mode: 'edit', event: ev });
    } catch { setError('That event could not be opened.'); }
  };

  if (editor?.mode === 'scope') {
    return (
      <Card>
        <Text accessibilityRole="header" style={ui.heading}>{editor.series.title}</Text>
        <Text style={ui.text}>This event repeats. What do you want to change?</Text>
        <View style={ui.actions}>
          <Action label="This occurrence" onPress={() => setEditor({ mode: 'occurrence', series: editor.series, occ: editor.occ })} />
          <Action label="Entire series" onPress={() => setEditor({ mode: 'edit', event: editor.series })} />
          <Action label="Cancel" onPress={() => setEditor(null)} />
        </View>
      </Card>
    );
  }

  if (editor) {
    if (editor.mode === 'new') {
      return <EventEditor title="New event" initial={newDraft(editor.date, tz)} displayTz={tz} onCancel={() => setEditor(null)}
        onSave={async (input: EventInput) => { await createEvent(await getDatabase(), input, { id: Crypto.randomUUID(), now: now() }); await done('Event saved.'); }} />;
    }
    if (editor.mode === 'edit') {
      const ev = editor.event;
      return <EventEditor title={ev.rule ? 'Edit series' : 'Edit event'} initial={draftFromInput(ev)} displayTz={tz} onCancel={() => setEditor(null)}
        lockRepeat={ev.seriesId !== null}
        deleteLabel={ev.rule ? 'Delete the entire series, including past occurrences and any edited or cancelled ones.' : 'Delete this event.'}
        onDelete={async () => { await deleteEvent(await getDatabase(), ev.id, ev.revision); await done(ev.rule ? 'Series deleted.' : 'Event deleted.'); }}
        onSave={async (input, { discardExceptions }) => { await updateEvent(await getDatabase(), ev.id, ev.revision, input, { now: now(), discardExceptions }); await done('Event saved.'); }} />;
    }
    const { series, occ: o } = editor;
    const start = toLocal(o.start, series.kind === 'timed' ? series.tz : tz);
    const initialInput: EventInput = series.kind === 'timed'
      ? { kind: 'timed', title: series.title, notes: series.notes, location: series.location, startLocal: formatLocal(start), tz: series.tz, durationMin: series.durationMin, rule: null }
      : { kind: 'allday', title: series.title, notes: series.notes, location: series.location, startDate: o.date ? formatDate(o.date) : formatDate(start), spanDays: series.spanDays, rule: null };
    return <EventEditor title="Edit this occurrence" initial={draftFromInput(initialInput)} displayTz={tz} lockRepeat onCancel={() => setEditor(null)}
      deleteLabel="Delete only this occurrence. The rest of the series stays."
      onDelete={async () => { await cancelOccurrence(await getDatabase(), series.id, o.key); await done('Occurrence deleted.'); }}
      onSave={async input => { await replaceOccurrence(await getDatabase(), series.id, o.key, input, { id: Crypto.randomUUID(), now: now() }); await done('Occurrence saved.'); }} />;
  }

  const selectedKey = formatDate(selected);
  return (
    <>
      <View style={s.toolbar}>
        <Seg label="Agenda" selected={mode === 'agenda'} onPress={() => setMode('agenda')} />
        <Seg label="Month" selected={mode === 'month'} onPress={() => setMode('month')} />
        <Action label="Today" onPress={() => { setSelected(today); setYm({ y: today.y, m: today.m }); }} />
        <Action label="Add event" onPress={() => setEditor({ mode: 'new', date: selectedKey })} />
      </View>
      {notice ? <Text accessibilityLiveRegion="polite" style={ui.muted}>{notice}</Text> : null}
      {error ? (
        <Card><Text accessibilityRole="alert" style={ui.text}>{error}</Text><Action label="Try again" onPress={() => void load()} /></Card>
      ) : null}

      {mode === 'month' ? (
        <Card>
          <View style={s.monthHead}>
            <Action label="‹" a11yLabel="Previous month" onPress={() => setYm(shiftMonth(ym.y, ym.m, -1))} />
            <Text accessibilityRole="header" style={ui.heading}>{`${monthName(ym.m)} ${ym.y}`}</Text>
            <Action label="›" a11yLabel="Next month" onPress={() => setYm(shiftMonth(ym.y, ym.m, 1))} />
          </View>
          <View style={s.week}>{WEEK_HEAD.map(w => <Text key={w} style={s.weekday}>{w}</Text>)}</View>
          {Array.from({ length: 6 }, (_, row) => (
            <View key={row} style={s.week}>
              {grid.slice(row * 7, row * 7 + 7).map(c => {
                const k = formatDate(c.date);
                const n = counts.get(k) ?? 0;
                const isToday = compareDates(c.date, today) === 0;
                const isSel = k === selectedKey;
                return (
                  <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: isSel }}
                    accessibilityLabel={`${dateLabel(c.date)}${isToday ? ', today' : ''}${n ? `, ${n} event${n === 1 ? '' : 's'}` : ', no events'}`}
                    onPress={() => setSelected(c.date)} style={[s.cell, isSel && s.cellSel, isToday && s.cellToday]}>
                    <Text style={[s.cellNum, !c.inMonth && s.offMonth, isSel && s.cellNumSel]}>{c.date.d}</Text>
                    <Text style={[s.dot, isSel && s.cellNumSel]}>{n ? (n > 3 ? '•••+' : '•'.repeat(n)) : ' '}</Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </Card>
      ) : null}

      {occ === null && !error ? <Text style={ui.muted}>Loading calendar…</Text> : null}
      {occ !== null && agenda.length === 0 ? (
        <Card><EmptyEmblem size={64} /><Text style={ui.text}>{mode === 'agenda' ? 'No events in the next 31 days.' : `No events on ${dateLabel(selected)}.`}</Text></Card>
      ) : null}
      {agenda.map(day => (
        <Card key={formatDate(day.date)}>
          <Text accessibilityRole="header" style={ui.heading}>{`${dateLabel(day.date)}${compareDates(day.date, today) === 0 ? ' · Today' : ''}`}</Text>
          {day.items.map(o => (
            <Pressable key={`${o.eventId}|${o.key}|${formatDate(day.date)}`} accessibilityRole="button"
              accessibilityLabel={`${o.title}, ${o.allDay ? 'all day' : `${timeLabel(o.start, tz)} to ${timeLabel(o.end, tz)}`}${o.continued ? ', continued' : ''}${o.recurring ? ', repeats' : ''}`}
              onPress={() => void openOccurrence(o)} style={({ pressed }) => [s.item, pressed && s.itemPressed]}>
              <Text style={s.itemTime}>{o.allDay ? 'All day' : o.continued ? `until ${timeLabel(o.end, tz)}` : `${timeLabel(o.start, tz)}–${timeLabel(o.end, tz)}`}</Text>
              <Text style={ui.text}>{`${o.title}${o.recurring ? '  ↻' : ''}`}</Text>
            </Pressable>
          ))}
        </Card>
      ))}
      <Text style={ui.muted}>{`Times shown in ${tz}.`}</Text>
    </>
  );
}

function Seg({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label} view`} accessibilityState={{ selected }} onPress={onPress} style={[s.seg, selected && s.segOn]}>
      <Text style={[s.segText, selected && s.segTextOn]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, alignItems: 'center' },
  seg: { minHeight: minTouch, paddingHorizontal: space.md, justifyContent: 'center', borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderInteractive },
  segOn: { backgroundColor: colors.accent, borderColor: colors.focus },
  segText: { color: colors.text, ...font.button },
  segTextOn: { color: colors.onAccent },
  monthHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', color: colors.muted, ...font.nav },
  cell: { flex: 1, minHeight: minTouch, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, borderWidth: 1, borderColor: 'transparent' },
  cellSel: { backgroundColor: colors.accent },
  cellToday: { borderColor: colors.accent2, borderWidth: 2 },
  cellNum: { color: colors.text, ...font.button },
  cellNumSel: { color: colors.onAccent },
  offMonth: { color: colors.muted, opacity: 0.6 },
  dot: { color: colors.accent2, fontSize: 10, lineHeight: 12 },
  item: { minHeight: minTouch, paddingVertical: space.xs, borderTopWidth: 1, borderColor: colors.border, gap: 2 },
  itemPressed: { backgroundColor: colors.elevated },
  itemTime: { color: colors.accent, ...font.secondary },
});
