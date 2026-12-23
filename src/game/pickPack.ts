import * as DocumentPicker from 'expo-document-picker';
import * as LegacyFS from 'expo-file-system/legacy';
import { MAX_PACK_CHARS, PackError } from './pack';

/** Reads the chosen game file in place; null if cancelled. */
export async function pickPackFile(): Promise<string | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: false, multiple: false });
  const a = r.canceled ? undefined : r.assets?.[0];
  if (!a) return null;
  if (typeof a.size === 'number' && a.size > MAX_PACK_CHARS * 4) throw new PackError('This file is too large to be an Everwilt game file.');
  return LegacyFS.readAsStringAsync(a.uri);
}
