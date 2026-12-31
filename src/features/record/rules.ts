/**
 * Pure rules of the Record screens (product.md §3.2, §3.3, §3.6), tested without a screen.
 */
import type { MicPermission } from '@/engine/audioIO';
import { COUNTDOWN_FROM_MS, MAX_RECORDING_MS, MIN_FREE_BYTES_TO_RECORD, type EngineErrorCode } from '@/engine/types';

/** "0:08", "9:59", "10:00" — whole seconds, rounded down (the clock never shows a second not yet recorded). */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** From 9:00 the clock turns to the warning colour and "1:00 left" counts down (§3.2). */
export const inLastMinute = (elapsedMs: number) => elapsedMs >= COUNTDOWN_FROM_MS;

/** "1:00" at 9:00, "0:01" in the last second: rounded UP, so it never says 0:00 while still recording. */
export function timeLeft(elapsedMs: number): string {
  const left = Math.max(0, MAX_RECORDING_MS - elapsedMs);
  return clock(Math.ceil(left / 1000) * 1000);
}

/** What a tap on the record button does with the microphone permission (S-02: asked the first time, never at launch). */
export type MicStep = 'record' | 'explain' | 'blocked';
export function micStep(p: MicPermission): MicStep {
  if (p === 'granted') return 'record';
  if (p === 'blocked') return 'blocked';
  return 'explain';
}

/** Below 60 MB free a recording does not start (§3.3). */
export const canStartRecording = (freeBytes: number) => freeBytes >= MIN_FREE_BYTES_TO_RECORD;

/**
 * Space an import needs (§3.5): the WAV it becomes (mono 16-bit 44.1 kHz = 88 200 B/s, cut at 10:00) + 20 MB.
 */
export function importNeedsBytes(durationMs: number): number {
  const ms = Math.min(Math.max(0, durationMs), MAX_RECORDING_MS);
  return Math.ceil((ms / 1000) * 88_200) + 20 * 1024 * 1024;
}

/**
 * The engine's level is already on a −60…0 dBFS scale (audioIO.onLevel: 0 = −60 dB, 1 = 0 dB). Under this (−45 dBFS) a
 * moment counts as silence for "We can't hear you" — a room's noise floor, not speech.
 */
export const QUIET_LEVEL = 0.25;

/**
 * Engine level (dB scale, 0…1) → live-wave bar (0…1). Squared: ordinary speech (−20…−6 dBFS = 0.67…0.9) gets bars of
 * 45–80 % with room above, and only a shout reaches the top. A13 B-xx: drawing the dB level as it is (or its square
 * root, as before) put every word at the ceiling.
 */
export function levelToBar(level: number): number {
  const l = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0));
  return l * l;
}
/** 3 s in a row without sound shows the hint (S-04). */
export const QUIET_AFTER_MS = 3000;

/**
 * "We can't hear you — is the mic covered?": shown after QUIET_AFTER_MS of levels under QUIET_LEVEL while recording,
 * hidden again on the first sound. Feed it every level with its time; `paused` time does not count.
 */
export class QuietWatch {
  private quietSince: number | null = null;
  quiet = false;
  level(level: number, now: number): boolean {
    if (level >= QUIET_LEVEL) {
      this.quietSince = null;
      this.quiet = false;
    } else {
      if (this.quietSince === null) this.quietSince = now;
      if (now - this.quietSince >= QUIET_AFTER_MS) this.quiet = true;
    }
    return this.quiet;
  }
  /** Pause / resume: the silent stretch starts over. */
  reset(): void {
    this.quietSince = null;
    this.quiet = false;
  }
}

/** Import errors → the one-button dialog text key (S-10). Anything unexpected reads as "couldn't read this file". */
export type ImportProblem = 'unsupported' | 'noAudio' | 'corrupt' | 'tooShort' | 'noSpace';
export function importProblem(code: EngineErrorCode | undefined): ImportProblem | 'cancelled' {
  switch (code) {
    case 'cancelled':
      return 'cancelled';
    case 'unsupported':
      return 'unsupported';
    case 'no_audio':
      return 'noAudio';
    case 'too_short':
      return 'tooShort';
    case 'no_space':
      return 'noSpace';
    default:
      return 'corrupt';
  }
}

export const errorCode = (e: unknown): EngineErrorCode | undefined =>
  e && typeof e === 'object' && 'code' in e && typeof (e as { code: unknown }).code === 'string' ? ((e as { code: EngineErrorCode }).code) : undefined;

/** A picked file's display name ("game-night.mp4") → the original's name ("game-night"), 1–40 characters (§3.2). */
export function clipNameFrom(fileName: string | null | undefined): string | undefined {
  const base = (fileName ?? '').split(/[\\/]/).pop() ?? '';
  const noExt = base.replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  if (!noExt) return undefined;
  return [...noExt].slice(0, 40).join('');
}

/**
 * A name nobody gave the file: the Android Photo Picker hands out "<uuid>.mp4" / a MediaStore number, the document
 * picker's cache copy a random id. Such a name is not shown and not used for the clip (it gets "Recording N").
 */
export function isMachineName(name: string | null | undefined): boolean {
  const base = (name ?? '').replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  if (!base) return true;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(base) || /^\d{6,}$/.test(base) || /^[0-9a-f]{24,}$/i.test(base);
}

/**
 * The name "Choose a video" keeps from the system photo picker. Android's Photo Picker hides the real file name and
 * reports "<MediaStore id>.<ext>" ("31.mp4" on a phone with few videos, B-830): a name of digits only from it is a
 * machine name however short. Only the photo picker: "Open a file" keeps a user's own "2024.m4a" (isMachineName).
 */
export function photoPickerName(name: string | null | undefined): string | undefined {
  if (!name) return undefined;
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  return /^\d+$/.test(base) ? undefined : name;
}

/**
 * The clip's name for an import (product.md §3.6: the file name without its extension): the picker's name, else the
 * engine's probe name — unless it is a machine name; then undefined (the data facade names it "Recording N").
 */
export function importClipName(picked: string | null | undefined, probed: string | null | undefined): string | undefined {
  for (const n of [picked, probed]) if (n && !isMachineName(n)) return clipNameFrom(n);
  return undefined;
}

/** What S-10 shows as the file's name: the first real name of picker / probe / URI, else nothing. */
export function importDisplayName(picked: string | null | undefined, probed: string | null | undefined, uri: string): string {
  for (const n of [picked, probed, fileNameOf(uri)]) if (n && !isMachineName(n)) return n;
  return '';
}

/** The last path segment of a URI, decoded ("file:///…/game-night.mp4" → "game-night.mp4"). */
export function fileNameOf(uri: string): string {
  const seg = uri.split('?')[0]!.split('/').filter(Boolean).pop() ?? '';
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}
