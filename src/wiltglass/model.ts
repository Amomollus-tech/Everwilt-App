/**
 * Digital Wiltglass: instrument model shared by the full screen and the dashboard
 * widget. Pure functions only; the audio clock lives in the native engine.
 */

import { isCompatible, RHYTHMS as CATALOGUE, rhythmById, TEMPO_MAX, TEMPO_MIN, type RhythmId } from './timing.ts';

export const MIN_BPM = TEMPO_MIN;
export const MAX_BPM = TEMPO_MAX;
export const TONES = ['click', 'woodblock', 'beep', 'bell', 'chime'] as const;
export type Tone = (typeof TONES)[number];

/** Plain-language labels for the C6 catalogue (stable ids R0–R7 are what's stored). */
export const RHYTHM_LABELS: Record<RhythmId, string> = {
  R0: 'Quarter',
  R1: 'Eighths',
  R2: 'Offbeat',
  R3: 'Triplets',
  R4: 'Triplet, middle rest',
  R5: 'Sixteenths',
  R6: 'Sixteenths, middle rests',
  R7: 'Quarter triplet (2 beats)',
};
export const RHYTHMS = CATALOGUE.map(r => ({ id: r.id, label: RHYTHM_LABELS[r.id] }));
export type { RhythmId };

export type InstrumentSettings = { bpm: number; beatsPerBar: number; rhythm: RhythmId; tone: Tone; volume: number; traceOrientation: 'horizontal' | 'vertical' };

export const DEFAULT_SETTINGS: InstrumentSettings = { bpm: 120, beatsPerBar: 4, rhythm: 'R0', tone: 'click', volume: 0.8, traceOrientation: 'horizontal' };

export const clampBpm = (bpm: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));

/** What the native engine needs: onset offsets in beats and the cycle length. */
export function rhythmSpec(id: RhythmId): { pattern: number[]; cycleBeats: number } {
  const r = rhythmById(id);
  return { pattern: [...r.offsets], cycleBeats: r.cycleBeats };
}

/** Why a beat/rhythm pair can't be chosen, or null if it can (C6: disable with a readable reason, never silently change the other field). */
export function incompatibility(rhythm: RhythmId, beatsPerBar: number): string | null {
  return isCompatible(rhythm, beatsPerBar) ? null : 'The quarter triplet spans two beats, so it needs 0, 2, 4, 6 or 8 beats.';
}

/** Stage-1 rhythm names saved by earlier previews, mapped to the C6 pattern with the same onsets. */
const LEGACY_RHYTHMS: Record<string, RhythmId> = {
  quarter: 'R0', eighths: 'R1', triplets: 'R3', sixteenths: 'R5', swing: 'R4', dotted: 'R6',
};

export function validateSettings(s: unknown): InstrumentSettings {
  if (!s || typeof s !== 'object') throw new Error('Invalid settings');
  const o = s as Record<string, unknown>;
  const bpm = o.bpm, bpb = o.beatsPerBar, vol = o.volume;
  if (typeof bpm !== 'number' || !Number.isInteger(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) throw new Error('Invalid tempo');
  if (typeof bpb !== 'number' || !Number.isInteger(bpb) || bpb < 0 || bpb > 8) throw new Error('Invalid beat');
  if (typeof vol !== 'number' || !(vol >= 0 && vol <= 1)) throw new Error('Invalid volume');
  if (!CATALOGUE.some(r => r.id === o.rhythm)) throw new Error('Invalid rhythm');
  const rhythm = o.rhythm as RhythmId;
  if (!isCompatible(rhythm, bpb)) throw new Error('Rhythm and beat are incompatible');
  if (!(TONES as readonly unknown[]).includes(o.tone)) throw new Error('Invalid tone');
  if (o.traceOrientation !== 'horizontal' && o.traceOrientation !== 'vertical') throw new Error('Invalid trace orientation');
  return { bpm, beatsPerBar: bpb, rhythm, tone: o.tone as Tone, volume: vol, traceOrientation: o.traceOrientation };
}

/** Valid settings, or stage-1 settings with a known rhythm name mapped by onsets; otherwise null. No other coercion. */
export function migrateSavedSettings(raw: unknown): InstrumentSettings | null {
  try { return validateSettings(raw); } catch { /* try legacy below */ }
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    if (typeof o.rhythm === 'string' && Object.hasOwn(LEGACY_RHYTHMS, o.rhythm)) {
      try { return validateSettings({ ...o, rhythm: LEGACY_RHYTHMS[o.rhythm] }); } catch { /* not recoverable */ }
    }
  }
  return null;
}

/**
 * What the app actually uses from saved settings: valid ones, stage-1 ones mapped
 * by onsets, or a stage-1 one with an unknown rhythm kept with R0. Null if unusable.
 * The screen and backup export both use this, so a backup carries what you see (G13 #5).
 */
export function workingSettingsOrNull(raw: unknown): InstrumentSettings | null {
  const m = migrateSavedSettings(raw);
  if (m) return m;
  if (raw && typeof raw === 'object') {
    try { return validateSettings({ ...(raw as Record<string, unknown>), rhythm: 'R0' }); } catch { /* unusable */ }
  }
  return null;
}

/** For the working screen: workingSettingsOrNull, or app defaults. */
export function decodeSavedSettings(raw: unknown): InstrumentSettings {
  return workingSettingsOrNull(raw) ?? { ...DEFAULT_SETTINGS };
}

/**
 * Seven-light trace: sweeps 0→6 over one beat and 6→0 over the next, so each
 * beat lands at an end (pendulum-style apparent motion). Returns the lit index.
 */
export const TRACE_LIGHTS = 7;
export function traceIndex(beat: number, phase: number): number {
  if (beat < 0) return 0;
  const p = Math.min(Math.max(phase, 0), 0.999999);
  const pos = beat % 2 === 0 ? p : 1 - p;
  return Math.round(pos * (TRACE_LIGHTS - 1));
}

export function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

export type BeatView = {
  /** Pearls to draw: one per beat in the bar (one when there are no bars). */
  pearls: number;
  /** Lit pearl, or -1 when nothing is playing (or a lone pearl between flashes). */
  lit: number;
  /** True when the pearl at index 0 is the bar's accent (beats per bar > 0). */
  accented: boolean;
  /** Sounding onsets inside the current beat, and which one was heard last (-1 if none yet). */
  subs: number;
  sub: number;
};

/**
 * C16 fix: the timing indicator follows the engine's audible beat (head position), not a sweep.
 * Pearl = beat in the bar (beat 0 of a bar is the accent, as the engine counts it); dots = the
 * rhythm's onsets inside this beat, the last one heard lit. Pure, so it's unit-tested.
 */
export function beatView(beat: number, phase: number, beatsPerBar: number, offsets: readonly number[], cycleBeats: number): BeatView {
  const bars = beatsPerBar > 0;
  const pearls = bars ? beatsPerBar : 1;
  if (beat < 0) return { pearls, lit: -1, accented: bars, subs: 0, sub: -1 };
  const p = Math.min(Math.max(phase, 0), 0.999999);
  const lit = bars ? beat % beatsPerBar : p < 0.5 ? 0 : -1;
  const at = beat % Math.max(1, cycleBeats);
  const local = offsets.filter(o => Math.floor(o + 1e-9) === at).map(o => o - at).sort((a, b) => a - b);
  let sub = -1;
  local.forEach((o, i) => { if (o <= p + 1e-9) sub = i; });
  return { pearls, lit, accented: bars, subs: local.length, sub };
}
