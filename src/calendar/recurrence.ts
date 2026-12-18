import {
  addDays, compareDates, dayNumber, daysInMonth, formatDate, formatLocal, fromDayNumber, isValidDate,
  resolveWithFold, startOfDay, weekdayMon0, type CivilDate, type Fold, type LocalDateTime,
} from './time.ts';

/** C3 recurrence subset. Anything outside it is rejected, never approximated. */
export type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export type Rule = {
  freq: Freq;
  interval: number;            // 1..99
  byDay?: number[];            // WEEKLY only, 0=Mon..6=Sun, distinct
  byMonthDay?: number;         // MONTHLY only, 1..31
  byMonth?: number;            // YEARLY only, 1..12
  count?: number;              // 1..10000
  until?: CivilDate | number;  // all-day: inclusive date; timed: inclusive UTC instant (ms)
  overlap?: Fold;              // fall-back policy for generated times; default earlier
};

export type Seed =
  | { kind: 'allday'; date: CivilDate; spanDays: number }
  | { kind: 'timed'; local: LocalDateTime; tz: string; fold: Fold; durationMin: number };

export type Exception = { key: string; kind: 'cancelled' } | { key: string; kind: 'replaced' };

export type Occurrence = { key: string; start: number; end: number; allDay: boolean; date?: CivilDate };

export const MAX_COUNT = 10_000;
export const MAX_RESULTS = 10_000;
export const MAX_TIMED_MIN = 31 * 24 * 60;
export const MAX_ALLDAY_SPAN = 366;

export class RuleError extends Error {
  constructor(msg: string) { super(msg); this.name = 'RuleError'; }
}
export class ExpansionLimitError extends Error {
  constructor() { super('Too many occurrences in the requested range'); this.name = 'ExpansionLimitError'; }
}

const seedDate = (s: Seed): CivilDate => (s.kind === 'allday' ? s.date : { y: s.local.y, m: s.local.m, d: s.local.d });

export function validateRule(rule: Rule, seed: Seed): void {
  const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(rule.freq)) throw new RuleError('Unsupported frequency');
  if (!int(rule.interval, 1, 99)) throw new RuleError('Interval must be 1–99');
  if (rule.count !== undefined && rule.until !== undefined) throw new RuleError('Use either a count or an end date, not both');
  if (rule.count !== undefined && !int(rule.count, 1, MAX_COUNT)) throw new RuleError(`Count must be 1–${MAX_COUNT}`);
  if (rule.byDay !== undefined && rule.freq !== 'WEEKLY') throw new RuleError('Weekdays apply to weekly rules only');
  if (rule.byMonthDay !== undefined && rule.freq !== 'MONTHLY') throw new RuleError('Day of month applies to monthly rules only');
  if (rule.byMonth !== undefined && rule.freq !== 'YEARLY') throw new RuleError('Month applies to yearly rules only');
  const sd = seedDate(seed);
  if (rule.byDay !== undefined) {
    if (!rule.byDay.length || new Set(rule.byDay).size !== rule.byDay.length || !rule.byDay.every(d => int(d, 0, 6))) throw new RuleError('Invalid weekdays');
    if (!rule.byDay.includes(weekdayMon0(sd))) throw new RuleError('The first date must be one of the chosen weekdays');
  }
  if (rule.byMonthDay !== undefined && (!int(rule.byMonthDay, 1, 31) || rule.byMonthDay !== sd.d)) throw new RuleError('The first date must fall on the chosen day of the month');
  if (rule.byMonth !== undefined && (!int(rule.byMonth, 1, 12) || rule.byMonth !== sd.m)) throw new RuleError('The first date must fall in the chosen month');
  if (seed.kind === 'allday') {
    if (!isValidDate(seed.date) || !int(seed.spanDays, 1, MAX_ALLDAY_SPAN)) throw new RuleError('Invalid all-day event');
    if (rule.until !== undefined && (typeof rule.until === 'number' || !isValidDate(rule.until))) throw new RuleError('All-day series end on a date');
  } else {
    if (!int(seed.durationMin, 1, MAX_TIMED_MIN)) throw new RuleError('Invalid duration');
    if (rule.until !== undefined && typeof rule.until !== 'number') throw new RuleError('Timed series end at an instant');
    if (resolveWithFold(seed.local, seed.tz, seed.fold) === null) throw new RuleError('The first occurrence falls in a skipped hour');
  }
}

/** Candidate civil dates in order, starting at period index k0 (anchored to the seed). */
function* candidates(rule: Rule, sd: CivilDate, k0: number): Generator<CivilDate> {
  const n = rule.interval;
  if (rule.freq === 'DAILY') {
    for (let k = k0; ; k++) yield addDays(sd, k * n);
  } else if (rule.freq === 'WEEKLY') {
    const days = [...(rule.byDay ?? [weekdayMon0(sd)])].sort((a, b) => a - b);
    const weekStart = dayNumber(sd) - weekdayMon0(sd);
    for (let k = k0; ; k++) {
      for (const wd of days) {
        const c = fromDayNumber(weekStart + 7 * k * n + wd);
        if (compareDates(c, sd) >= 0) yield c;
      }
    }
  } else if (rule.freq === 'MONTHLY') {
    const day = rule.byMonthDay ?? sd.d;
    for (let k = k0; ; k++) {
      const idx = sd.y * 12 + (sd.m - 1) + k * n;
      const y = Math.floor(idx / 12), m = (idx % 12) + 1;
      if (day <= daysInMonth(y, m)) yield { y, m, d: day };
      else if (y > 2199) return;
    }
  } else {
    const m = rule.byMonth ?? sd.m;
    for (let k = k0; ; k++) {
      const y = sd.y + k * n;
      if (y > 2199) return;
      if (sd.d <= daysInMonth(y, m)) yield { y, m, d: sd.d };
    }
  }
}

/** Period index to start from so expansion near `from` doesn't walk the whole history. */
function seekIndex(rule: Rule, sd: CivilDate, from: CivilDate): number {
  if (rule.count !== undefined) return 0; // COUNT must be evaluated from the seed
  const behind = dayNumber(from) - dayNumber(sd) - MAX_ALLDAY_SPAN - 32; // lookback covers long events
  if (behind <= 0) return 0;
  const n = rule.interval;
  switch (rule.freq) {
    case 'DAILY': return Math.floor(behind / n);
    case 'WEEKLY': return Math.max(0, Math.floor(behind / 7 / n) - 1);
    case 'MONTHLY': return Math.max(0, Math.floor(behind / 31 / n) - 1);
    case 'YEARLY': return Math.max(0, Math.floor(behind / 366 / n) - 1);
  }
}

/**
 * Occurrences overlapping [windowStart, windowEnd). Gap times are skipped and not
 * counted; cancelled/replaced originals still consume their COUNT slot. Replaced
 * originals are omitted here; replacements are separate standalone events.
 */
export function expand(rule: Rule, seed: Seed, exceptions: Exception[], windowStart: number, windowEnd: number, displayTz: string, limit = MAX_RESULTS): Occurrence[] {
  validateRule(rule, seed);
  const sd = seedDate(seed);
  const skip = new Set(exceptions.map(e => e.key));
  const out: Occurrence[] = [];
  const fromDate = (() => { const d = new Date(windowStart); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; })();
  let counted = 0;
  let work = 0;
  const fold: Fold = seed.kind === 'timed' ? (rule.overlap ?? 0) : 0;
  for (const c of candidates(rule, sd, seekIndex(rule, sd, fromDate))) {
    if (++work > 200_000) throw new ExpansionLimitError();
    let start: number, end: number, key: string, date: CivilDate | undefined;
    if (seed.kind === 'allday') {
      if (rule.until !== undefined && compareDates(c, rule.until as CivilDate) > 0) break;
      start = startOfDay(c, displayTz);
      end = startOfDay(addDays(c, seed.spanDays), displayTz);
      key = formatDate(c);
      date = c;
    } else {
      const local = { ...c, hh: seed.local.hh, mm: seed.local.mm };
      const isSeed = compareDates(c, sd) === 0;
      const t = resolveWithFold(local, seed.tz, isSeed ? seed.fold : fold);
      if (t === null) continue; // nonexistent local time: skipped, not counted
      if (rule.until !== undefined && t > (rule.until as number)) break;
      start = t;
      end = t + seed.durationMin * 60_000;
      key = formatLocal(local);
    }
    counted++;
    if (rule.count !== undefined && counted > rule.count) break;
    if (start >= windowEnd) break;
    if (end > windowStart && !skip.has(key)) {
      out.push({ key, start, end, allDay: seed.kind === 'allday', date });
      if (out.length > limit) throw new ExpansionLimitError();
    }
  }
  return out;
}
