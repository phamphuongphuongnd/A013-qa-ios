/**
 * "Delete everything" (A003 S-24), safe against the app being killed half-way (the user's photos must never stay behind).
 *
 * Two records say how far it got:
 *  - the mark, the file `delete-all.pending` (a random token): written before the first row goes, removed when every file
 *    is really gone;
 *  - the setting `deletePending` (same token + the files that existed at that moment): written in the SAME transaction
 *    that empties the tables, removed last.
 *
 * Next start (src/services/startup.ts, before any screen reads):
 *  - mark, no `deletePending` with its token ⇒ the rows are still there ⇒ delete everything now;
 *  - `deletePending` ⇒ the rows are gone ⇒ delete only the files it names. Whatever the user made since has other names
 *    (time + random token), so new data is never touched.
 *
 * The mark can't be written (phone full): the delete goes on — it is how the user frees space. The only thing lost is the
 * short moment before the rows' transaction commits: killed there, nothing has been deleted and everything still shows.
 * After it, `deletePending` alone is enough.
 *
 * The phone's cache folder (B-860: shared copies named after the clip, Studio preview PCM) is emptied with the temporary
 * folders, before the rows go — so a kill there leaves the mark, and the next start empties it again. It holds no row's
 * file, so `deletePending` does not list it; a start that completes a cut-off delete empties it once more.
 */
import { deleteAllRows, type TableName } from '@/db/repos/data';
import { getSetting, resetSettings, updateSettings, type DeletePending } from '@/db/repos/settings';

import { APP_ROOTS, DELETE_ALL_MARK, TEMP_DIRS, assertAppPath } from './paths';
import type { AppDeps, FileStore } from './ports';

type Deps = Pick<AppDeps, 'db' | 'files' | 'emptyCache'>;

/**
 * Warblebox's "Delete all clips" (product.md §3.9) removes recordings, voices, videos (+ favorites, drafts, the name
 * counter, the render cache); the user's settings (theme, onboarding done) stay — B-302 checked against product.md.
 */
const KEPT: readonly TableName[] = ['settings'];

/**
 * 'nothing' = no delete under way · 'done' = completed now · 'files_left' = some file could not be deleted (the next start
 * tries again).
 */
export type DeleteAllState = 'nothing' | 'done' | 'files_left';

const markOf = (token: string) => JSON.stringify({ v: 1, token });

/** Returns the token this delete runs under. */
function writeMark(files: FileStore, token: string): string {
  try {
    files.writeText(DELETE_ALL_MARK, markOf(token));
    if (files.readText(DELETE_ALL_MARK) === markOf(token)) return token;
  } catch {
    // Phone full: go on without it (see the file comment).
  }
  files.deleteFile(DELETE_ALL_MARK);
  // An older mark that can be neither replaced nor removed: take its token over, or the next start would read it as a
  // delete whose rows are still there.
  return readMark(files) ?? token;
}

/** null = no mark, or one cut off while it was being written (nothing had been deleted yet: the user can press again). */
function readMark(files: FileStore): string | null {
  try {
    const m = JSON.parse(files.readText(DELETE_ALL_MARK) ?? 'null') as { v?: unknown; token?: unknown } | null;
    return m && m.v === 1 && typeof m.token === 'string' && m.token ? m.token : null;
  } catch {
    return null;
  }
}

/** Nothing was deleted and the app stays in use: a later start must not delete what is made from now on. */
function dropMark(files: FileStore): void {
  files.deleteFile(DELETE_ALL_MARK);
  if (!files.exists(DELETE_ALL_MARK)) return;
  try {
    files.writeText(DELETE_ALL_MARK, ''); // can't be removed: make it unreadable
  } catch {
    // Both refused.
  }
}

const isAppPath = (p: string) => {
  try {
    return !!assertAppPath(p, APP_ROOTS);
  } catch {
    return false;
  }
};

/** The phone's cache folder (see the file comment). Never throws. */
function emptyCache(deps: Deps): void {
  try {
    deps.emptyCache?.();
  } catch {
    // Cache only: the next delete / start tries again.
  }
}

/** The rows in one transaction, then the files. Throws only when the rows could not be deleted (nothing is lost then). */
function wipe(deps: Deps, token: string): void {
  const { db, files } = deps;
  // Temporary files first: on a full phone SQLite needs a little room to delete.
  emptyCache(deps);
  for (const dir of TEMP_DIRS) files.deleteDir(dir);
  const pending: DeletePending = { token, files: APP_ROOTS.flatMap((root) => files.list(root)) };
  try {
    deleteAllRows(db, (tx) => updateSettings(tx, { deletePending: pending }), KEPT);
  } catch (e) {
    dropMark(files);
    throw e;
  }
  try {
    // Whole folders: nothing new can be in them yet. What refuses is tried file by file next.
    for (const root of APP_ROOTS) files.deleteDir(root);
  } catch {
    // finishFiles / the next start.
  }
  finishFiles(deps, pending);
}

/** The files of a delete whose rows are gone. Never throws. */
function finishFiles({ db, files }: Deps, pending: DeletePending): DeleteAllState {
  try {
    const left = pending.files.filter((p) => {
      if (!isAppPath(p)) return false; // never delete outside the app's folders
      if (files.exists(p)) files.deleteFile(p);
      return files.exists(p);
    });
    if (left.length) {
      if (left.length < pending.files.length) updateSettings(db, { deletePending: { ...pending, files: left } });
      return 'files_left';
    }
    // The mark before the setting: a mark alone means "the rows are still to be deleted".
    files.deleteFile(DELETE_ALL_MARK);
    if (files.exists(DELETE_ALL_MARK)) return 'files_left';
    resetSettings(db, ['deletePending']);
    return 'done';
  } catch {
    return 'files_left';
  }
}

/** S-12 "Delete all clips": every row but the settings (KEPT), every file of the app. */
export function deleteAllData(deps: Pick<AppDeps, 'db' | 'files' | 'token' | 'emptyCache'>): void {
  wipe(deps, writeMark(deps.files, deps.token()));
}

/**
 * Completes a "Delete everything" that was cut off. `beforeScreens`: the call at app start, the only one that may still
 * delete rows; the later one (housekeeping, the user is already in the app) only deletes the files left. Never throws.
 */
export function finishDeleteAll(deps: Deps, beforeScreens: boolean): DeleteAllState {
  try {
    const token = deps.files.exists(DELETE_ALL_MARK) ? readMark(deps.files) : null;
    let pending = getSetting(deps.db, 'deletePending');
    if (token && pending?.token !== token) {
      if (beforeScreens) {
        wipe(deps, token);
        pending = getSetting(deps.db, 'deletePending');
        return pending ? 'files_left' : 'done';
      }
      dropMark(deps.files);
    }
    if (pending) {
      // Killed after the rows went: the cache was emptied before them, once more in case something refused. Not on the
      // later call: the user is in the app again and may have just shared a new clip.
      if (beforeScreens) emptyCache(deps);
      return finishFiles(deps, pending);
    }
    if (!token && deps.files.exists(DELETE_ALL_MARK)) deps.files.deleteFile(DELETE_ALL_MARK);
  } catch {
    // The rows could not be deleted: everything still shows, the user can press again.
  }
  return 'nothing';
}
