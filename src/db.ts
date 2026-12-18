export type SqlValue = string | number | null;

/**
 * Minimal async SQL surface used by the app. Production uses expo-sqlite
 * (src/storage.ts); tests use Node's built-in SQLite (tests/support). Keeping
 * schema and persistence logic behind this interface lets migrations be
 * exercised against a real SQLite engine in CI without a device.
 */
export interface SqlDatabase {
  getFirst<T>(sql: string, ...params: SqlValue[]): Promise<T | null>;
  /** All rows; callers must bound the query (LIMIT) themselves. */
  getAll<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
  run(sql: string, ...params: SqlValue[]): Promise<void>;
  exec(sql: string): Promise<void>;
  /** Runs fn in an exclusive transaction; rolls back if fn throws. */
  transaction(fn: (tx: SqlDatabase) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}
