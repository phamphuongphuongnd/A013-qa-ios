/**
 * Clips + favorites + Studio drafts — the data facade screens use. OWNER: lane J. Rules: product.md §3.1–§3.5, §3.9, §7.
 *   tables     src/db/schema.ts (clips, favorites, app_state) · queries src/db/repos/
 *   writes     src/services/clips/ (files + rows, nothing left behind on a failure or a kill)
 *   engine     src/engine/{dsp,audioIO} (renderToWav → encodeM4a)
 * Reads are live (useLive): a hook re-renders after any write to its table. Writes reject with EngineError codes the
 * screens already handle ('no_space' = the "Not enough storage" dialog, 'io', 'cancelled'…).
 *
 * Jest: call `installTestClips()` from `@/data/testing/clips` (in-memory database + fake files + mock engine, seeded with
 * product.md §8) before rendering a screen that reads clips.
 */
import { TABLE_NAMES } from '@/db/repos/data';
import { clipTotals, getClip, getClipPeaks, listClips, listVoicesOf, recentClips } from '@/db/repos/clips';
import { listFavorites } from '@/db/repos/favorites';
import { deleteAllData } from '@/db/services/deleteAll';
import { storageUse } from '@/db/services/housekeeping';
import { markTablesChanged, useLive, type LiveTable } from '@/db/useLive';
import * as audioIO from '@/engine/audioIO';
import * as dsp from '@/engine/dsp';
import type { EffectId, RelPath, VoiceSettings } from '@/engine/types';
import type { Clip, ClipOrigin, ClipQuery, ClipVideo } from '@/domain/clips';
import { enterStudio as enter, leaveStudio as leave, trimRenderCache } from '@/services/clips/cache';
import * as edit from '@/services/clips/edit';
import { newOriginalPath, newVideoPath as videoPath } from '@/services/clips/files';
import * as originals from '@/services/clips/originals';
import type { ClipDeps } from '@/services/clips/ports';
import { loadSampleClips } from '@/services/clips/samples';
import * as voices from '@/services/clips/voices';

export type { Clip, ClipFilter, ClipKind, ClipOrigin, ClipQuery, ClipSort, ClipVideo } from '@/domain/clips';

// ── Wiring ───────────────────────────────────────────────────────────────────
let deps: ClipDeps | null = null;

/** The phone's deps, built on first use (opening the database is lazy too). */
function D(): ClipDeps {
  if (!deps) {
    // Lazy: importing this facade must not load the real database (Jest installs its own first).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { appDeps } = require('@/db/app') as typeof import('@/db/app');
    deps = {
      db: appDeps.db,
      files: appDeps.files,
      clock: appDeps.clock,
      token: appDeps.token,
      emptyCache: appDeps.emptyCache,
      engine: {
        renderToWav: (...a) => dsp.renderToWav(...a),
        cancelRender: () => dsp.cancelRender(),
        encodeM4a: (...a) => audioIO.encodeM4a(...a),
        peaks: (...a) => dsp.peaks(...a),
        freeBytes: () => audioIO.freeBytes(),
        recoverPartial: () => audioIO.recoverPartial(),
      },
    };
  }
  return deps;
}

/** Tests (via `@/data/testing/clips`): use these deps instead of the phone's; null = back to the phone's. */
export function setClipDeps(next: ClipDeps | null): void {
  deps = next;
  recovering = null;
  recoveredTaken = false;
}

/** Screens refresh at once (on the phone the database listener also fires; both coalesce into one refresh). */
const changed = (...tables: LiveTable[]) => markTablesChanged(tables);

// ── Reads (hooks re-render on every change) ───────────────────────────────────
export function useClips(q: ClipQuery = {}): Clip[] {
  'use no memo';
  const { search, filter, sort } = q;
  return useLive(() => listClips(D().db, { search, filter, sort }), [search, filter, sort], ['clips']);
}
export function useClip(id: number): Clip | null {
  'use no memo';
  return useLive(() => getClip(D().db, id), [id], ['clips']);
}
export function useRecentClips(n = 3): Clip[] {
  'use no memo';
  return useLive(() => recentClips(D().db, n), [n], ['clips']);
}
/** Voices made from an original (S-07 "Voices from this recording"). */
export function useVoicesOf(originalId: number): Clip[] {
  'use no memo';
  return useLive(() => listVoicesOf(D().db, originalId), [originalId], ['clips']);
}
/** "38 clips · 214 MB on this phone": sounds + videos + the render cache (product.md §3.5). */
export function useStorageSummary(): { count: number; bytes: number } {
  'use no memo';
  return useLive(
    () => {
      const d = D();
      const t = clipTotals(d.db);
      // B-302: what the folders really hold (a file left by a cut-off delete counts until it is gone), not the rows.
      try {
        return { count: t.count, bytes: storageUse(d.files) };
      } catch {
        return { count: t.count, bytes: t.bytes };
      }
    },
    [],
    ['clips'],
  );
}
export function useFavoriteEffects(): EffectId[] {
  'use no memo';
  return useLive(() => listFavorites(D().db), [], ['favorites']);
}

/** One clip right now (outside render, e.g. before navigating). */
export function getClipNow(id: number): Clip | null {
  return getClip(D().db, id);
}

/**
 * `n` waveform values 0…1 for a clip (S-07 player, the video): a voice's stored peaks (its M4A cannot be read for peaks,
 * B-002), else the engine reads the WAV. Rejects like dsp.peaks when neither works (the caller draws a flat line).
 */
export async function clipPeaks(clip: Pick<Clip, 'id' | 'file'>, n: number): Promise<number[]> {
  if (n <= 0) return [];
  const kept = getClipPeaks(D().db, clip.id);
  if (!kept) return dsp.peaks(clip.file, n);
  return Array.from({ length: n }, (_, i) => {
    const a = Math.floor((i * kept.length) / n);
    const b = Math.max(a + 1, Math.floor(((i + 1) * kept.length) / n));
    let m = 0;
    for (let k = a; k < b && k < kept.length; k++) m = Math.max(m, kept[k] ?? 0);
    return m;
  });
}

// ── Writes ───────────────────────────────────────────────────────────────────
/** "Recording 13" — never repeats (product.md §3.2). */
export async function nextRecordingName(): Promise<string> {
  return originals.nextRecordingName(D());
}
/** Where the engine should write a new original (recording `startRecording(out)` / import `importMedia(…, out)`). */
export function newRecordingPath(): RelPath {
  return newOriginalPath(D());
}
/** Where the video engine should write clip `clipId`'s video (`createVideo({ out })`), then `setClipVideo`. */
export function newVideoPath(clipId: number): RelPath {
  return videoPath(D(), clipId);
}
/** Absolute file:// uri (share sheet, video player). */
export function fileUri(path: RelPath): string {
  return D().files.uri(path);
}
/**
 * After stop / import: the file is already written by the engine; this adopts it (no orphan files). No `name` → the next
 * "Recording N"; a typed "Recording N" also moves the counter past N. Rejects 'no_space' when the phone is full.
 */
export async function addOriginal(input: {
  file: RelPath;
  durationMs: number;
  origin: ClipOrigin;
  name?: string;
}): Promise<Clip> {
  const clip = await originals.addOriginal(D(), input);
  changed('clips', 'app_state');
  return clip;
}
/**
 * Render (dsp.renderToWav) → encode (audioIO.encodeM4a) → insert. `name` null = default
 * "<original> · <Voice 1>[ + <Voice 2>]". Same settings already saved for this original → returns it, existed: true
 * (no layers and no background → the original itself, existed: true). Rejects 'no_space' (checked before rendering:
 * length × bit rate + 20 MB), 'cancelled' (dsp.cancelRender), 'io'. Saves run one at a time.
 */
export async function saveVoice(
  sourceId: number,
  settings: VoiceSettings,
  name: string | null,
  onProgress?: (fraction: number) => void,
): Promise<{ clip: Clip; existed: boolean }> {
  const r = await voices.saveVoice(D(), sourceId, settings, name, onProgress);
  if (!r.existed) changed('clips');
  return r;
}
/** 1–40 characters (trimmed); empty rejects 'empty_name'. */
export async function renameClip(id: number, name: string): Promise<void> {
  edit.renameClip(D(), id, name);
  changed('clips');
}
/** Deleting an original also deletes its voices (caller has asked, product.md §3.1). Removes files too. */
export async function deleteClips(ids: number[]): Promise<void> {
  edit.deleteClips(D(), ids);
  changed('clips', 'app_state');
}
/** One video per clip: a new one replaces the old (whose file is deleted). */
export async function setClipVideo(id: number, video: ClipVideo): Promise<void> {
  edit.setClipVideo(D(), id, video);
  changed('clips');
}
export async function toggleFavorite(effect: EffectId): Promise<boolean> {
  const on = edit.toggleFavorite(D(), effect);
  changed('favorites');
  return on;
}
/** Studio keeps unsaved settings per original (product.md §3.4: no "discard changes?" prompt). Stored in the database. */
export function getStudioDraft(sourceId: number): VoiceSettings | null {
  return edit.getStudioDraft(D(), sourceId);
}
export function setStudioDraft(sourceId: number, settings: VoiceSettings | null): void {
  try {
    edit.setStudioDraft(D(), sourceId, settings);
  } catch {
    // Phone full: the draft is a convenience, the screen keeps its own state.
  }
}

// ── Studio render cache (product.md §3.5) ──────────────────────────────────────
/** Studio mounted: a cache idle > 1 h or > 200 MB is deleted first. */
export function enterStudio(): void {
  enter(D());
}
/** Studio unmounted: the cache is deleted an hour later (or now when > 200 MB). */
export function leaveStudio(): void {
  leave(D());
}

// ── App start ────────────────────────────────────────────────────────────────
let recovering: Promise<Clip | null> | null = null;
let recoveredTaken = false;

/**
 * Once per app run (start-up housekeeping calls it before the orphan sweep): a recording cut off by a kill becomes an
 * original (product.md §3.3). Never rejects.
 */
export function recoverLastRecording(): Promise<Clip | null> {
  recovering ??= originals.recoverRecording(D()).then(
    (c) => {
      if (c) changed('clips', 'app_state');
      return c;
    },
    () => null,
  );
  return recovering;
}
/** The Record screen: the rescued clip, once per run (→ toast "We recovered your last recording"), else null. */
export async function takeRecoveredRecording(): Promise<Clip | null> {
  const c = await recoverLastRecording();
  if (!c || recoveredTaken) return null;
  recoveredTaken = true;
  return c;
}
/** Start-up: delete a stale render cache. Never throws. */
export function trimRenderCacheNow(): void {
  trimRenderCache(D());
}

// ── Delete all (S-12) ────────────────────────────────────────────────────────
/**
 * Every clip, voice, video, favorite, draft and the render cache (src/db/services/deleteAll.ts: safe against a kill), and
 * the app's folders in the phone's cache (B-860: shared copies, Studio preview PCM). Ringtones already saved to the phone
 * (MediaStore) are outside the app and stay. Throws only when nothing was deleted.
 */
export function deleteAllClips(): void {
  // A preview that played to its end keeps its PCM file open (and on disk) until it is stopped: the native side unlinks it
  // on stop, the cache wipe below takes the folder.
  dsp.stopPreview();
  deleteAllData(D());
  changed(...TABLE_NAMES);
}

// ── QA ───────────────────────────────────────────────────────────────────────
/** Dev / QA builds: product.md §8 sample clips + generated rows up to `count` (scroll test). Returns rows added. */
export function loadQaSamples(count = 120): number {
  const n = loadSampleClips(D(), count);
  changed('clips', 'favorites', 'app_state');
  return n;
}
