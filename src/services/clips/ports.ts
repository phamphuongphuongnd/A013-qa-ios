/**
 * What the clip services need: the frame's deps (database, files, clock, token) + the engine calls they make. The app
 * passes the real facades (src/data/clips.ts); Jest passes a mock engine (./testing.ts).
 */
import type { RecordingResult } from '@/engine/audioIO';
import type { RelPath, VoiceSettings } from '@/engine/types';
import type { AppDeps } from '@/db/services/ports';

export interface ClipEngine {
  renderToWav(source: RelPath, settings: VoiceSettings, out: RelPath, onProgress?: (fraction: number) => void): Promise<{ durationMs: number }>;
  cancelRender(): void;
  encodeM4a(wav: RelPath, out: RelPath): Promise<{ bytes: number }>;
  /** Peak envelope of a WAV, `buckets` values 0…1 (dsp.peaks). */
  peaks(wav: RelPath, buckets: number): Promise<number[]>;
  freeBytes(): Promise<number>;
  recoverPartial(): Promise<RecordingResult | null>;
}

/** `emptyCache`: only Delete all uses it (B-860); test deps may leave it out. */
export type ClipDeps = Pick<AppDeps, 'db' | 'files' | 'clock' | 'token' | 'emptyCache'> & { engine: ClipEngine };
