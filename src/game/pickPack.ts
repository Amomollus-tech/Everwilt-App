import * as DocumentPicker from 'expo-document-picker';
import * as LegacyFS from 'expo-file-system/legacy';
import { base64ToBytes } from '../base64';
import { MAX_PACK_CHARS, PackError } from './pack';

/**
 * Reads the chosen game file in place; null if cancelled. Read as Base64, like backups: Android's
 * Downloads and most other document providers refuse a plain-text read through this API.
 */
export async function pickPackFile(): Promise<string | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: false, multiple: false });
  const a = r.canceled ? undefined : r.assets?.[0];
  if (!a) return null;
  if (typeof a.size === 'number' && a.size > MAX_PACK_CHARS * 4) throw new PackError('This file is too large to be an Everwilt game file.');
  let bytes: Uint8Array;
  try { bytes = base64ToBytes(await LegacyFS.readAsStringAsync(a.uri, { encoding: LegacyFS.EncodingType.Base64 })); } catch (e) {
    throw new PackError(`Android would not open that file (${e instanceof Error ? e.message.slice(0, 140) : 'unknown reason'}). Save it to this phone first, then pick it again.`);
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new PackError('This is not an Everwilt game file.'); }
}
