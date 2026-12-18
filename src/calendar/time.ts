/**
 * Civil-date and time-zone arithmetic for the calendar (C3). No Date parsing of
 * strings; zone rules come from the platform's IANA data through Intl. A local
 * wall time resolves to 0 instants (spring-forward gap), 1, or 2 (fall-back
 * overlap: [earlier, later]).
 */

export type CivilDate = { y: number; m: number; d: number };
export type LocalDateTime = CivilDate & { hh: number; mm: number };

export const MIN_YEAR = 1900;
export const MAX_YEAR = 2199;
const MINUTE = 60_000;
const DAY = 86_400_000;

export function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

export function isValidDate(c: CivilDate): boolean {
  return Number.isInteger(c.y) && Number.isInteger(c.m) && Number.isInteger(c.d) &&
    c.y >= MIN_YEAR && c.y <= MAX_YEAR && c.m >= 1 && c.m <= 12 && c.d >= 1 && c.d <= daysInMonth(c.y, c.m);
}

/** Strict YYYY-MM-DD; never uses Date parsing. */
export function parseDate(s: string): CivilDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const c = { y: +m[1], m: +m[2], d: +m[3] };
  return isValidDate(c) ? c : null;
}

/** Strict YYYY-MM-DDTHH:mm. */
export function parseLocal(s: string): LocalDateTime | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const c = { y: +m[1], m: +m[2], d: +m[3], hh: +m[4], mm: +m[5] };
  return isValidDate(c) && c.hh <= 23 && c.mm <= 59 ? c : null;
}

const p2 = (n: number) => String(n).padStart(2, '0');
export const formatDate = (c: CivilDate) => `${String(c.y).padStart(4, '0')}-${p2(c.m)}-${p2(c.d)}`;
export const formatLocal = (c: LocalDateTime) => `${formatDate(c)}T${p2(c.hh)}:${p2(c.mm)}`;

/** Day number (days since 1970-01-01) for pure civil arithmetic. */
export function dayNumber(c: CivilDate): number {
  return Math.round(Date.UTC(c.y, c.m - 1, c.d) / DAY);
}

export function fromDayNumber(n: number): CivilDate {
  const dt = new Date(n * DAY);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

export const addDays = (c: CivilDate, n: number) => fromDayNumber(dayNumber(c) + n);
/** 0 = Monday … 6 = Sunday (ISO). */
export const weekdayMon0 = (c: CivilDate) => (((dayNumber(c) + 3) % 7) + 7) % 7;
export const compareDates = (a: CivilDate, b: CivilDate) => dayNumber(a) - dayNumber(b);

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formatters.set(tz, f);
  }
  return f;
}

export function isSupportedZone(tz: string): boolean {
  if (typeof tz !== 'string' || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$|^UTC$/.test(tz)) return false;
  try { formatter(tz); return true; } catch { return false; }
}

/** Wall-clock fields of an instant in a zone. */
export function toLocal(instant: number, tz: string): LocalDateTime & { ss: number } {
  const parts: Record<string, number> = {};
  for (const p of formatter(tz).formatToParts(new Date(instant))) if (p.type !== 'literal') parts[p.type] = Number(p.value);
  return { y: parts.year, m: parts.month, d: parts.day, hh: parts.hour === 24 ? 0 : parts.hour, mm: parts.minute, ss: parts.second };
}

/** UTC offset in minutes (local - UTC) at an instant. */
export function offsetMinutes(instant: number, tz: string): number {
  const l = toLocal(instant, tz);
  const asUtc = Date.UTC(l.y, l.m - 1, l.d, l.hh, l.mm, l.ss);
  return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / MINUTE);
}

const sameLocal = (a: LocalDateTime, b: LocalDateTime) => a.y === b.y && a.m === b.m && a.d === b.d && a.hh === b.hh && a.mm === b.mm;

/** All instants whose wall time in tz equals `local`, ascending. [] = gap, 2 = overlap. */
export function resolveLocal(local: LocalDateTime, tz: string): number[] {
  const naive = Date.UTC(local.y, local.m - 1, local.d, local.hh, local.mm);
  const offsets = new Set([offsetMinutes(naive - DAY, tz), offsetMinutes(naive, tz), offsetMinutes(naive + DAY, tz)]);
  const out = new Set<number>();
  for (const o of offsets) {
    const candidate = naive - o * MINUTE;
    if (sameLocal(toLocal(candidate, tz), local)) out.add(candidate);
  }
  return [...out].sort((a, b) => a - b);
}

export type Fold = 0 | 1;

/** Resolve with an explicit fold; null for a nonexistent (gap) time. */
export function resolveWithFold(local: LocalDateTime, tz: string, fold: Fold = 0): number | null {
  const r = resolveLocal(local, tz);
  if (r.length === 0) return null;
  return r.length === 1 ? r[0] : r[fold];
}

/** Instant at which a civil day begins in tz (first valid instant on or after 00:00). */
export function startOfDay(c: CivilDate, tz: string): number {
  for (let minute = 0; minute < 24 * 60; minute += 15) {
    const r = resolveLocal({ ...c, hh: Math.floor(minute / 60), mm: minute % 60 }, tz);
    if (r.length) return r[0];
  }
  throw new Error('Day has no valid local time');
}
