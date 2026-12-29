/**
 * Where clip files go. Names are time + random token (never the row id: ids restart after "Delete all", and a name used
 * twice would let a half-finished delete remove a new clip — src/db/services/deleteAll.ts). Every new name is held from
 * the start-up orphan sweep for this run (the engine writes it before its row exists).
 */
import { engineError, type EngineError } from '@/engine/types';
import { holdFromCleanup } from '@/db/services/inFlight';
import { CLIPS_DIR, INCOMING_DIR, VIDEOS_DIR, stamp } from '@/db/services/paths';

import type { ClipDeps } from './ports';

const safe = (t: string) => t.replace(/[^a-z0-9]/gi, '').slice(0, 12) || '0';

function held(path: string): string {
  holdFromCleanup(path);
  return path;
}

/** `clips/r-20261228-140501-ab12cd.wav` (an original: recording / import target). */
export const newOriginalPath = (d: Pick<ClipDeps, 'clock' | 'token'>) =>
  held(`${CLIPS_DIR}/r-${stamp(d.clock.now())}-${safe(d.token())}.wav`);

/** `clips/v-….m4a` (a saved voice). */
export const newVoicePath = (d: Pick<ClipDeps, 'clock' | 'token'>) => held(`${CLIPS_DIR}/v-${stamp(d.clock.now())}-${safe(d.token())}.m4a`);

/** `videos/c<id>-….mp4` (a sound-wave video of clip `id`). */
export const newVideoPath = (d: Pick<ClipDeps, 'clock' | 'token'>, clipId: number) =>
  held(`${VIDEOS_DIR}/c${clipId}-${stamp(d.clock.now())}-${safe(d.token())}.mp4`);

/** The full-length WAV a voice is rendered to before encoding: `incoming/<same stem>.wav` (emptied at start). */
export const tempWavFor = (voicePath: string) => `${INCOMING_DIR}/${voicePath.split('/').pop()!.replace(/\.[^.]+$/, '')}.wav`;

export const isUnder = (path: string, dir: string) => path.startsWith(`${dir}/`) && !path.includes('..');

/** Deletes without ever throwing (a file left behind is the orphan sweep's). */
export function dropFiles(d: Pick<ClipDeps, 'files'>, paths: readonly (string | null | undefined)[]): void {
  for (const p of paths) {
    if (!p) continue;
    try {
      d.files.deleteFile(p);
    } catch {
      // Next start's sweep.
    }
  }
}

const ENGINE_CODES = new Set(['cancelled', 'no_space', 'mic_denied', 'mic_busy', 'unsupported', 'no_audio', 'corrupt', 'too_short', 'io', 'not_implemented']);

/** SQLite / file errors that mean "the phone is full" become EngineError 'no_space' (the screens' storage dialog). */
export function asNoSpace(e: unknown): unknown {
  const msg = e instanceof Error ? e.message : String(e);
  const code = String((e as Partial<EngineError> | null)?.code ?? '');
  // SQLite drivers set their own `code` (better-sqlite3 'SQLITE_FULL'); an engine error already has its final one.
  if (/SQLITE_FULL|ENOSPC/.test(code) || (!ENGINE_CODES.has(code) && /SQLITE_FULL|disk is full|ENOSPC|no space/i.test(msg))) {
    return engineError('no_space', msg);
  }
  return e;
}
