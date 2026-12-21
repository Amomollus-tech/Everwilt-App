import { RecordsBudgetError } from '../budget';
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { expand, type Freq, type Rule } from '../calendar/recurrence';
import {
  AmbiguousTimeError, CalendarValidationError, ExceptionsWouldBeOrphanedError, NonexistentTimeError, StaleEditError,
  validateEventInput, type EventInput,
} from '../calendar/store';
import { addDays, formatDate, offsetMinutes, parseDate, parseLocal, resolveLocal, startOfDay, toLocal, weekdayMon0, type Fold } from '../calendar/time';
import { dateLabel, shortDateLabel, timeLabel } from '../calendar/view';
import { colors, font, minTouch, radius, space } from '../theme';
import { Action, Card, styles as ui, SectionHeading } from '../ui/components';

type RepeatKind = 'never' | Freq;
type EndKind = 'never' | 'count' | 'until';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export type Draft = {
  title: string; allDay: boolean; date: string; time: string; durationMin: string; spanDays: string;
  tz: string; fold: Fold | null; repeat: RepeatKind; interval: string; byDay: number[];
  end: EndKind; count: string; until: string; notes: string; location: string;
};

export function draftFromInput(e: EventInput): Draft {
  const r = e.rule ?? null;
  const base = { title: e.title, notes: e.notes ?? '', location: e.location ?? '', repeat: (r?.freq ?? 'never') as RepeatKind, interval: String(r?.interval ?? 1), byDay: r?.byDay ?? [], end: (r?.count !== undefined ? 'count' : r?.until !== undefined ? 'until' : 'never') as EndKind, count: String(r?.count ?? 10), until: '' };
  if (e.kind === 'timed') {
    const until = typeof r?.until === 'number' ? formatDate(toLocal(r.until, e.tz)) : '';
    return { ...base, until, allDay: false, date: e.startLocal.slice(0, 10), time: e.startLocal.slice(11), durationMin: String(e.durationMin), spanDays: '1', tz: e.tz, fold: e.fold ?? null };
  }
  const until = r?.until && typeof r.until === 'object' ? formatDate(r.until) : '';
  return { ...base, until, allDay: true, date: e.startDate, time: '09:00', durationMin: '60', spanDays: String(e.spanDays), tz: 'UTC', fold: null };
}

export function newDraft(date: string, tz: string): Draft {
  return { title: '', allDay: false, date, time: '09:00', durationMin: '60', spanDays: '1', tz, fold: null, repeat: 'never', interval: '1', byDay: [], end: 'never', count: '10', until: '', notes: '', location: '' };
}

/** Builds the stored input; throws CalendarValidationError with a field for inline display. */
export function inputFromDraft(d: Draft, displayTz: string): EventInput {
  const int = (s: string, field: string) => { if (!/^\d+$/.test(s.trim())) throw new CalendarValidationError(field, 'Enter a whole number'); return Number(s.trim()); };
  let rule: Rule | null = null;
  const start = parseDate(d.date);
  if (!start) throw new CalendarValidationError('date', 'Enter a date as YYYY-MM-DD');
  if (d.repeat !== 'never') {
    rule = { freq: d.repeat, interval: int(d.interval, 'interval') };
    if (d.repeat === 'WEEKLY') rule.byDay = d.byDay.length ? [...d.byDay].sort() : [weekdayMon0(start)];
    if (d.repeat === 'MONTHLY') rule.byMonthDay = start.d;
    if (d.repeat === 'YEARLY') rule.byMonth = start.m;
    if (d.end === 'count') rule.count = int(d.count, 'count');
    if (d.end === 'until') {
      const u = parseDate(d.until);
      if (!u) throw new CalendarValidationError('until', 'Enter an end date as YYYY-MM-DD');
      // "Ends on" a date includes that whole date in the series' zone.
      rule.until = d.allDay ? u : startOfDay(addDays(u, 1), d.tz || displayTz) - 1;
    }
  }
  const common = { title: d.title, notes: d.notes, location: d.location, rule };
  if (d.allDay) return { kind: 'allday', ...common, startDate: d.date, spanDays: int(d.spanDays, 'spanDays') };
  return { kind: 'timed', ...common, startLocal: `${d.date}T${d.time}`, tz: d.tz || displayTz, fold: d.fold ?? undefined, durationMin: int(d.durationMin, 'durationMin') };
}

function Field({ label, value, onChange, keyboard, placeholder, multiline }: { label: string; value: string; onChange: (v: string) => void; keyboard?: 'default' | 'number-pad'; placeholder?: string; multiline?: boolean }) {
  return (
    <View style={{ gap: space.xxs }}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} keyboardType={keyboard ?? 'default'} placeholder={placeholder} placeholderTextColor={colors.placeholder}
        multiline={multiline} style={[s.input, multiline && { minHeight: 96, textAlignVertical: 'top' }]} />
    </View>
  );
}

function Chip({ label, selected, onPress, a11y }: { label: string; selected: boolean; onPress: () => void; a11y?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y ?? label} accessibilityState={{ selected }} onPress={onPress} style={[s.chip, selected && s.chipOn]}>
      <Text style={[s.chipText, selected && s.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const offsetLabel = (min: number) => `UTC${min < 0 ? '−' : '+'}${Math.floor(Math.abs(min) / 60)}${Math.abs(min) % 60 ? `:${String(Math.abs(min) % 60).padStart(2, '0')}` : ''}`;

export type SaveResult = { ok: true } | { ok: false; orphaned?: number };

export function EventEditor({ title, initial, displayTz, onSave, onCancel, onDelete, deleteLabel, lockRepeat }: {
  title: string;
  initial: Draft;
  displayTz: string;
  onSave: (input: EventInput, opts: { discardExceptions: boolean }) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => Promise<void>;
  deleteLabel?: string;
  lockRepeat?: boolean;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [problem, setProblem] = useState('');
  const [confirm, setConfirm] = useState<null | { kind: 'discard' } | { kind: 'orphan'; count: number } | { kind: 'delete' }>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Draft>) => { setD(x => ({ ...x, ...p })); setProblem(''); };
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);

  const ambiguous = useMemo(() => {
    if (d.allDay) return null;
    const l = parseLocal(`${d.date}T${d.time}`);
    if (!l) return null;
    const r = resolveLocal(l, d.tz || displayTz);
    return r.length === 2 ? r : null;
  }, [d.allDay, d.date, d.time, d.tz, displayTz]);

  const preview = useMemo(() => {
    try {
      const input = validateEventInput(inputFromDraft(d, displayTz));
      if (!input.rule) return null;
      const seed = input.kind === 'timed'
        ? { kind: 'timed' as const, local: parseLocal(input.startLocal)!, tz: input.tz, fold: input.fold ?? 0, durationMin: input.durationMin }
        : { kind: 'allday' as const, date: parseDate(input.startDate)!, spanDays: input.spanDays };
      const from = startOfDay(parseDate(d.date)!, displayTz);
      return expand(input.rule, seed, [], from, from + 3 * 366 * 86_400_000, displayTz, 10_000).slice(0, 3);
    } catch { return null; }
  }, [d, displayTz]);

  const save = async (discardExceptions = false) => {
    setBusy(true);
    try {
      const input = inputFromDraft(d, displayTz);
      await onSave(input, { discardExceptions });
    } catch (e) {
      if (e instanceof ExceptionsWouldBeOrphanedError) setConfirm({ kind: 'orphan', count: e.count });
      else if (e instanceof AmbiguousTimeError) setProblem('That time happens twice on this date. Choose the earlier or later one below.');
      else if (e instanceof NonexistentTimeError || e instanceof CalendarValidationError) setProblem(e.message);
      else if (e instanceof StaleEditError || e instanceof RecordsBudgetError) setProblem(e.message);
      else setProblem('The event could not be saved. Your draft is still here; try again.');
    } finally {
      setBusy(false);
    }
  };

  if (confirm) {
    const [heading, body, yes] = confirm.kind === 'discard'
      ? ['Discard changes?', 'Your unsaved changes to this event will be lost.', 'Discard changes']
      : confirm.kind === 'orphan'
        ? ['Reset edited occurrences?', `This change would discard ${confirm.count} edited or cancelled occurrence(s) and reset the repeat pattern.`, 'Discard and save']
        : ['Delete?', deleteLabel ?? 'Delete this event.', 'Delete'];
    return (
      <Card>
        <SectionHeading plain>{heading}</SectionHeading>
        <Text style={ui.text}>{body}</Text>
        <View style={ui.actions}>
          <Action label="Keep editing" onPress={() => setConfirm(null)} />
          <Action label={yes} disabled={busy} onPress={() => {
            if (confirm.kind === 'discard') onCancel();
            else if (confirm.kind === 'orphan') { setConfirm(null); void save(true); }
            else if (onDelete) { setBusy(true); void onDelete().catch(() => setProblem('The event could not be deleted.')).finally(() => { setBusy(false); setConfirm(null); }); }
          }} />
        </View>
      </Card>
    );
  }

  return (
    <>
      <Card ornate>
        <SectionHeading>{title}</SectionHeading>
        <Field label="Title" value={d.title} onChange={v => set({ title: v })} placeholder="What is it?" />
        <View style={s.chips}>
          <Chip label="Timed" selected={!d.allDay} onPress={() => set({ allDay: false })} />
          <Chip label="All day" selected={d.allDay} onPress={() => set({ allDay: true })} />
        </View>
        <Field label="Date (YYYY-MM-DD)" value={d.date} onChange={v => set({ date: v, fold: null })} />
        {parseDate(d.date) ? <Text style={ui.muted}>{dateLabel(parseDate(d.date)!)}</Text> : null}
        {d.allDay ? (
          <Field label="Number of days" value={d.spanDays} onChange={v => set({ spanDays: v })} keyboard="number-pad" />
        ) : (
          <>
            <Field label="Start time (HH:MM, 24-hour)" value={d.time} onChange={v => set({ time: v, fold: null })} />
            <Field label="Duration in minutes" value={d.durationMin} onChange={v => set({ durationMin: v })} keyboard="number-pad" />
            <Text style={ui.muted}>{`Time zone: ${d.tz || displayTz}`}</Text>
          </>
        )}
        {ambiguous ? (
          <>
            <Text style={ui.text}>This time happens twice on this date. Which one?</Text>
            <View style={s.chips}>
              {ambiguous.map((t, i) => (
                <Chip key={t} selected={d.fold === i} label={`${i === 0 ? 'Earlier' : 'Later'} · ${offsetLabel(offsetMinutes(t, d.tz || displayTz))}`} onPress={() => set({ fold: i as Fold })} />
              ))}
            </View>
          </>
        ) : null}
      </Card>
      {!lockRepeat ? (
        <Card ornate>
          <SectionHeading>Repeat</SectionHeading>
          <View style={s.chips}>
            {(['never', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as RepeatKind[]).map(k => (
              <Chip key={k} label={k === 'never' ? 'Never' : k[0] + k.slice(1).toLowerCase()} selected={d.repeat === k} onPress={() => set({ repeat: k })} />
            ))}
          </View>
          {d.repeat !== 'never' ? (
            <>
              <Field label={`Every how many ${{ DAILY: 'days', WEEKLY: 'weeks', MONTHLY: 'months', YEARLY: 'years' }[d.repeat]}`} value={d.interval} onChange={v => set({ interval: v })} keyboard="number-pad" />
              {d.repeat === 'WEEKLY' ? (
                <View style={s.chips}>
                  {DAYS.map((name, i) => (
                    <Chip key={name} label={name} a11y={`Repeat on ${name}`} selected={d.byDay.length ? d.byDay.includes(i) : parseDate(d.date) ? weekdayMon0(parseDate(d.date)!) === i : false}
                      onPress={() => {
                        const cur = d.byDay.length ? d.byDay : parseDate(d.date) ? [weekdayMon0(parseDate(d.date)!)] : [];
                        set({ byDay: cur.includes(i) ? cur.filter(x => x !== i) : [...cur, i] });
                      }} />
                  ))}
                </View>
              ) : null}
              {d.repeat === 'MONTHLY' && parseDate(d.date) ? <Text style={ui.muted}>{`On day ${parseDate(d.date)!.d} of the month (months without that day are skipped)`}</Text> : null}
              <Text style={s.label}>Ends</Text>
              <View style={s.chips}>
                <Chip label="Never" selected={d.end === 'never'} onPress={() => set({ end: 'never' })} />
                <Chip label="After a number of times" selected={d.end === 'count'} onPress={() => set({ end: 'count' })} />
                <Chip label="On a date" selected={d.end === 'until'} onPress={() => set({ end: 'until' })} />
              </View>
              {d.end === 'count' ? <Field label="Number of times" value={d.count} onChange={v => set({ count: v })} keyboard="number-pad" /> : null}
              {d.end === 'until' ? <Field label="Last date (YYYY-MM-DD)" value={d.until} onChange={v => set({ until: v })} /> : null}
              {preview && preview.length ? (
                <Text style={ui.muted}>{`Next: ${preview.map(o => o.allDay && o.date ? shortDateLabel(o.date) : `${shortDateLabel(toLocal(o.start, displayTz))} ${timeLabel(o.start, displayTz)}`).join(' · ')}`}</Text>
              ) : null}
            </>
          ) : null}
        </Card>
      ) : null}
      <Card>
        <Field label="Location (optional)" value={d.location} onChange={v => set({ location: v })} />
        <Field label="Notes (optional)" value={d.notes} onChange={v => set({ notes: v })} multiline />
      </Card>
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
      <View style={ui.actions}>
        <Action label="Save" disabled={busy} onPress={() => void save()} />
        <Action label="Cancel" disabled={busy} onPress={() => (dirty ? setConfirm({ kind: 'discard' }) : onCancel())} />
        {onDelete ? <Action label="Delete" disabled={busy} onPress={() => setConfirm({ kind: 'delete' })} /> : null}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  label: { color: colors.text, ...font.button },
  input: { minHeight: minTouch, color: colors.text, ...font.body, borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm, paddingHorizontal: space.sm, backgroundColor: colors.field },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chip: { minHeight: minTouch, minWidth: minTouch, paddingHorizontal: space.sm, justifyContent: 'center', alignItems: 'center', borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderInteractive, backgroundColor: colors.panel },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.focus },
  chipText: { color: colors.text, ...font.button },
  chipTextOn: { color: colors.onAccent },
});
