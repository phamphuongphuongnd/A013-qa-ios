/**
 * Whole-database operations: the table list (insert order) and delete all (S-24). From A010 src/db/repos/data.ts (the
 * dump / restore half was left out: Warblebox has no backup).
 */
import { getTableName } from 'drizzle-orm';

import { mapperOf, rawAll, rawRun, rawValue } from '../raw';
import { appState, clips, favorites, settings } from '../schema';
import type { AppDb } from '../types';

/**
 * Tables in insert order (parents before children). Keys are the SQL table names (= `useLive` table names).
 */
export const TABLES = {
  clips,
  favorites,
  app_state: appState,
  settings,
} as const;
export type TableName = keyof typeof TABLES;
export const TABLE_NAMES = Object.keys(TABLES) as TableName[];

/** Every row of every table (tests). */
export type DataDump = { [K in TableName]: (typeof TABLES)[K]['$inferSelect'][] };

export function dumpTable<K extends TableName>(db: AppDb, name: K): DataDump[K] {
  const table = TABLES[name];
  return rawAll(db, `select * from "${getTableName(table)}" order by rowid`, [], mapperOf(table)) as DataDump[K];
}

export function dumpAll(db: AppDb): DataDump {
  const out = {} as Record<TableName, unknown[]>;
  for (const name of TABLE_NAMES) out[name] = dumpTable(db, name);
  return out as DataDump;
}

/**
 * S-24 "Delete everything": every row of every table except `keep`; ids restart. Files: the caller. `after` writes in
 * the same transaction.
 */
export function deleteAllRows(db: AppDb, after?: (tx: AppDb) => void, keep: readonly TableName[] = []): void {
  db.transaction((tx) => {
    const t = tx as unknown as AppDb;
    for (const name of [...TABLE_NAMES].reverse()) if (!keep.includes(name)) rawRun(t, `delete from "${getTableName(TABLES[name])}"`);
    // The table exists only once a table with AUTOINCREMENT does (clips): ids start at 1 again.
    if (rawValue(t, "select count(*) from sqlite_master where name = 'sqlite_sequence'")) rawRun(t, 'delete from sqlite_sequence');
    after?.(t);
  });
}
