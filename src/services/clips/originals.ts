/** Originals: adopt a file the engine wrote (recording / import / rescued recording) as a clip row (product.md §3.1, §3.2). */
import { MIN_CLIP_MS, engineError, type RelPath } from '@/engine/types';
import type { Clip, ClipOrigin } from '@/domain/clips';
import { validName } from '@/domain/voiceSettings';
import { bumpCounter, peekCounter } from '@/db/repos/appState';
import { getClip, insertClipRow } from '@/db/repos/clips';
import { inTx } from '@/db/repos/common';
import { CLIPS_DIR } from '@/db/services/paths';

import { asNoSpace, dropFiles, isUnder, newOriginalPath } from './files';
import type { ClipDeps } from './ports';

const RECORDING = /^Recording (\d{1,9})$/;

/** "Recording 13": the number the next unnamed original gets. Never repeats (the counter only moves forward). */
export function nextRecordingName(d: Pick<ClipDeps, 'db'>): string {
  return `Recording ${peekCounter(d.db)}`;
}

export interface NewOriginal {
  file: RelPath;
  durationMs: number;
  origin: ClipOrigin;
  name?: string;
  sampleRate?: number;
}

/**
 * The file is already written (the engine wrote it to a path from `newOriginalPath`). A file elsewhere (a rescued
 * recording) is copied into clips/ first; it is deleted only once the row is written. Row written in one transaction
 * with the counter. Rejects 'no_space' when the database is full (the file stays: the user's audio is never deleted on a
 * failed write; the next start's sweep removes it if no row ever points at it).
 */
export async function addOriginal(d: ClipDeps, input: NewOriginal): Promise<Clip> {
  if (!d.files.exists(input.file)) throw engineError('io', `missing ${input.file}`);
  let file = input.file;
  let dropOld: (() => void) | null = null;
  if (!isUnder(file, CLIPS_DIR)) {
    const to = newOriginalPath(d);
    try {
      dropOld = await d.files.importFile(d.files.uri(file), to);
    } catch (e) {
      dropFiles(d, [to]);
      throw asNoSpace(e);
    }
    file = to;
  }
  const now = d.clock.now().getTime();
  const typed = input.name != null ? validName(input.name) : null;
  let id: number;
  try {
    id = inTx(d.db, (tx) => {
      const n = peekCounter(tx);
      const name = typed ?? `Recording ${n}`;
      const m = RECORDING.exec(name);
      if (m) bumpCounter(tx, Number(m[1]));
      return insertClipRow(tx, {
        kind: 'original',
        sourceId: null,
        name,
        origin: input.origin,
        durationMs: Math.max(0, Math.round(input.durationMs)),
        sampleRate: input.sampleRate ?? null,
        filePath: file,
        sizeBytes: d.files.size(file),
        createdAt: now,
        updatedAt: now,
      });
    });
  } catch (e) {
    throw asNoSpace(e);
  }
  dropOld?.();
  return getClip(d.db, id)!;
}

/**
 * After the app was killed mid-recording (product.md §3.3): the engine's rescued file becomes an original named like any
 * recording; < 0.5 s is dropped. null = nothing to recover.
 */
export async function recoverRecording(d: ClipDeps): Promise<Clip | null> {
  const r = await d.engine.recoverPartial();
  if (!r) return null;
  if (r.durationMs < MIN_CLIP_MS || !d.files.exists(r.file)) {
    dropFiles(d, [r.file]);
    return null;
  }
  return addOriginal(d, { file: r.file, durationMs: r.durationMs, origin: 'mic' });
}
