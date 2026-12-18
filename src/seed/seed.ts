import { requireOptionalNativeModule } from 'expo';

/** Blighted Seed spike (C11 slice 1): read-only folder access. Nothing here is stored in the app database. */
export type SeedFolder = { uri: string; name: string | null; readable: boolean };
export type SeedScan = { items: { id: string; name: string; mime: string; size: number }[]; foldersVisited: number; failedFolders: number; truncated: boolean; timedOut: boolean };

type Native = {
  pickFolder(): Promise<SeedFolder | null>;
  folders(): SeedFolder[];
  scan(uri: string, maxDepth: number, maxItems: number): Promise<SeedScan>;
  release(uri: string): void;
};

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
