import { requireOptionalNativeModule } from 'expo';

/** Blighted Seed spike (C11 slice 1): read-only folder access. Nothing here is stored in the app database. */
export type SeedFolder = { uri: string; name: string | null; readable: boolean };
export type SeedScan = { items: { id: string; name: string; mime: string; size: number }[]; foldersVisited: number; failedFolders: number; truncated: boolean; timedOut: boolean };

type Native = {
  pickFolder(): Promise<SeedFolder | null>;
  folders(): SeedFolder[];
  scan(uri: string, maxDepth: number, maxItems: number): Promise<SeedScan>;
  release(uri: string): void;
  /** Slice 1b (Media3 measurement): play one scanned document. */
  play(treeUri: string, documentId: string): Promise<void>;
  stopPlayback(reason: 'stopped' | 'app-background'): Promise<void>;
  playerState(): Promise<SeedPlayerState>;
  /** Music volume, 0–1 (practice balance). Kept for later plays. */
  setVolume(v: number): Promise<void>;
  /** Playlist queue: each track's folder must be a granted Seed folder. `id` is the library entry id. */
  playQueue(entries: { tree: string; doc: string; id: string }[], startIndex: number): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  setShuffle(on: boolean): Promise<void>;
  setRepeat(mode: RepeatMode): Promise<void>;
};
export type RepeatMode = 'off' | 'all' | 'one';
export type SeedPlayerState = {
  playing: boolean; suppressed?: boolean; positionMs?: number; durationMs?: number; lastStop: string; error?: string | null;
  /** Queue (playlists): current library entry id, position, and modes. */
  currentId?: string | null; index?: number; count?: number; shuffle?: boolean; repeat?: RepeatMode; hasNext?: boolean;
};

export function playerStatus(s: SeedPlayerState): string {
  if (s.playing) return 'Playing';
  if (s.suppressed) return "Can't play right now: another app is using the audio.";
  switch (s.lastStop) {
    case 'audio-focus-lost': return 'Stopped: Wiltglass or another app took the audio.';
    case 'headphones-removed': return 'Paused: headphones were disconnected.';
    case 'ended': return 'Finished.';
    case 'app-background': return 'Stopped when you left the app.';
    case 'error': return 'This file could not be played.';
    case 'playing': return 'Starting…';
    default: return 'Not playing.';
  }
}

export const seed = requireOptionalNativeModule<Native>('EverwiltSeed');
export const SCAN_DEPTH = 4;
export const SCAN_ITEMS = 500;

export function seedErrorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code ?? (e instanceof Error ? e.message : '');
  if (/not-durable/.test(code)) return "Android didn't allow Everwilt to keep access to that folder. Try a different folder.";
  if (/no-picker/.test(code)) return 'The folder picker is not available on this device.';
  if (/busy/.test(code)) return 'A folder picker is already open.';
  if (/not-a-seed-folder/.test(code)) return 'That folder is no longer connected.';
  return 'The folder could not be read. It may have been moved, deleted or disconnected.';
}
