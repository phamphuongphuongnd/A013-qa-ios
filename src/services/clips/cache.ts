/**
 * Render cache (Studio previews in cache/render/, product.md §3.5): deleted once Studio has been left for more than an
 * hour, or when it holds more than 200 MB. Never touched while Studio is open (its preview may be playing from it).
 * Checked when Studio opens / closes, an hour after it closed (while the app runs) and at app start.
 */
import { LEFT_STUDIO_KEY, deleteState, getState, setState } from '@/db/repos/appState';
import { RENDER_CACHE_DIR } from '@/db/services/paths';

import type { ClipDeps } from './ports';

export const RENDER_CACHE_MAX_BYTES = 200 * 1024 * 1024;
export const RENDER_CACHE_MAX_IDLE_MS = 60 * 60 * 1000;

type Deps = Pick<ClipDeps, 'db' | 'files' | 'clock'>;

let studiosOpen = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Deletes the cache when it is due. Returns whether it did. Never throws. */
export function trimRenderCache(d: Deps): boolean {
  if (studiosOpen > 0) return false;
  try {
    const bytes = d.files.dirSize(RENDER_CACHE_DIR);
    const left = getState<number>(d.db, LEFT_STUDIO_KEY);
    const idle = typeof left === 'number' ? d.clock.now().getTime() - left : Infinity;
    if (bytes === 0 && left == null) return false;
    if (bytes <= RENDER_CACHE_MAX_BYTES && idle <= RENDER_CACHE_MAX_IDLE_MS) return false;
    d.files.deleteDir(RENDER_CACHE_DIR);
    deleteState(d.db, [LEFT_STUDIO_KEY]);
    return true;
  } catch {
    return false;
  }
}

/** Studio opened (a stale cache goes first). */
export function enterStudio(d: Deps): void {
  trimRenderCache(d);
  studiosOpen++;
  if (timer) clearTimeout(timer);
  timer = null;
}

/** Studio closed: remember when, trim if over 200 MB, check again in an hour. */
export function leaveStudio(d: Deps): void {
  studiosOpen = Math.max(0, studiosOpen - 1);
  if (studiosOpen > 0) return;
  try {
    setState(d.db, LEFT_STUDIO_KEY, d.clock.now().getTime());
  } catch {
    // Phone full: the size rule and the next start still apply.
  }
  trimRenderCache(d);
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    trimRenderCache(d);
  }, RENDER_CACHE_MAX_IDLE_MS + 1000);
  // Node (Jest) must not wait an hour for it; React Native has no unref.
  (timer as { unref?: () => void }).unref?.();
}

/** Tests. */
export function resetStudioCounter(): void {
  studiosOpen = 0;
  if (timer) clearTimeout(timer);
  timer = null;
}
