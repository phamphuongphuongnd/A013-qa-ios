/**
 * Jest only. A small "notes"-shaped table created next to the real schema, so the generic data layer (raw.ts, stmtCache.ts:
 * every column kind, insert / update of only the fields given, the async API) keeps being tested although the app itself has
 * only the `settings` table. Not part of the app: `makeFixtureDb()` runs the real migrations and then adds this table.
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { mapperOf, rawAll, rawGet, rawInsert, rawRun, rawValue } from '../raw';
import type { AppDb } from '../types';
import { makeTestDb } from './testDb';

export const notes = sqliteTable('notes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  amountCents: integer('amount_cents'),
  date: text('date').notNull(),
  photoPath: text('photo_path'),
  createdAt: text('created_at').notNull().default('2026-01-01T00:00:00.000Z'),
  updatedAt: text('updated_at').notNull().default('2026-01-01T00:00:00.000Z'),
});
export type NoteRow = typeof notes.$inferSelect;

const DDL = `create table "notes" (
  "id" integer primary key autoincrement not null,
  "title" text not null,
  "body" text not null default '',
  "amount_cents" integer,
  "date" text not null,
  "photo_path" text,
  "created_at" text not null default '2026-01-01T00:00:00.000Z',
  "updated_at" text not null default '2026-01-01T00:00:00.000Z'
)`;

export function makeFixtureDb(): AppDb {
  const db = makeTestDb();
  rawRun(db, DDL);
  return db;
}

const mapNote = mapperOf(notes);
export const listNotes = (db: AppDb): NoteRow[] => rawAll(db, 'select * from "notes" order by "id" desc', [], mapNote);
export const getNote = (db: AppDb, id: number): NoteRow | null => rawGet(db, 'select * from "notes" where "id" = ?', [id], mapNote);
export const insertNote = (db: AppDb, row: Omit<NoteRow, 'id'>): number => rawInsert(db, notes, row);
export const countNotes = (db: AppDb) => Number(rawValue(db, 'select count(*) from "notes"') ?? 0);
