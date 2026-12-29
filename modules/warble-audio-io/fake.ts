import type { AudioIoEvents, NativeRecordingResult, Subscription, WarbleAudioIoNative } from './index';

/**
 * Stand-in for the native module where there is none (jest, web): answers like a phone with a granted mic, 8 s clips and
 * plenty of space, so screens can be built and tested. Tests drive it through `emit` (events) and plain properties.
 */
export type FakeAudioIo = WarbleAudioIoNative & {
  emit<K extends keyof AudioIoEvents>(event: K, payload: Parameters<AudioIoEvents[K]>[0]): void;
  state: { recording: string | null; paused: boolean; playing: string | null; free: number };
};

export function createFakeAudioIo(): FakeAudioIo {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  const state: FakeAudioIo['state'] = { recording: null, paused: false, playing: null, free: 8 * 1024 * 1024 * 1024 };
  let last: NativeRecordingResult | null = null;
  const fake: FakeAudioIo = {
    state,
    emit(event, payload) {
      for (const l of [...(listeners.get(event) ?? [])]) l(payload);
    },
    addListener(event, listener): Subscription {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      const l = listener as (e: unknown) => void;
      set.add(l);
      return { remove: () => set.delete(l) };
    },
    getMicPermission: async () => ({ status: 'granted', canAskAgain: true }),
    requestMicPermission: async () => ({ status: 'granted', canAskAgain: true }),
    startRecording: async (out) => {
      state.recording = out;
      state.paused = false;
    },
    pauseRecording: async () => {
      state.paused = true;
    },
    resumeRecording: async () => {
      state.paused = false;
    },
    stopRecording: async () => {
      if (state.recording == null) {
        if (last) return last;
        throw Object.assign(new Error('not recording'), { code: 'io' });
      }
      last = { file: state.recording, durationMs: 8000, silent: false, stoppedBy: 'user' };
      state.recording = null;
      return last;
    },
    cancelRecording: async () => {
      state.recording = null;
    },
    recoverPartial: async () => null,
    probeMedia: async (uri) => ({ durationMs: 8000, hasAudio: true, name: decodeURIComponent(uri.split('/').pop() ?? 'Clip').replace(/\.[^.]{1,5}$/, '') }),
    importMedia: async (_uri, _out, maxMs) => ({ durationMs: Math.min(8000, maxMs), truncated: false }),
    cancelImport: () => {},
    encodeM4a: async () => ({ bytes: 128_000 }),
    play: async (file) => {
      state.playing = file;
      return { durationMs: 8000 };
    },
    pause: async () => {},
    stop: async () => {
      state.playing = null;
    },
    seek: async () => {},
    canSaveAsSound: () => true,
    saveAsSound: async () => {},
    openSoundSettings: () => {},
    saveToFiles: async () => true,
    freeBytes: async () => state.free,
  };
  return fake;
}
