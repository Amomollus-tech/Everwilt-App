import { requireOptionalNativeModule } from 'expo';

export type EngineState = {
  running: boolean; paused: boolean; bpm: number | null; beatsPerBar: number | null; tone: string;
  beat: number; phase: number; primaryCount: number; subdivisionCount: number; activeMs: number;
  sampleRate: number; underruns: number; endReason: string;
};

type Native = {
  start(c: { bpm: number; beatsPerBar: number; pattern: number[]; tone: string; volume: number }): Promise<void>;
  pause(): void; resume(): void; stop(): void;
  setTempo(bpm: number): void; setBeatsPerBar(n: number): void; setPattern(p: number[]): void;
  setTone(t: string): void; setVolume(v: number): void;
  getState(): EngineState;
};

/** One shared native instrument engine (never a JS timer as the audio clock). */
export const engine = requireOptionalNativeModule<Native>('EverwiltWiltglass');
export const engineAvailable = engine != null;
