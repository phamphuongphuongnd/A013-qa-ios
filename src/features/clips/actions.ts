/**
 * What the clip screen (S-07) and the library (S-11 "⋯", selection) do the same way: share through the system sheet,
 * the delete question (product.md §3.1 / §3.9), Change voice → Studio.
 */
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import type { Clip } from '@/data/clips';
import type { RelPath } from '@/engine/types';
import { t } from '@/i18n';
import { routes } from '@/routes';
import { showToast } from '@/ui';
import { IS_IOS } from '@/ui/platform';

import { namedCopy, shareFileName } from './shareCopy';

/** Engine paths are relative to the app's document folder (src/engine/types.ts). */
export const fileUri = (rel: RelPath): string => new File(Paths.document, rel).uri;

function exists(rel: RelPath): boolean {
  try {
    return new File(Paths.document, rel).exists;
  } catch {
    return false;
  }
}

/**
 * The system share sheet with the clip's file (M4A voice, WAV original) or its video. It says nothing about what the user
 * did there, so nothing is recorded afterwards. iOS gets no MIME type (it renamed files "x.m4a.mp4", mobile-bug-patterns).
 * The file goes out under the clip's name (./shareCopy, B-003).
 */
export async function shareFile(rel: RelPath, kind: 'audio' | 'video', name: string): Promise<void> {
  if (!exists(rel)) return void showToast({ message: t('clips:toast.noFile'), tone: 'error' });
  try {
    const ext = kind === 'video' ? 'mp4' : rel.endsWith('.wav') ? 'wav' : 'm4a';
    const mimeType = kind === 'video' ? 'video/mp4' : ext === 'wav' ? 'audio/wav' : 'audio/mp4';
    const uri = await namedCopy(fileUri(rel), shareFileName(name, ext));
    await Sharing.shareAsync(uri, IS_IOS ? { dialogTitle: name } : { mimeType, dialogTitle: name });
  } catch {
    showToast({ message: t('clips:toast.failed'), tone: 'error' });
  }
}

export const shareClip = (clip: Clip) => shareFile(clip.file, 'audio', clip.name);

/** A voice opens Studio with its original + its settings (product.md §3.1). */
export const studioRoute = (clip: Clip) => (clip.kind === 'voice' && clip.sourceId != null ? routes.studio(clip.sourceId, clip.id) : routes.studio(clip.id));

/** Title of the delete question: one clip, an original with voices, or several. */
export function deleteTitle(clips: readonly Clip[], voicesOf: (id: number) => number): string {
  if (clips.length === 1) {
    const c = clips[0]!;
    const n = c.kind === 'original' ? voicesOf(c.id) : 0;
    return n > 0 ? t('clips:delete.withVoices', { count: n }) : t('clips:delete.one', { name: c.name });
  }
  return t('clips:delete.many', { count: clips.length });
}
