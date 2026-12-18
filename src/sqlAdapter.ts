import type { SqlDatabase, SqlValue } from './db.ts';

/** The subset of expo-sqlite's SQLiteDatabase this app uses. */
export interface RawAsyncDb {
  getFirstAsync<T>(sql: string, ...params: SqlValue[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
  runAsync(sql: string, ...params: SqlValue[]): Promise<unknown>;
  execAsync(sql: string): Promise<void>;
  closeAsync(): Promise<void>;
}

/**
 * Wraps one connection so every operation runs strictly in order, and
 * transactions are BEGIN IMMEDIATE / COMMIT / ROLLBACK on that same
 * connection. Deliberately avoids expo-sqlite's withExclusiveTransactionAsync,
 * which opens a second connection that would not carry the SQLCipher key.
 */
/**
 * The transaction failed AND its rollback failed: the database state is unknown.
 * Callers must not report "unchanged" after this.
 */
export class TransactionRollbackError extends Error {
  readonly original: unknown;
  constructor(original: unknown, rollbackError: unknown) {
    super('Transaction failed and could not be rolled back', { cause: rollbackError });
    this.name = 'TransactionRollbackError';
    this.original = original;
  }
}

export function serialAdapter(db: RawAsyncDb): SqlDatabase {
  const direct: SqlDatabase = {
    getFirst: <T>(sql: string, ...params: SqlValue[]) => db.getFirstAsync<T>(sql, ...params),
    getAll: <T>(sql: string, ...params: SqlValue[]) => db.getAllAsync<T>(sql, ...params),
    run: async (sql, ...params) => { await db.runAsync(sql, ...params); },
    exec: sql => db.execAsync(sql),
    transaction: () => Promise.reject(new Error('Nested transactions are not supported')),
    close: () => Promise.reject(new Error('Cannot close inside a transaction')),
  };
  let tail: Promise<unknown> = Promise.resolve();
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = tail.then(job, job);
    tail = result.catch(() => undefined);
    return result;
  }
  return {
    getFirst: <T>(sql: string, ...params: SqlValue[]) => enqueue(() => direct.getFirst<T>(sql, ...params)),
    getAll: <T>(sql: string, ...params: SqlValue[]) => enqueue(() => direct.getAll<T>(sql, ...params)),
    run: (sql, ...params) => enqueue(() => direct.run(sql, ...params)),
    exec: sql => enqueue(() => direct.exec(sql)),
    transaction: fn => enqueue(async () => {
      await db.execAsync('BEGIN IMMEDIATE');
      try {
        await fn(direct);
        await db.execAsync('COMMIT');
      } catch (e) {
        try { await db.execAsync('ROLLBACK'); } catch (rollbackError) { throw new TransactionRollbackError(e, rollbackError); }
        throw e;
      }
    }),
    close: () => enqueue(() => db.closeAsync()),
  };
}
