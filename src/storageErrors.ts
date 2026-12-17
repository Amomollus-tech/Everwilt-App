/** The encrypted database exists but this device's key is gone. Nothing is deleted. */
export class MissingDatabaseKeyError extends Error {
  constructor() {
    super('The encryption key for existing data is missing on this device');
    this.name = 'MissingDatabaseKeyError';
  }
}

/** The key is present but cannot open the database (wrong key or damaged file). Nothing is deleted. */
export class EncryptedDatabaseUnreadableError extends Error {
  constructor(cause: unknown) {
    super('The encrypted database could not be opened', { cause });
    this.name = 'EncryptedDatabaseUnreadableError';
  }
}

/** The native build lacks SQLCipher; refuse to store data unencrypted. */
export class EncryptionUnavailableError extends Error {
  constructor() {
    super('Database encryption is not available in this build');
    this.name = 'EncryptionUnavailableError';
  }
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function isValidKeyHex(hex: string | null): hex is string {
  return hex !== null && /^[0-9a-f]{64}$/.test(hex);
}

/** True only for SQLite's "file is not a database" (SQLITE_NOTADB, code 26). */
export function isNotADatabaseError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return /file is not a database|SQLITE_NOTADB|\(code 26\b|code=26\b/i.test(msg);
}
