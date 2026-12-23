import { PickedFileTooLargeError, pickFileBytes } from '../pickFile';
import { MAX_PACK_CHARS, PackError } from './pack';

/** The text of the chosen game file; null if cancelled. */
export async function pickPackFile(): Promise<string | null> {
  let bytes: Uint8Array | null;
  try { bytes = await pickFileBytes(MAX_PACK_CHARS * 4); } catch (e) {
    if (e instanceof PickedFileTooLargeError) throw new PackError('This file is too large to be an Everwilt game file.');
    throw new PackError(`That file could not be read (${e instanceof Error ? e.message.slice(0, 160) : 'unknown reason'}).`);
  }
  if (!bytes) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new PackError('This is not an Everwilt game file.'); }
}
