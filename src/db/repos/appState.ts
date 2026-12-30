/**
 * `app_state`: key → JSON value the app keeps for itself (product.md §7). Unreadable values read as missing.
 *   recording.counter        next "Recording N" number (never repeats)
 *   draft.<originalId>       unsaved Studio settings of that original (VoiceSettings JSON)
 *   render.leftStudioAt      when Studio was last left (ms) — render cache clean-up (§3.5)
 */
import { rawRows, rawRun } from '../raw';
import type { AppDb } from '../types';

export const COUNTER_KEY = 'recording.counter';
/**
 * Files of clips whose rows were just deleted, written in the rows' transaction and removed once the files are gone
 * (B-302): a kill in between leaves files no row points at — with no row left at all the start sweep can't tell them
 * from a database that failed to open, this record can.
 */
export const DELETING_FILES_KEY = 'delete.files';
export const LEFT_STUDIO_KEY = 'render.leftStudioAt';
export const draftKey = (originalId: number) => `draft.${originalId}`;

export function getState<T>(db: AppDb, key: string): T | null {
  const row = rawRows<{ value: string }>(db, 'select "value" from "app_state" where "key" = ?', [key])[0];
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export function setState(db: AppDb, key: string, value: unknown): void {
  rawRun(db, 'insert into "app_state" ("key", "value") values (?, ?) on conflict ("key") do update set "value" = excluded."value"', [
    key,
    JSON.stringify(value),
  ]);
}

export function deleteState(db: AppDb, keys: readonly string[]): void {
  for (const k of keys) rawRun(db, 'delete from "app_state" where "key" = ?', [k]);
}

/** The next "Recording N" number (1 on a new install). */
export function peekCounter(db: AppDb): number {
  const n = getState<number>(db, COUNTER_KEY);
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : 1;
}

/** Moves the counter past `used` (never backwards). */
export function bumpCounter(db: AppDb, used: number): void {
  if (used >= peekCounter(db)) setState(db, COUNTER_KEY, used + 1);
}
