/**
 * Jest: the clips facade on an in-memory database + fake files + mock engine. Screen tests:
 *
 *   jest.mock('expo-sqlite', () => require('@/data/testing/clips').expoSqliteMock());
 *   beforeEach(() => installTestClips());          // product.md §8 rows, favorites Robot · Chipmunk · Cave
 *   afterEach(() => uninstallTestClips());
 *
 * `installTestClips({ seed: false })` starts empty. The returned deps expose `files` and `engine` (switches for
 * failures: `engine.free`, `engine.failRender`, …).
 */
import { setClipDeps } from '@/data/clips';
import { loadSampleClips } from '@/services/clips/samples';
import { makeClipTestDeps, type ClipTestDeps } from '@/services/clips/testing/engine';

export function installTestClips(opts: { seed?: boolean; now?: string } = {}): ClipTestDeps {
  const d = makeClipTestDeps({ now: opts.now });
  if (opts.seed !== false) loadSampleClips(d, 0);
  setClipDeps(d);
  return d;
}

export function uninstallTestClips(): void {
  setClipDeps(null);
}

/** expo-sqlite as the facade's live hooks need it in Jest (no database events: the facade marks its own writes). */
export const expoSqliteMock = () => ({ addDatabaseChangeListener: () => ({ remove() {} }) });
