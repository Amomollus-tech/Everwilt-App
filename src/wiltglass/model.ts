/**
 * Digital Wiltglass: instrument model shared by the full screen and the dashboard
 * widget. Pure functions only; the audio clock lives in the native engine.
 */

export const MIN_BPM = 30;
export const MAX_BPM = 250;
export const TONES = ['click', 'woodblock', 'beep', 'bell', 'chime'] as const;
export type Tone = (typeof TONES)[number];

/** Rhythm = subdivision pattern inside one beat (offsets in [0,1), starting at 0). Not DM110-verified names. */
export const RHYTHMS = [
  { id: 'quarter', label: 'Quarter', pattern: [0] },
  { id: 'eighths', label: 'Eighths', pattern: [0, 1 / 2] },
  { id: 'triplets', label: 'Triplets', pattern: [0, 1 / 3, 2 / 3] },
  { id: 'sixteenths', label: 'Sixteenths', pattern: [0, 1 / 4, 1 / 2, 3 / 4] },
  { id: 'swing', label: 'Swing', pattern: [0, 2 / 3] },
  { id: 'dotted', label: 'Dotted eighth + sixteenth', pattern: [0, 3 / 4] },
  { id: 'eighth-two-sixteenths', label: 'Eighth + two sixteenths', pattern: [0, 1 / 2, 3 / 4] },
  { id: 'two-sixteenths-eighth', label: 'Two sixteenths + eighth', pattern: [0, 1 / 4, 1 / 2] },
  { id: 'quintuplets', label: 'Quintuplets', pattern: [0, 1 / 5, 2 / 5, 3 / 5, 4 / 5] },
  { id: 'sextuplets', label: 'Sextuplets', pattern: [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6] },
] as const;
export type RhythmId = (typeof RHYTHMS)[number]['id'];

export type InstrumentSettings = { bpm: number; beatsPerBar: number; rhythm: RhythmId; tone: Tone; volume: number; traceOrientation: 'horizontal' | 'vertical' };

export const DEFAULT_SETTINGS: InstrumentSettings = { bpm: 120, beatsPerBar: 4, rhythm: 'quarter', tone: 'click', volume: 0.8, traceOrientation: 'horizontal' };

export const clampBpm = (bpm: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));

export function rhythmPattern(id: RhythmId): number[] {
  const r = RHYTHMS.find(x => x.id === id);
  if (!r) throw new Error('Unknown rhythm');
  return [...r.pattern];
}

export function validateSettings(s: unknown): InstrumentSettings {
  if (!s || typeof s !== 'object') throw new Error('Invalid settings');
  const o = s as Record<string, unknown>;
  const bpm = o.bpm, bpb = o.beatsPerBar, vol = o.volume;
  if (typeof bpm !== 'number' || !Number.isInteger(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) throw new Error('Invalid tempo');
  if (typeof bpb !== 'number' || !Number.isInteger(bpb) || bpb < 0 || bpb > 8) throw new Error('Invalid beat');
  if (typeof vol !== 'number' || !(vol >= 0 && vol <= 1)) throw new Error('Invalid volume');
  if (!RHYTHMS.some(r => r.id === o.rhythm)) throw new Error('Invalid rhythm');
  if (!(TONES as readonly unknown[]).includes(o.tone)) throw new Error('Invalid tone');
  if (o.traceOrientation !== 'horizontal' && o.traceOrientation !== 'vertical') throw new Error('Invalid trace orientation');
  return { bpm, beatsPerBar: bpb, rhythm: o.rhythm as RhythmId, tone: o.tone as Tone, volume: vol, traceOrientation: o.traceOrientation };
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

/**
 * Tap tempo: median of the last intervals (robust to one stray tap). Resets
 * when a gap exceeds 2 s. Returns null until there are 3 taps.
 */
export class TapTempo {
  private taps: number[] = [];
  tap(nowMs: number): number | null {
    const last = this.taps[this.taps.length - 1];
    if (last !== undefined && (nowMs - last > 2000 || nowMs <= last)) this.taps = [];
    this.taps.push(nowMs);
    if (this.taps.length > 8) this.taps.shift();
    if (this.taps.length < 3) return null;
    const iv = this.taps.slice(1).map((t, i) => t - this.taps[i]).sort((a, b) => a - b);
    const mid = iv.length % 2 ? iv[(iv.length - 1) / 2] : (iv[iv.length / 2 - 1] + iv[iv.length / 2]) / 2;
    return clampBpm(60_000 / mid);
  }
  reset() { this.taps = []; }
}

export function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}
