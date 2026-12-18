/**
 * Optional backup reminder (C2 decision 3: weekly, configurable, dismissible).
 * An in-app dashboard banner only: no notification permission, nothing leaves
 * the device. On by default at weekly; can be set to 2 weeks, monthly or off.
 */
import { getMeta, setMeta } from './appMeta.ts';
import type { SqlDatabase } from './db.ts';

export const REMINDER_KEY = 'backup_reminder_v1';
export const REMINDER_INTERVALS = [0, 7, 14, 30] as const; // 0 = off
export type ReminderInterval = (typeof REMINDER_INTERVALS)[number];
export type ReminderSettings = { intervalDays: ReminderInterval; snoozedUntil: string | null };
export const DEFAULT_REMINDER: ReminderSettings = { intervalDays: 7, snoozedUntil: null };
const DAY = 86_400_000;

export function decodeReminder(raw: string | null): ReminderSettings {
  if (raw === null) return { ...DEFAULT_REMINDER };
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const intervalDays = (REMINDER_INTERVALS as readonly unknown[]).includes(o.intervalDays) ? (o.intervalDays as ReminderInterval) : DEFAULT_REMINDER.intervalDays;
    const snoozedUntil = typeof o.snoozedUntil === 'string' && !Number.isNaN(Date.parse(o.snoozedUntil)) ? o.snoozedUntil : null;
    return { intervalDays, snoozedUntil };
  } catch {
    return { ...DEFAULT_REMINDER };
  }
}

export async function loadReminder(db: SqlDatabase): Promise<ReminderSettings> {
  return decodeReminder(await getMeta(db, REMINDER_KEY));
}

export async function saveReminder(db: SqlDatabase, s: ReminderSettings): Promise<void> {
  if (!(REMINDER_INTERVALS as readonly number[]).includes(s.intervalDays)) throw new Error('Invalid interval');
  await setMeta(db, REMINDER_KEY, JSON.stringify(s));
}

export type ReminderDue = { kind: 'never' } | { kind: 'stale'; days: number };

/**
 * Whether the banner shows. "Never backed up" counts from first use (`since`),
 * so a fresh install isn't nagged on day one. A backup newer than the interval,
 * an active snooze, or "off" hides it. Clock moved backwards → treat as not due.
 */
export function reminderDue(s: ReminderSettings, lastBackupIso: string | null, sinceIso: string | null, nowMs: number): ReminderDue | null {
  if (s.intervalDays === 0) return null;
  if (s.snoozedUntil && nowMs < Date.parse(s.snoozedUntil)) return null;
  const limit = s.intervalDays * DAY;
  if (lastBackupIso) {
    const age = nowMs - Date.parse(lastBackupIso);
    if (!(age >= limit)) return null;
    return { kind: 'stale', days: Math.floor(age / DAY) };
  }
  const since = sinceIso ? Date.parse(sinceIso) : NaN;
  if (Number.isNaN(since) || !(nowMs - since >= limit)) return null;
  return { kind: 'never' };
}

/** "Not now": hide until the next interval has passed. */
export function snooze(s: ReminderSettings, nowMs: number): ReminderSettings {
  return { ...s, snoozedUntil: new Date(nowMs + Math.max(1, s.intervalDays) * DAY).toISOString() };
}

export const FIRST_USE_KEY = 'first_use_at';

/** Records first use once; returns it. */
export async function firstUse(db: SqlDatabase, nowIso: string): Promise<string> {
  const v = await getMeta(db, FIRST_USE_KEY);
  if (v) return v;
  await setMeta(db, FIRST_USE_KEY, nowIso);
  return nowIso;
}
