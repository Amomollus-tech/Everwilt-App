import { requireOptionalNativeModule } from 'expo';

export type EngineState = {
  running: boolean; paused: boolean; bpm: number | null; beatsPerBar: number | null; tone: string;
  beat: number; phase: number;
  /** Onsets the playback head has passed (heard), not merely scheduled. */
  primaryCount: number; subdivisionCount: number;
  scheduledPrimary: number; scheduledSubdivision: number; activeMs: number; session: number;
  sampleRate: number; underruns: number; endReason: string;
};

type Native = {
  /** Rejects with 'audio-focus-denied' or 'audio-unavailable' and changes nothing else. */
  start(c: { bpm: number; beatsPerBar: number; pattern: number[]; cycleBeats: number; tone: string; volume: number }): Promise<void>;
  pause(): void; /** Throws if audio focus is denied; stays paused. */ resume(): void; stop(): void;
  setTempo(bpm: number): void; setBeatsPerBar(n: number): void; setRhythm(pattern: number[], cycleBeats: number, beatsPerBar: number): void;
  setTone(t: string): void; setVolume(v: number): void;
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
