import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * warble-audio-io — native side of src/engine/audioIO.ts (the ONLY importer; screens use the facade). Paths are relative
 * to the app document folder. Rejections carry `code` = an EngineErrorCode (src/engine/types.ts).
 * Without the native module (jest, web) a plausible in-memory fake answers instead (fake.ts), so screen tests keep working.
 */
export type NativePermission = { status: 'granted' | 'denied' | 'undetermined'; canAskAgain: boolean };
export type NativeRecordingResult = {
  file: string;
  durationMs: number;
  silent: boolean;
  stoppedBy: 'user' | 'limit' | 'no_space' | 'mic_revoked' | 'background';
};

export type AudioIoEvents = {
  progress: (e: { level: number; elapsedMs: number }) => void;
  interrupted: (e: { reason: 'other_app' | 'route_changed' }) => void;
  autoStop: (e: NativeRecordingResult) => void;
  importProgress: (e: { fraction: number }) => void;
  playProgress: (e: { positionMs: number; durationMs: number }) => void;
  playEnd: (e: Record<string, never>) => void;
  playInterrupted: (e: Record<string, never>) => void;
};

export interface Subscription {
  remove(): void;
}

export interface WarbleAudioIoNative {
  getMicPermission(): Promise<NativePermission>;
  requestMicPermission(): Promise<NativePermission>;
  startRecording(out: string): Promise<void>;
  pauseRecording(): Promise<void>;
  resumeRecording(): Promise<void>;
  stopRecording(): Promise<NativeRecordingResult>;
  cancelRecording(): Promise<void>;
  recoverPartial(): Promise<NativeRecordingResult | null>;
  probeMedia(uri: string): Promise<{ durationMs: number; hasAudio: boolean; name: string }>;
  importMedia(uri: string, out: string, maxMs: number): Promise<{ durationMs: number; truncated: boolean }>;
  cancelImport(): void;
  encodeM4a(wav: string, out: string): Promise<{ bytes: number }>;
  play(file: string, fromMs: number): Promise<{ durationMs: number }>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  seek(ms: number): Promise<void>;
  /** Android only (false on iOS / Android 9 and older). */
  canSaveAsSound?(): boolean;
  saveAsSound(m4a: string, kind: string, title: string): Promise<void>;
  openSoundSettings(): void;
  saveToFiles(file: string, name: string): Promise<boolean>;
  freeBytes(): Promise<number>;
  addListener<K extends keyof AudioIoEvents>(event: K, listener: AudioIoEvents[K]): Subscription;
}

const native = requireOptionalNativeModule<WarbleAudioIoNative>('WarbleAudioIo');

/** True when the real module is linked (a dev / release build), false under jest / web. */
export const hasNativeAudioIo = native != null;

// eslint-disable-next-line @typescript-eslint/no-require-imports
export const AudioIo: WarbleAudioIoNative = native ?? (require('./fake').createFakeAudioIo() as WarbleAudioIoNative);
