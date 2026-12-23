import { requireOptionalNativeModule } from 'expo';

export type EngineState = {
  running: boolean; paused: boolean; bpm: number | null; beatsPerBar: number | null; tone: string;
  /** C16-H: the accent's own sound and intensity (0.1–1). */
  accentTone?: string; accentLevel?: number;
  beat: number; phase: number;
  /** Onsets the playback head has passed (heard), not merely scheduled. */
  primaryCount: number; subdivisionCount: number;
  scheduledPrimary: number; scheduledSubdivision: number; activeMs: number; session: number;
  /** Beats per bar of the beat being heard; `beatsPerBar` is already the next scheduled one. */
  heardBeatsPerBar?: number;
  /** How far the speaker trails the playback head, as the phone reports it; -1 if it hasn't. */
  outputDelayMs?: number;
  /** Session timer (playing time); 0 is off. */
  limitMs?: number;
  sampleRate: number; underruns: number; endReason: string;
  /** Practice mode: mixing over music with no audio focus. */
  mix?: boolean;
};

type Native = {
  /** Rejects with 'audio-focus-denied' or 'audio-unavailable' and changes nothing else. */
  /** `mix` (practice mode): play over music without taking the audio; rejects with 'call-active' during a call. */
  start(c: { bpm: number; beatsPerBar: number; pattern: number[]; cycleBeats: number; tone: string; volume: number; mix?: boolean; accentTone: string; accentLevel: number }): Promise<void>;
  pause(): void; /** Throws if audio focus is denied; stays paused. */ resume(): void; stop(): void;
  setTempo(bpm: number): void; setBeatsPerBar(n: number): void; setRhythm(pattern: number[], cycleBeats: number, beatsPerBar: number): void;
  setTone(t: string): void; setVolume(v: number): void;
  /** C16-H: accent sound and intensity, heard from the next accent. */
  setAccent(t: string, level: number): void;
  /** Plays one sound once while stopped; false (nothing played) while running or paused. Throws 'audio-unavailable'. */
  preview(t: string, accent: boolean, level: number, volume: number): boolean;
  /** Stops the instrument by itself after this much playing time; 0 turns it off. Works with the screen off. */
  setLimit(ms: number): void;
  /** Switches practice mode; a running session restarts on a fresh beat. */
  setMix(v: boolean): void;
  /** Practice mode: pause the click because the music lost the audio (only 'music-focus-lost'). */
  pauseFor(reason: 'music-focus-lost'): void;
  getState(): EngineState;
};

/** One shared native instrument engine (never a JS timer as the audio clock). */
export const engine = requireOptionalNativeModule<Native>('EverwiltWiltglass');
export const engineAvailable = engine != null;

export class InstrumentPlayingError extends Error {
  constructor() { super('Stop the instrument before restoring a backup.'); this.name = 'InstrumentPlayingError'; }
}

/** True while playing or paused. Fails closed: if the engine exists but can't report, assume it's playing (G13 #3). */
export function instrumentActive(): boolean {
  if (!engine) return false;
  try { return engine.getState().running; } catch { return true; }
}
