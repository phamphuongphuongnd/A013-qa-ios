import type { AppDb } from '../types';

/** One transaction; the repositories' raw SQL runs inside it (same connection). Don't nest: the phone's driver throws. */
export function inTx<T>(db: AppDb, fn: (tx: AppDb) => T): T {
  // A failed write can end the transaction by itself (a full disk does), and then Drizzle's `rollback` fails too: that
  // second error would hide the first one, the one that says why (A004 Q3c-01).
  let first: { error: unknown } | null = null;
  try {
    return db.transaction((tx) => {
      try {
        return fn(tx as unknown as AppDb);
      } catch (error) {
        first = { error };
        throw error;
      }
    });
  } catch (error) {
    throw (first as { error: unknown } | null)?.error ?? error;
  }
}
