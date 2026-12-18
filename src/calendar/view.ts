import type { Occurrence } from './store.ts';
import { addDays, compareDates, dayNumber, formatDate, startOfDay, toLocal, weekdayMon0, type CivilDate } from './time.ts';

/** 6×7 month grid, Sunday-first by default (visual only; recurrence uses MO). */
export function monthGrid(y: number, m: number, weekStart: 'sunday' | 'monday' = 'sunday'): { date: CivilDate; inMonth: boolean }[] {
  const first = { y, m, d: 1 };
  const wd = weekdayMon0(first); // 0=Mon
  const lead = weekStart === 'sunday' ? (wd + 1) % 7 : wd;
  const start = addDays(first, -lead);
  return Array.from({ length: 42 }, (_, i) => {
    const date = addDays(start, i);
    return { date, inMonth: date.m === m && date.y === y };
  });
}

export function shiftMonth(y: number, m: number, delta: number): { y: number; m: number } {
  const idx = y * 12 + (m - 1) + delta;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}

/** Civil dates (display zone) an occurrence touches; an exact-midnight end doesn't touch the next day. */
export function datesTouched(o: Occurrence, tz: string): CivilDate[] {
  if (o.allDay && o.date) {
    const days = Math.round((o.end - o.start) / 86_400_000) || 1;
    const out: CivilDate[] = [];
    for (let i = 0, d = o.date; i < 400; i++, d = addDays(d, 1)) {
      if (startOfDay(d, tz) >= o.end) break;
      out.push(d);
      if (out.length >= days + 1) break;
    }
    return out;
  }
  const s = toLocal(o.start, tz);
  const e = toLocal(Math.max(o.start, o.end - 1), tz);
  const out: CivilDate[] = [];
  for (let d: CivilDate = { y: s.y, m: s.m, d: s.d }; compareDates(d, { y: e.y, m: e.m, d: e.d }) <= 0 && out.length < 40; d = addDays(d, 1)) out.push(d);
  return out;
}

export type AgendaDay = { date: CivilDate; items: (Occurrence & { continued: boolean })[] };

/** Group by display-zone date; all-day first, then start time, then stable id. */
export function groupAgenda(occ: Occurrence[], from: CivilDate, days: number, tz: string): AgendaDay[] {
  const byDay = new Map<number, AgendaDay>();
  const lo = dayNumber(from), hi = lo + days;
  for (const o of occ) {
    datesTouched(o, tz).forEach((d, i) => {
      const k = dayNumber(d);
      if (k < lo || k >= hi) return;
      if (!byDay.has(k)) byDay.set(k, { date: d, items: [] });
      byDay.get(k)!.items.push({ ...o, continued: i > 0 });
    });
  }
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => ({
    ...v,
    items: v.items.sort((a, b) => (a.allDay === b.allDay ? 0 : a.allDay ? -1 : 1) || a.start - b.start || (a.eventId < b.eventId ? -1 : 1)),
  }));
}

export function countsByDate(occ: Occurrence[], tz: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const o of occ) for (const d of datesTouched(o, tz)) { const k = formatDate(d); m.set(k, (m.get(k) ?? 0) + 1); }
  return m;
}

export function timeLabel(instant: number, tz: string): string {
  const l = toLocal(instant, tz);
  const h12 = l.hh % 12 === 0 ? 12 : l.hh % 12;
  return `${h12}:${String(l.mm).padStart(2, '0')} ${l.hh < 12 ? 'AM' : 'PM'}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const monthName = (m: number) => MONTHS[m - 1];
export const dateLabel = (d: CivilDate) => `${WEEKDAYS[weekdayMon0(d)]}, ${MONTHS[d.m - 1]} ${d.d}, ${d.y}`;
export const shortDateLabel = (d: CivilDate) => `${WEEKDAYS[weekdayMon0(d)].slice(0, 3)} ${MONTHS[d.m - 1].slice(0, 3)} ${d.d}`;

export function todayIn(tz: string, now = Date.now()): CivilDate {
  const l = toLocal(now, tz);
  return { y: l.y, m: l.m, d: l.d };
}
