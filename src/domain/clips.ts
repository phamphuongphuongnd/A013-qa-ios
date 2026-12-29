/**
 * The clip shapes the screens use (re-exported by src/data/clips.ts, the facade). Pure types + list rules.
 */
import type { VideoPalette, VideoStyle } from '../engine/video';
import type { RelPath, VoiceSettings } from '../engine/types';

export type ClipKind = 'original' | 'voice';
export type ClipOrigin = 'mic' | 'file' | 'video';

export interface ClipVideo {
  file: RelPath;
  style: VideoStyle;
  palette: VideoPalette;
  showTitle: boolean;
  showVoice: boolean;
  watermark: boolean;
}

export interface Clip {
  id: number;
  kind: ClipKind;
  /** For a voice: its original. Null for originals. */
  sourceId: number | null;
  name: string;
  origin: ClipOrigin;
  durationMs: number;
  /**
   * originals: `clips/r-<time>-<token>.wav` · voices: `clips/v-<time>-<token>.m4a`. Time + random token, never the id:
   * ids restart after "Delete all", and a name used twice would let a half-finished delete remove a new clip.
   */
  file: RelPath;
  sizeBytes: number;
  /** Null for originals. */
  settings: VoiceSettings | null;
  video: ClipVideo | null;
  createdAt: number;
}

export type ClipFilter = 'all' | 'originals' | 'voices' | 'with_video';
export type ClipSort = 'newest' | 'oldest' | 'name' | 'longest';
export interface ClipQuery {
  search?: string;
  filter?: ClipFilter;
  sort?: ClipSort;
}

/** Search: case- and accent-insensitive "contains" (Vietnamese / German names typed without marks still match). */
export const searchKey = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
