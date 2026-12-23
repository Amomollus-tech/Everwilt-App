import * as DocumentPicker from 'expo-document-picker';
import * as LegacyFS from 'expo-file-system/legacy';
import { base64ToBytes } from './base64';

export class PickedFileTooLargeError extends Error { constructor() { super('That file is too large'); this.name = 'PickedFileTooLargeError'; } }

/**
 * Lets the owner choose a file and returns its bytes; null if cancelled.
 *
 * The picker copies the file into the app's private cache first. Reading a picked file in place works
 * only for Android's own storage provider: files under Downloads, and in other apps, fail with
 * "Unsupported scheme for location" (seen on the owner's phone, 2026-12-23). The copy is deleted
 * as soon as it has been read, whatever happens.
 */
export async function pickFileBytes(maxBytes: number): Promise<Uint8Array | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  const a = r.canceled ? undefined : r.assets?.[0];
  if (!a) return null;
  try {
    const info = await LegacyFS.getInfoAsync(a.uri);
    const size = info.exists && 'size' in info && typeof info.size === 'number' ? info.size : a.size;
    if (typeof size === 'number' && size > maxBytes) throw new PickedFileTooLargeError();
    const encoded = await LegacyFS.readAsStringAsync(a.uri, { encoding: LegacyFS.EncodingType.Base64 });
    if (encoded.length > Math.ceil(maxBytes / 3) * 4 + 4) throw new PickedFileTooLargeError();
    return base64ToBytes(encoded);
  } finally {
    // Only ever the app's own cached copy, never the file the owner picked.
    if (a.uri.startsWith('file://')) await LegacyFS.deleteAsync(a.uri, { idempotent: true }).catch(() => undefined);
  }
}
