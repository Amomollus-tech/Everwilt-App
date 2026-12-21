import { BackupError, MIN_PASSPHRASE } from './backupFormat.ts';

/** User-facing wording from ChatGPT C4 (PR #1). Never includes raw error text. */
export const UNCHANGED = 'Your existing records have not changed.';

export const copy = {
  title: 'Data & backups',
  explain: 'A backup lets you restore your records after reinstalling Everwilt or moving to another phone. Backups are encrypted with a separate passphrase.',
  noBackup: 'No successful backup recorded.',
  helper: 'Keep the file somewhere you can access if this phone is lost. Everwilt cannot verify that a previously saved file is still there.',
  createStart: 'Choose a passphrase you can remember and keep it somewhere safe. You will need it to open this backup, even on another phone. Everwilt cannot reset it.',
  passHelper: 'This is separate from your phone lock. Do not reuse your device PIN.',
  mismatch: 'The passphrases do not match. Enter the same passphrase in both fields.',
  tooShort: `Use a passphrase that meets these requirements: at least ${MIN_PASSPHRASE} characters.`,
  preparing: 'Preparing your encrypted backup… Your existing records will stay in place.',
  destination: 'Choose where to save the backup. A location outside Everwilt’s app storage can remain available after uninstalling.',
  saved: 'Keep the file and its passphrase safe, separately if possible. You will need both to restore.',
  notSaved: `Backup not saved. ${UNCHANGED}`,
  unverified: 'The backup was written, but Everwilt could not verify the saved copy. Check the file or save another backup.',
  saveFailed: 'Everwilt could not save the backup to that location. Choose another location and try again.',
  restoreIntro: 'Choose an Everwilt backup file and enter its passphrase. Restoring replaces your current records; it does not combine them.',
  enterPass: 'Enter the passphrase you used when creating this file.',
  checking: 'Checking backup… Your current records will stay in place until you confirm replacement.',
  replaceTitle: 'Replace current records?',
  replaceBody: 'If you want to keep your current records, create a separate encrypted backup before restoring.',
  recoveryTitle: 'Replace data on this device?',
  recoveryBody: 'Your existing data could not be opened. Everwilt cannot confirm what it contains. Restoring will replace the active data with the selected backup. The old encrypted data will be kept for recovery until the replacement is verified.',
  restoring: 'Restoring your records… Keep Everwilt open until restoration finishes.',
  restored: 'Your records were restored from the backup. Review them in Everwilt.',
  cancelled: `Restore cancelled. ${UNCHANGED}`,
  noFile: 'No backup selected.',
  newPhone: 'You do not need your old phone if you have the backup file and its passphrase.',
  forgotten: 'Everwilt cannot reset a backup passphrase. Try another backup whose passphrase you know. If you can still open your records, create a new backup.',
  fileGone: 'This file is no longer accessible. Choose it again.',
  uncertain: 'Everwilt could not confirm that restoration finished safely. Your data may still be recoverable. Do not uninstall or clear app data.',
  savedUnrecorded: 'The backup file was saved and checked, but Everwilt could not record the backup time on this phone.',
  tooLargeToBackUp: 'Your data is larger than one backup file can hold. Remove some records, then try again.',
  unknownSize: 'Everwilt could not check this file’s size, so it was not opened. Copy the file to your phone (for example, Documents) and choose it from there.',
} as const;

/** Errors from choosing/decrypting/validating a file. Nothing has been written at that stage. */
export function openErrorMessage(e: unknown): string {
  if (e instanceof Error && e.name === 'UnknownSizeError') return `${copy.unknownSize} ${UNCHANGED}`;
  if (!(e instanceof BackupError)) return `This backup could not be opened. ${UNCHANGED}`;
  switch (e.code) {
    case 'wrong-passphrase-or-damaged': return `This backup could not be opened. Check the passphrase or choose another backup file. ${UNCHANGED}`;
    case 'not-a-backup':
    case 'truncated': return `This file is incomplete or is not a supported Everwilt backup. Choose another file. ${UNCHANGED}`;
    case 'unsupported-version':
    case 'unsupported-algorithm': return `This backup format is not supported by this version of Everwilt. Try a compatible app version or choose another file. ${UNCHANGED}`;
    case 'newer-records': return `This backup uses a newer data format. Update Everwilt before trying again. ${UNCHANGED}`;
    case 'invalid-contents': return `Some records in this backup could not be validated. The backup cannot be restored. ${UNCHANGED}`;
    case 'bad-parameters':
    case 'too-large': return `This backup exceeds the supported limits or uses an unsupported format. Choose another file or a compatible version. ${UNCHANGED}`;
    default: return `This backup could not be opened. ${UNCHANGED}`;
  }
}

/** Errors from creating a backup; current records are only read. */
export function createErrorMessage(e: unknown): string {
  if (e instanceof BackupError && e.code === 'weak-passphrase') return copy.tooShort;
  if (e instanceof BackupError && e.code === 'too-large') return copy.tooLargeToBackUp;
  return 'A consistent backup could not be created. Your existing records remain available.';
}

// ---- Restore confirmation (ChatGPT C10 §4) -----------------------------------

type Counts = { preferences: number; calendarEvents: number; libraryEntries: number; libraryTags: number; wiltglassSettings?: number; wiltglassPresets?: number; seedSources?: number; seedItems?: number; seedPlaylists?: number; seedUnlocks?: number };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Contains:" line. Modules a backup's version predates are not listed as zero; warnings cover them. */
export function containsSummary(c: Counts, recordVersion: number): string {
  const parts = [c.preferences ? 'dashboard layout' : null];
  if (recordVersion >= 2) parts.push(plural(c.calendarEvents, 'calendar event', 'calendar events'));
  if (recordVersion >= 3) parts.push(plural(c.libraryEntries, 'library entry', 'library entries'), plural(c.libraryTags, 'tag', 'tags'));
  if (recordVersion >= 4) {
    parts.push(c.wiltglassSettings ? 'Wiltglass instrument settings' : 'Wiltglass: default instrument settings');
    parts.push(plural(c.wiltglassPresets ?? 0, 'saved preset', 'saved presets'));
  }
  if (recordVersion >= 5) parts.push(plural(c.seedItems ?? 0, 'Blighted Seed entry', 'Blighted Seed entries'), plural(c.seedSources ?? 0, 'media folder', 'media folders'));
  if (recordVersion >= 6) parts.push(plural(c.seedPlaylists ?? 0, 'playlist', 'playlists'));
  if (recordVersion >= 7) parts.push(plural(c.seedUnlocks ?? 0, 'collection unlock', 'collection unlocks'));
  return parts.filter(Boolean).join(', ');
}

/** Every module the backup predates gets its own warning; the version decides, not the date. */
export function compatibilityWarnings(recordVersion: number): string[] {
  const w: string[] = [];
  if (recordVersion < 2) w.push('This backup was made before Calendar records were included. Restoring it will replace your current calendar with an empty calendar.');
  if (recordVersion < 3) w.push('This backup was made before the Library was added. Restoring it will replace your current library with an empty library.');
  if (recordVersion < 4) w.push('This backup was made before Wiltglass presets were added. Restoring it will clear your current presets and reset instrument settings.');
  if (recordVersion < 5) w.push('This backup was made before Blighted Seed was added. Restoring it will clear your current Blighted Seed library records. Your original media files will not be deleted.');
  if (recordVersion < 6) w.push('This backup was made before playlists were added. Restoring it will clear your current playlists. Your library entries and media files are not affected by this.');
  if (recordVersion < 7) w.push('This backup was made before the Blighted Seed collection was added. Restoring it will clear your starting collection, unlocks, archive and any waiting discovery. Your media files are not affected.');
  return w;
}

export const replacesWiltglass = 'Restoring this backup replaces saved presets and instrument settings along with your other records.';
export const stopInstrumentFirst = 'Stop the instrument before restoring a backup.';
export const wiltglassResetAfterRestore = 'Wiltglass has been reset to its default settings. No saved presets were restored.';

/** C11 §6: backups hold library records, never the media itself or folder access. */
export const seedRestoreNote = 'This backup contains Blighted Seed library records, not the audio or video files. After restoring, select the original folders again to reconnect them.';
export const seedBackupNote = 'Your original audio and video files are not included. Keep a separate copy of those files.';
