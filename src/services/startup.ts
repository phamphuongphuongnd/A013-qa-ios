/**
 * Startup jobs called by app/_layout.tsx, so the lanes never edit the root layout (pattern: A002 src/services/app.ts).
 */
import { recoverLastRecording, trimRenderCacheNow } from '@/data/clips';
import { db } from '@/db';
import { finishDeleteAll } from '@/db/services/deleteAll';
import { cleanUpOnStart } from '@/db/services/housekeeping';
import { expoFileStore } from '@/db/services/native/expoFiles';
import { dropLeftPicks, emptyCache } from '@/features/settings/cacheNative';
import { perfMark } from '@/perf/marks';

/**
 * After migrations, BEFORE any screen reads: complete a "Delete everything" that was killed half-way
 * (src/db/services/deleteAll.ts). Cold start: one file check, one setting; the rest only runs when something was left.
 * `beforeScreens`: true for the call at app start, false for the later one (housekeeping).
 */
export async function runStartupRecovery(beforeScreens = true): Promise<void> {
  // Not dsp.stopPreview(): nothing plays this early, and loading the native module here would slow the cold start.
  finishDeleteAll({ db, files: expoFileStore, emptyCache }, beforeScreens);
}

/** Lets the JS thread draw / take a tap between two jobs. */
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * After the first screen: the recovery once more (a no-op when already done), a recording cut off by a kill adopted as
 * a clip (BEFORE the sweep: its file has no row yet), then copies cut off by a kill, files no row points at, left copies
 * of picked files in the cache, and a stale render cache. Never throws.
 */
export async function runStartupHousekeeping(): Promise<void> {
  perfMark('housekeeping');
  await runStartupRecovery(false).catch(() => {});
  await breathe();
  await recoverLastRecording().catch(() => null);
  cleanUpOnStart({ db, files: expoFileStore });
  dropLeftPicks();
  trimRenderCacheNow();
  perfMark('housekept');
}
