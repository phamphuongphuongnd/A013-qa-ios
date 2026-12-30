/**
 * App-start clean-up, storage numbers ("Using 184 MB") and Delete all data.
 */
import { DELETING_FILES_KEY, deleteState, getState } from '@/db/repos/appState';
import { clipFilePaths } from '@/db/repos/clips';

import { isInFlight } from './inFlight';
import { CACHE_DIR, INCOMING_DIR, USER_ROOTS, assertAppPath } from './paths';
import type { AppDeps, FileStore } from './ports';

/**
 * Every file a row points at (clip sounds + videos). While it is empty the orphan sweep below does nothing (no row at
 * all = keep every file).
 */
export function usedFilePaths(db: AppDeps['db']): Set<string> {
  return new Set<string>(clipFilePaths(db));
}

/**
 * Run once per app start, after the first screen (src/services/startup.ts): copies cut off by a kill, and files in the
 * user folders no row points at (a save interrupted between moving the file and writing its row). Never throws.
 */
export function cleanUpOnStart(deps: Pick<AppDeps, 'db' | 'files'>, used: Set<string> = usedFilePaths(deps.db)): { orphans: number } {
  let orphans = 0;
  // B-302: a clip delete killed between its rows and its files (src/services/clips/edit.ts) — even the last clip.
  try {
    const left = getState<unknown>(deps.db, DELETING_FILES_KEY);
    if (Array.isArray(left)) {
      for (const p of left) {
        if (typeof p !== 'string' || used.has(p)) continue;
        try {
          assertAppPath(p);
        } catch {
          continue; // never outside the user's folders
        }
        if (deps.files.exists(p)) {
          deps.files.deleteFile(p);
          orphans++;
        }
      }
    }
    if (left != null) deleteState(deps.db, [DELETING_FILES_KEY]);
  } catch {
    // Next start.
  }
  // A copy from the cache cut off by a crash (adoptFile.ts): nothing points at it.
  try {
    for (const p of deps.files.list(INCOMING_DIR)) if (!isInFlight(p)) deps.files.deleteFile(p);
  } catch {
    // Next start.
  }
  try {
    // No row at all but files on disk is not "an interrupted save" (a database that failed to open): keep the files — losing someone's photos is worse than a few stray MB. After "Delete everything"
    // its own record says which files go (deleteAll.ts, run before this).
    if (used.size === 0) return { orphans };
    for (const root of USER_ROOTS) {
      for (const p of deps.files.list(root)) {
        if (!used.has(p) && !isInFlight(p)) {
          deps.files.deleteFile(p);
          orphans++;
        }
      }
    }
  } catch {
    // Next start.
  }
  return { orphans };
}

/** "Using 184 MB": bytes of the user's files + the render cache (product.md §3.5; the database is tiny next to them). */
export const storageUse = (files: Pick<FileStore, 'dirSize'>): number =>
  [...USER_ROOTS, CACHE_DIR].reduce((sum, dir) => sum + files.dirSize(dir), 0);

export { deleteAllData } from './deleteAll';

/** Delete all: the Delete button is enabled once "DELETE" is typed (case-sensitive, spaces around ignored). */
export const deleteConfirmed = (typed: string) => typed.trim() === 'DELETE';

/** "184 MB" · "85 KB" (decimal units, like the phone's Files app). The next unit starts where rounding would say "1000 KB". */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  if (n < 999_500) return `${Math.round(n / 1000)} KB`;
  if (n < 999_500_000) return `${Math.round(n / 1_000_000)} MB`;
  return `${(n / 1_000_000_000).toFixed(1)} GB`;
}
