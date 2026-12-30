/**
 * Audio in/out facade — OWNER: lane N2 (`modules/warble-audio-io`). Recording, import (audio + sound track of video),
 * M4A encode, simple file player (library rows, saved voices), ringtone (Android) / Save to Files (iOS), free space.
 * Rules: product.md §3.2, §3.3, §3.6, §3.8. Screens import only from here, never from the module.
 * Every rejection is an EngineError (`code` from types.ts; anything unexpected → 'io', message for logs only).
 */
import { Linking, Platform } from 'react-native';

import { AudioIo, type NativePermission, type NativeRecordingResult } from '../../modules/warble-audio-io';
import { engineError, type EngineError, type EngineErrorCode, type RelPath, type Unsubscribe } from './types';

const CODES: readonly EngineErrorCode[] = [
  'cancelled', 'no_space', 'mic_denied', 'mic_busy', 'unsupported', 'no_audio', 'corrupt', 'too_short', 'io', 'not_implemented',
];

/** Native rejection → EngineError with a known code ('io' when the code is not one of ours). */
export function toEngineError(e: unknown): EngineError {
  const code = (e as { code?: unknown } | null)?.code;
  const message = e instanceof Error ? e.message : String(e);
  return engineError(CODES.includes(code as EngineErrorCode) ? (code as EngineErrorCode) : 'io', message);
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toEngineError(e);
  }
}

// ── Microphone permission ─────────────────────────────────────────────────────
/** 'blocked' = denied and the system will not ask again (→ "Open settings", S-02). */
export type MicPermission = 'granted' | 'undetermined' | 'denied' | 'blocked';

/** iOS never asks twice: denied there is always 'blocked'. Android: denied + "don't ask again" → 'blocked'. */
export function mapPermission(p: NativePermission): MicPermission {
  if (p.status === 'granted') return 'granted';
  if (p.status === 'undetermined') return 'undetermined';
  return p.canAskAgain && Platform.OS !== 'ios' ? 'denied' : 'blocked';
}

export async function getMicPermission(): Promise<MicPermission> {
  return mapPermission(await call(() => AudioIo.getMicPermission()));
}
export async function requestMicPermission(): Promise<MicPermission> {
  return mapPermission(await call(() => AudioIo.requestMicPermission()));
}
export function openAppSettings(): void {
  void Linking.openSettings().catch(() => {});
}

// ── Recording (mono WAV 16-bit, written to a partial file then moved) ─────────
export type InterruptReason = 'other_app' | 'route_changed'; // product.md §3.3 → paused, keeps audio
export type AutoStopReason = 'limit' | 'no_space' | 'mic_revoked' | 'background';

export interface RecordingResult {
  file: RelPath;
  durationMs: number;
  /** Peak never above the silence threshold (Studio shows the "couldn't hear anything" strip). */
  silent: boolean;
  stoppedBy: 'user' | AutoStopReason;
}

const toResult = (r: NativeRecordingResult): RecordingResult => ({
  file: r.file,
  durationMs: Math.round(r.durationMs),
  silent: r.silent,
  stoppedBy: r.stoppedBy,
});

/**
 * Auto-stops are kept until someone listens: the app may be in the background (screen off) when the engine stops, and
 * the Recording screen may subscribe only when it comes back. The first subscriber gets the pending result once.
 */
const autoStopListeners = new Set<(r: RecordingResult) => void>();
let pendingAutoStop: RecordingResult | null = null;
let autoStopHub: { remove(): void } | null = null;
function ensureAutoStopHub() {
  if (autoStopHub) return;
  autoStopHub = AudioIo.addListener('autoStop', (r) => {
    const result = toResult(r);
    if (autoStopListeners.size === 0) pendingAutoStop = result;
    else for (const l of [...autoStopListeners]) l(result);
  });
}

/** Rejects 'mic_denied' | 'mic_busy' | 'no_space'. */
export async function startRecording(out: RelPath): Promise<void> {
  ensureAutoStopHub();
  pendingAutoStop = null;
  await call(() => AudioIo.startRecording(out));
}
/** Pauses and frees the mic (the call / other app can use it). */
export async function pauseRecording(): Promise<void> {
  await call(() => AudioIo.pauseRecording());
}
/** Rejects 'mic_busy' (still taken), 'mic_denied', 'no_space'; the recording stays paused then. */
export async function resumeRecording(): Promise<void> {
  await call(() => AudioIo.resumeRecording());
}
/**
 * Resolves even when the recording is shorter than MIN_CLIP_MS (caller decides; product.md §3.2). After an auto-stop it
 * resolves with that same result (a Stop tap racing the 10:00 limit does not fail).
 */
export async function stopRecording(): Promise<RecordingResult> {
  const r = toResult(await call(() => AudioIo.stopRecording()));
  if (pendingAutoStop?.file === r.file) pendingAutoStop = null;
  return r;
}
/** Deletes what was recorded. */
export async function cancelRecording(): Promise<void> {
  await call(() => AudioIo.cancelRecording());
}

/** ~30 per second while recording: 0…1 (peak of the last ~33 ms on a −60…0 dBFS scale). */
export function onLevel(cb: (level: number) => void): Unsubscribe {
  const s = AudioIo.addListener('progress', (e) => cb(e.level));
  return () => s.remove();
}
/** Recorded time only (pauses do not count), ~30 per second. */
export function onElapsed(cb: (ms: number) => void): Unsubscribe {
  const s = AudioIo.addListener('progress', (e) => cb(e.elapsedMs));
  return () => s.remove();
}
/** The engine paused itself (call, alarm, other app took the mic / headset or Bluetooth changed). Resume or stop. */
export function onInterrupted(cb: (reason: InterruptReason) => void): Unsubscribe {
  const s = AudioIo.addListener('interrupted', (e) => cb(e.reason));
  return () => s.remove();
}
/** Fires with the saved result when the engine stops by itself (10:00, storage, mic revoked, app left). */
export function onAutoStop(cb: (r: RecordingResult) => void): Unsubscribe {
  ensureAutoStopHub();
  autoStopListeners.add(cb);
  const pending = pendingAutoStop;
  if (pending) {
    pendingAutoStop = null;
    queueMicrotask(() => {
      if (autoStopListeners.has(cb)) cb(pending);
    });
  }
  return () => {
    autoStopListeners.delete(cb);
  };
}
/** After the app was killed mid-recording: the rescued file (≥ 0.5 s) or null. Call once at launch. */
export async function recoverPartial(): Promise<RecordingResult | null> {
  const r = await call(() => AudioIo.recoverPartial());
  return r ? toResult(r) : null;
}

// ── Import ────────────────────────────────────────────────────────────────────
export interface ImportProbe {
  durationMs: number;
  hasAudio: boolean;
  /** Display name without extension. */
  name: string;
}
/** Rejects 'unsupported' | 'no_audio' | 'corrupt'. */
export async function probeMedia(uri: string): Promise<ImportProbe> {
  const p = await call(() => AudioIo.probeMedia(uri));
  return { durationMs: Math.round(p.durationMs), hasAudio: p.hasAudio, name: p.name };
}
/** Decode (and cut at maxMs) to mono WAV. Rejects 'too_short' | 'corrupt' | 'no_space' | 'cancelled'. */
export async function importMedia(
  uri: string,
  out: RelPath,
  maxMs: number,
  onProgress?: (fraction: number) => void,
): Promise<{ durationMs: number; truncated: boolean }> {
  const sub = onProgress ? AudioIo.addListener('importProgress', (e) => onProgress(Math.min(1, Math.max(0, e.fraction)))) : null;
  try {
    const r = await call(() => AudioIo.importMedia(uri, out, maxMs));
    return { durationMs: Math.round(r.durationMs), truncated: r.truncated };
  } finally {
    sub?.remove();
  }
}
export function cancelImport(): void {
  AudioIo.cancelImport();
}

// ── Encode / share-ready files ────────────────────────────────────────────────
/** AAC-LC M4A mono 44.1 kHz, 128 kbps (product.md §3.4). */
export async function encodeM4a(wav: RelPath, out: RelPath): Promise<{ bytes: number }> {
  const r = await call(() => AudioIo.encodeM4a(wav, out));
  return { bytes: r.bytes };
}

// ── Simple file player (WAV or M4A) ───────────────────────────────────────────
/** Stops whatever plays and plays `file` from `fromMs`. */
export async function play(file: RelPath, fromMs = 0): Promise<{ durationMs: number }> {
  const r = await call(() => AudioIo.play(file, fromMs));
  return { durationMs: Math.round(r.durationMs) };
}
export function pause(): void {
  void AudioIo.pause().catch(() => {});
}
export function stop(): void {
  void AudioIo.stop().catch(() => {});
}
export function seek(ms: number): void {
  void AudioIo.seek(Math.max(0, ms)).catch(() => {});
}
/** ~10 per second while playing. */
export function onPlayProgress(cb: (positionMs: number, durationMs: number) => void): Unsubscribe {
  const s = AudioIo.addListener('playProgress', (e) => cb(e.positionMs, e.durationMs));
  return () => s.remove();
}
export function onPlayEnd(cb: () => void): Unsubscribe {
  const s = AudioIo.addListener('playEnd', () => cb());
  return () => s.remove();
}
/**
 * N2 addition: the player paused itself (a call / another app took the sound, or headphones / Bluetooth went away — B-700).
 * The last playProgress before it holds where it stopped. Show the play button again; play(file, thatMs) goes on.
 */
export function onPlayInterrupted(cb: () => void): Unsubscribe {
  const s = AudioIo.addListener('playInterrupted', () => cb());
  return () => s.remove();
}

// ── Ringtone (Android) / Save to Files (iOS) ─────────────────────────────────
export type SoundKind = 'ringtone' | 'notification' | 'alarm';
/** N2 addition: "Set as ringtone" can work here (Android 10+; false on iOS and Android 9 and older → hide the row). */
export function canSaveAsSound(): boolean {
  return Platform.OS === 'android' && (AudioIo.canSaveAsSound?.() ?? false);
}
/** Android only: MediaStore, folder "Warblebox", replaces a same-named file of ours. */
export async function saveAsSound(m4a: RelPath, kind: SoundKind, title: string): Promise<void> {
  if (Platform.OS !== 'android') throw engineError('unsupported', 'saveAsSound is Android only');
  await call(() => AudioIo.saveAsSound(m4a, kind, title));
}
export function openSoundSettings(): void {
  if (Platform.OS === 'android') AudioIo.openSoundSettings();
}
/** iOS only: system "Save to Files" sheet. Resolves false when the user cancels. */
export async function saveToFiles(file: RelPath, name: string): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  return call(() => AudioIo.saveToFiles(file, name));
}

// ── Storage ──────────────────────────────────────────────────────────────────
export async function freeBytes(): Promise<number> {
  return call(() => AudioIo.freeBytes());
}
