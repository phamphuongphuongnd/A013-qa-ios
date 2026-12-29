/**
 * Sound-wave video facade — OWNER: lane N3 (`modules/warble-video`). MP4 H.264 720×1280, 30 fps, AAC 128 kbps
 * (product.md §3.7). Android: MediaCodec (Surface input drawn with Canvas → GL) + MediaMuxer; iOS: AVAssetWriter +
 * CoreGraphics. The wave follows the clip's real loudness (one value per video frame).
 *
 * The native side pauses by itself while the app is in the background and goes on when it is back; the MP4 is written
 * to a temp file and only moved to `out` when complete (cancel / error / killed app never leave a half video).
 */
import { requireOptionalNativeModule, type EventSubscription } from 'expo';
import { File, Paths } from 'expo-file-system';

import { engineError, type EngineError, type EngineErrorCode, type RelPath, type Unsubscribe } from './types';

export const VIDEO_STYLES = ['bars', 'line', 'circle', 'blob'] as const;
export type VideoStyle = (typeof VIDEO_STYLES)[number];

/** Colours per palette come from the mockup (design/DOI-CHIEU.md, "bảng màu video"). */
export const VIDEO_PALETTES = ['sunset', 'ocean', 'neon', 'mono', 'candy', 'forest'] as const;
export type VideoPalette = (typeof VIDEO_PALETTES)[number];

/**
 * [background, wave, text] per palette — the same values the native renderers paint (mockup `PAL`). The wave colour
 * also fills the voice pill and the progress bar; the pill's text is in the background colour. For the S-08 swatches.
 */
export const VIDEO_PALETTE_COLORS: Record<VideoPalette, { background: string; wave: string; text: string }> = {
  sunset: { background: '#F2603A', wave: '#FFE7C2', text: '#3A1208' },
  ocean: { background: '#0C4A63', wave: '#BFEEE4', text: '#FFFFFF' },
  neon: { background: '#0F1012', wave: '#C9FF3B', text: '#FFFFFF' },
  mono: { background: '#F3F0EA', wave: '#1D1916', text: '#1D1916' },
  candy: { background: '#FFD0E2', wave: '#C81F62', text: '#4A0B25' },
  forest: { background: '#1E3A2B', wave: '#F2C14E', text: '#FDF6E3' },
};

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

interface NativeOptions {
  audio: string;
  out: string;
  style: VideoStyle;
  palette: VideoPalette;
  title: string | null;
  voiceLabel: string | null;
  watermark: boolean;
}

interface WarbleVideoNative {
  createVideo(opts: NativeOptions): Promise<{ bytes: number; durationMs: number; renderMs?: number }>;
  cancelVideo(): void;
  addListener(event: 'onProgress', cb: (e: { fraction: number }) => void): EventSubscription;
  addListener(event: 'onPausedChange', cb: (e: { paused: boolean }) => void): EventSubscription;
}

let cached: WarbleVideoNative | null | undefined;
function native(): WarbleVideoNative | null {
  if (cached === undefined) cached = requireOptionalNativeModule<WarbleVideoNative>('WarbleVideo');
  return cached;
}

/** Native reject codes → EngineError codes. Anything else (ERR_IO, ERR_BUSY, unknown) is 'io'. */
const CODES: Record<string, EngineErrorCode> = { ERR_CANCELLED: 'cancelled', ERR_NO_SPACE: 'no_space' };

function toEngineError(e: unknown): EngineError {
  const code = (e as { code?: unknown } | null)?.code;
  const message = e instanceof Error ? e.message : String(e);
  return engineError((typeof code === 'string' && CODES[code]) || 'io', message);
}

const absolute = (p: RelPath): string => new File(Paths.document, p).uri;
const shown = (s: string | null): string | null => (s && s.trim() ? s.trim() : null);

/**
 * Starts rendering. Pauses by itself while the app is in the background and resumes on return (product.md §3.7).
 * Resolves when done; rejects EngineError 'cancelled' | 'no_space' | 'io'.
 */
export async function createVideo(opts: VideoOptions): Promise<{ bytes: number; durationMs: number }> {
  if (!VIDEO_STYLES.includes(opts.style)) throw engineError('io', `video: unknown style ${String(opts.style)}`);
  if (!VIDEO_PALETTES.includes(opts.palette)) throw engineError('io', `video: unknown palette ${String(opts.palette)}`);
  const n = native();
  if (!n) throw engineError('io', 'video: native module WarbleVideo is missing');
  try {
    const r = await n.createVideo({
      audio: absolute(opts.audio),
      out: absolute(opts.out),
      style: opts.style,
      palette: opts.palette,
      title: shown(opts.title),
      voiceLabel: shown(opts.voiceLabel),
      watermark: opts.watermark,
    });
    return { bytes: r.bytes, durationMs: r.durationMs };
  } catch (e) {
    throw toEngineError(e);
  }
}

/** Stops the running render (its promise rejects 'cancelled', the partial file is deleted). No-op when idle. */
export function cancelVideo(): void {
  native()?.cancelVideo();
}

/** 0…1 while rendering (≤ 200 calls per video). */
export function onVideoProgress(cb: (fraction: number) => void): Unsubscribe {
  const sub = native()?.addListener('onProgress', (e) => cb(e.fraction));
  return () => sub?.remove();
}

/**
 * Added by N3: true when the render paused because the app went to the background, false when it goes on again
 * (S-08 "Paused while you were away"). Only fires while a render runs.
 */
export function onVideoPausedChange(cb: (paused: boolean) => void): Unsubscribe {
  const sub = native()?.addListener('onPausedChange', (e) => cb(e.paused));
  return () => sub?.remove();
}
