/**
 * Sound-wave video facade — OWNER: lane N3 (`modules/warble-video`). MP4 H.264 720×1280, 30 fps, AAC 128 kbps
 * (product.md §3.7). Stub until N3 lands; N3 replaces the bodies, keeping every signature.
 */
import { engineError, type RelPath, type Unsubscribe } from './types';

export const VIDEO_STYLES = ['bars', 'line', 'circle', 'blob'] as const;
export type VideoStyle = (typeof VIDEO_STYLES)[number];

/** Colours per palette come from the mockup (design/DOI-CHIEU.md, "bảng màu video"). */
export const VIDEO_PALETTES = ['sunset', 'ocean', 'neon', 'mono', 'candy', 'forest'] as const;
export type VideoPalette = (typeof VIDEO_PALETTES)[number];

export interface VideoOptions {
  /** The clip's audio (WAV original or M4A voice). */
  audio: RelPath;
  out: RelPath;
  style: VideoStyle;
  palette: VideoPalette;
  /** null = hidden. */
  title: string | null;
  voiceLabel: string | null;
  watermark: boolean;
}

/**
 * Starts rendering. Pauses by itself while the app is in the background and resumes on return (product.md §3.7).
 * Resolves when done; rejects EngineError 'cancelled' | 'no_space' | 'io'.
 */
export async function createVideo(opts: VideoOptions): Promise<{ bytes: number; durationMs: number }> {
  void opts;
  throw engineError('not_implemented', 'video.createVideo');
}
export function cancelVideo(): void {}
export function onVideoProgress(cb: (fraction: number) => void): Unsubscribe {
  void cb;
  return () => {};
}
