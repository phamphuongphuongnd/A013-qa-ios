/**
 * DSP facade — OWNER: lane N1 (`modules/warble-dsp`). Screens import only from here, never from the module directly.
 * The native module renders with the shared C++ core (modules/warble-dsp/cpp): chunked preview through AudioTrack /
 * AVAudioEngine, full render to a WAV, peaks. Source WAVs are mono 16-bit (product.md §3.2); paths are RelPath (app
 * document dir) or absolute. Without the native module (jest, a build without it) a quiet stand-in answers plausibly.
 */
import { requireOptionalNativeModule } from 'expo';

import { EFFECT_IDS, engineError, type EffectId, type EngineErrorCode, type RelPath, type Unsubscribe, type VoiceSettings } from './types';

export interface PreviewProgress {
  positionMs: number;
  /** How far the chunked render has got (the faint bar behind the waveform, product.md §3.4). */
  renderedMs: number;
  durationMs: number;
}

export interface PreviewHandle {
  /** Output length (speed changes it). */
  durationMs: number;
}

/**
 * Echo slider position that gives each voice its own recipe (C++ `kDefaultEcho`, modules/warble-dsp/cpp/warble.cpp) — the
 * same numbers as src/domain/effects.ts `defaults.echo` (recipe reverb wet / 0.7). The core scales the voice's reverb and
 * echo by echo / default, i.e. wet = 0.7 × echo; a voice with none (0) gets a hall as the slider goes up.
 */
export const ECHO_DEFAULTS: Readonly<Record<EffectId, number>> = {
  chipmunk: 0, giant: 0.17, monster: 0.14, kid: 0, higher_voice: 0, deeper_voice: 0, zombie: 0.29,
  robot: 0, alien: 0.21, cyborg: 0.17, '8bit': 0,
  cave: 0.5, cathedral: 0.43, stadium: 0.5, bathroom: 0.64, canyon_echo: 0.21,
  old_phone: 0, walkie_talkie: 0, megaphone: 0.17, gramophone: 0,
  underwater: 0.43, reverse: 0.21, ghost: 0.43, choir: 0.43, wobble: 0,
};

/** VoiceSettings as the module takes them (both platforms: Record `SettingsRecord`). */
interface NativeSettings {
  effects: string[];
  /** pitch, speed, echo, volume — 4 per layer */
  params: number[];
  ambience: string;
  ambienceLevel: number;
}

interface Subscription {
  remove(): void;
}

interface WarbleDspNative {
  startPreview(source: string, settings: NativeSettings | null, fromMs: number): Promise<{ durationMs: number }>;
  pausePreview(): void;
  resumePreview(): void;
  seekPreview(ms: number): void;
  stopPreview(): void;
  previewStats(): { firstAudioMs: number; firstChunkMs: number };
  renderToWav(source: string, settings: NativeSettings, out: string, jobId: number): Promise<{ durationMs: number }>;
  cancelRender(): void;
  peaks(source: string, buckets: number): Promise<number[]>;
  outputDurationMs(source: string, settings: NativeSettings | null): Promise<number>;
  addListener(event: 'onPreviewProgress', cb: (p: PreviewProgress) => void): Subscription;
  addListener(event: 'onPreviewEnd', cb: () => void): Subscription;
  addListener(event: 'onPreviewError', cb: (e: { code: string }) => void): Subscription;
  addListener(event: 'onPreviewInterrupted', cb: () => void): Subscription;
  addListener(event: 'onRenderProgress', cb: (e: { jobId: number; fraction: number }) => void): Subscription;
}

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

/** Flattens VoiceSettings (clamped to the slider ranges of product.md §3.4); null = the original. */
export function toNative(settings: VoiceSettings | null): NativeSettings | null {
  return settings ? flatten(settings) : null;
}

function flatten(settings: VoiceSettings): NativeSettings {
  const layers = settings.layers.slice(0, 2).filter((l) => (EFFECT_IDS as readonly string[]).includes(l.effect));
  return {
    effects: layers.map((l) => l.effect),
    params: layers.flatMap((l) => [
      clamp(l.params.pitch, -12, 12),
      clamp(l.params.speed, 0.5, 2),
      clamp(l.params.echo, 0, 1),
      clamp(l.params.volume, 0, 2),
    ]),
    ambience: settings.ambience,
    ambienceLevel: settings.ambience === 'none' ? 0 : clamp(settings.ambienceLevel, 0, 1),
  };
}

const CODES: readonly EngineErrorCode[] = ['cancelled', 'no_space', 'corrupt', 'io'];

function asEngineError(e: unknown, what: string): Error {
  const code = (e as { code?: unknown } | null)?.code;
  const known = typeof code === 'string' && (CODES as readonly string[]).includes(code);
  return engineError(known ? (code as EngineErrorCode) : 'io', `${what}: ${e instanceof Error ? e.message : String(e)}`);
}

/** Stand-in without the native module (jest, Expo Go): the old stub's behaviour, never throws. */
const standIn: WarbleDspNative = {
  startPreview: async () => ({ durationMs: 8000 }),
  pausePreview() {},
  resumePreview() {},
  seekPreview() {},
  stopPreview() {},
  previewStats: () => ({ firstAudioMs: -1, firstChunkMs: -1 }),
  renderToWav: async () => ({ durationMs: 8000 }),
  cancelRender() {},
  peaks: async (_source, buckets) => Array.from({ length: buckets }, (_, i) => 0.25 + 0.5 * Math.abs(Math.sin(i / 3))),
  outputDurationMs: async () => 8000,
  addListener: () => ({ remove() {} }),
};

let native: WarbleDspNative | null | undefined;
function dsp(): WarbleDspNative {
  if (native === undefined) native = requireOptionalNativeModule<WarbleDspNative>('WarbleDsp');
  return native ?? standIn;
}

/** Tests only: forget the cached module so a new `expo` mock is picked up. */
export function __resetDspForTests(): void {
  native = undefined;
}

/**
 * Stop whatever plays, render `settings` (null = the original) from `fromMs` in chunks and start playing as soon as the
 * first chunk is ready (target < 1 s; measured 10–51 ms on the A13). Calling it again replaces the previous preview.
 */
export async function startPreview(source: RelPath, settings: VoiceSettings | null, fromMs = 0): Promise<PreviewHandle> {
  try {
    const r = await dsp().startPreview(source, toNative(settings), Math.max(0, fromMs));
    return { durationMs: r.durationMs };
  } catch (e) {
    throw asEngineError(e, 'dsp.startPreview');
  }
}

export function pausePreview(): void {
  dsp().pausePreview();
}
export function resumePreview(): void {
  dsp().resumePreview();
}
export function seekPreview(ms: number): void {
  dsp().seekPreview(Math.max(0, ms));
}
export function stopPreview(): void {
  dsp().stopPreview();
}

export function onPreviewProgress(cb: (p: PreviewProgress) => void): Unsubscribe {
  const sub = dsp().addListener('onPreviewProgress', (p) => cb({ positionMs: p.positionMs, renderedMs: p.renderedMs, durationMs: p.durationMs }));
  return () => sub.remove();
}
export function onPreviewEnd(cb: () => void): Unsubscribe {
  const sub = dsp().addListener('onPreviewEnd', () => cb());
  return () => sub.remove();
}
export function onPreviewError(cb: (code: string) => void): Unsubscribe {
  const sub = dsp().addListener('onPreviewError', (e) => cb(e.code));
  return () => sub.remove();
}
/** The preview paused itself (headphones / Bluetooth went away — B-700); resumePreview() goes on from there. */
export function onPreviewInterrupted(cb: () => void): Unsubscribe {
  const sub = dsp().addListener('onPreviewInterrupted', () => cb());
  return () => sub.remove();
}

let nextJob = 1;

/** Full render to a WAV file (then audioIO.encodeM4a). Rejects with EngineError ('no_space', 'cancelled', 'io'). */
export async function renderToWav(
  source: RelPath,
  settings: VoiceSettings,
  out: RelPath,
  onProgress?: (fraction: number) => void,
): Promise<{ durationMs: number }> {
  const jobId = nextJob++;
  const sub = onProgress ? dsp().addListener('onRenderProgress', (e) => e.jobId === jobId && onProgress(e.fraction)) : null;
  try {
    const r = await dsp().renderToWav(source, flatten(settings), out, jobId);
    onProgress?.(1);
    return { durationMs: r.durationMs };
  } catch (e) {
    throw asEngineError(e, 'dsp.renderToWav');
  } finally {
    sub?.remove();
  }
}

/** Cancels every renderToWav running now (they reject with 'cancelled' and leave no file). */
export function cancelRender(): void {
  dsp().cancelRender();
}

/** Peak envelope for the static waveform of a clip (player bar, video): `buckets` values 0…1 (loudest bucket = 1). */
export async function peaks(source: RelPath, buckets: number): Promise<number[]> {
  if (buckets <= 0) return [];
  try {
    return await dsp().peaks(source, Math.floor(buckets));
  } catch (e) {
    throw asEngineError(e, 'dsp.peaks');
  }
}

/** Output length of `settings` over `source` without rendering (speed + effect tail), e.g. for a storage check. */
export async function outputDurationMs(source: RelPath, settings: VoiceSettings | null): Promise<number> {
  try {
    return await dsp().outputDurationMs(source, toNative(settings));
  } catch (e) {
    throw asEngineError(e, 'dsp.outputDurationMs');
  }
}

/** Last preview: ms to the first audio handed to the speaker / to the first rendered chunk (−1 before any). */
export function previewStats(): { firstAudioMs: number; firstChunkMs: number } {
  return dsp().previewStats();
}
