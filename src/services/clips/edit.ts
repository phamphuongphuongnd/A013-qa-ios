/** Rename, delete, video, favorites and Studio drafts (product.md §3.1, §3.4, §3.7, §3.9). */
import type { EffectId, VoiceSettings } from '@/engine/types';
import type { ClipVideo } from '@/domain/clips';
import { parseSettings, settingsJson, validName } from '@/domain/voiceSettings';
import { DELETING_FILES_KEY, deleteState, draftKey, getState, setState } from '@/db/repos/appState';
import { deleteClipRows, expandForDelete, getClip, renameClipRow, setVideoRow } from '@/db/repos/clips';
import { inTx } from '@/db/repos/common';
import { toggleFavoriteRow } from '@/db/repos/favorites';

import { asNoSpace, dropFiles } from './files';
import type { ClipDeps } from './ports';

/** 1–40 characters (trimmed); empty → throws 'empty_name' (the sheet disables Save before that). */
export function renameClip(d: Pick<ClipDeps, 'db' | 'clock'>, id: number, name: string): void {
  const n = validName(name);
  if (!n) throw new Error('empty_name');
  renameClipRow(d.db, id, n, d.clock.now().getTime());
}

/**
 * Deleting an original deletes its voices too (the screen asked first, §3.1). Rows (and the drafts of deleted originals)
 * in one transaction, then the files: a kill in between leaves files no row points at, which the next start sweeps.
 * Returns the ids deleted.
 */
export function deleteClips(d: Pick<ClipDeps, 'db' | 'files'>, ids: readonly number[]): number[] {
  const { ids: gone, files } = expandForDelete(d.db, ids);
  if (!gone.length) return [];
  try {
    inTx(d.db, (tx) => {
      deleteClipRows(tx, gone);
      deleteState(
        tx,
        gone.map((id) => draftKey(id)),
      );
      setState(tx, DELETING_FILES_KEY, files.filter(Boolean));
    });
  } catch (e) {
    throw asNoSpace(e);
  }
  dropFiles(d, files);
  try {
    deleteState(d.db, [DELETING_FILES_KEY]);
  } catch {
    // Next start finishes it (housekeeping.ts).
  }
  return gone;
}

/**
 * The clip's video (one per clip: a new one replaces the old, whose file is deleted). A clip deleted while its video was
 * being made: the new file is deleted, nothing written.
 */
export function setClipVideo(d: Pick<ClipDeps, 'db' | 'files' | 'clock'>, id: number, video: ClipVideo): void {
  if (!getClip(d.db, id)) {
    dropFiles(d, [video.file]);
    return;
  }
  let old: string | null;
  try {
    old = setVideoRow(d.db, id, video, d.files.size(video.file), d.clock.now().getTime());
  } catch (e) {
    throw asNoSpace(e);
  }
  if (old && old !== video.file) dropFiles(d, [old]);
}

export function toggleFavorite(d: Pick<ClipDeps, 'db' | 'clock'>, effect: EffectId): boolean {
  return toggleFavoriteRow(d.db, effect, d.clock.now().getTime());
}

/** Unsaved Studio settings of an original (kept until saved over or the clip is deleted). */
export function getStudioDraft(d: Pick<ClipDeps, 'db'>, sourceId: number): VoiceSettings | null {
  const v = getState<unknown>(d.db, draftKey(sourceId));
  return v == null ? null : parseSettings(JSON.stringify(v));
}

export function setStudioDraft(d: Pick<ClipDeps, 'db'>, sourceId: number, settings: VoiceSettings | null): void {
  if (settings) setState(d.db, draftKey(sourceId), JSON.parse(settingsJson(settings)));
  else deleteState(d.db, [draftKey(sourceId)]);
}
