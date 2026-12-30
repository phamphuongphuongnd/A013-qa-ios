/**
 * Engine facades for the U3 screen tests: jest.mock('@/engine/audioIO', () => require(…/fakeEngine).audioIO()), same for
 * dsp and video. `engine` records the calls and lets a test drive progress, end, a finished or failed render.
 */
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

const err = (code: string) => Object.assign(new Error(code), { code });

export const engine = {
  calls: [] as string[],
  progress: null as null | ((pos: number, dur: number) => void),
  end: null as null | (() => void),
  interrupted: null as null | (() => void),
  videoProgress: null as null | ((f: number) => void),
  videoPaused: null as null | ((paused: boolean) => void),
  video: null as null | Deferred<{ bytes: number; durationMs: number }>,
  videoOpts: null as null | Record<string, unknown>,
  free: 8 * 1024 ** 3,
  saveFails: false,
  playFails: false,
  saveToFiles: true,
  /** false = Android 9 and older (no MediaStore write without a permission). */
  canSaveSound: true,
  reset() {
    Object.assign(engine, { calls: [], progress: null, end: null, interrupted: null, videoProgress: null, videoPaused: null, video: null, videoOpts: null, free: 8 * 1024 ** 3, saveFails: false, playFails: false, saveToFiles: true, canSaveSound: true });
  },
  finishVideo() {
    engine.video?.resolve({ bytes: 1_000_000, durationMs: 8000 });
  },
  failVideo(code = 'io') {
    engine.video?.reject(err(code));
  },
};

export function audioIO() {
  const log = (s: string) => engine.calls.push(s);
  return {
    play: async (file: string, from = 0) => {
      log(`play ${file} ${from}`);
      if (engine.playFails) throw err('io');
      return { durationMs: 8000 };
    },
    pause: () => log('pause'),
    stop: () => log('stop'),
    seek: (ms: number) => log(`seek ${ms}`),
    onPlayProgress: (cb: (p: number, d: number) => void) => ((engine.progress = cb), () => {}),
    onPlayEnd: (cb: () => void) => ((engine.end = cb), () => {}),
    onPlayInterrupted: (cb: () => void) => ((engine.interrupted = cb), () => {}),
    encodeM4a: async (wav: string, out: string) => (log(`encode ${wav} ${out}`), { bytes: 1 }),
    saveAsSound: async (m4a: string, kind: string, title: string) => {
      log(`sound ${m4a} ${kind} ${title}`);
      if (engine.saveFails) throw err('io');
    },
    canSaveAsSound: () => engine.canSaveSound,
    openSoundSettings: () => log('sound-settings'),
    saveToFiles: async (file: string, name: string) => (log(`files ${file} ${name}`), engine.saveToFiles),
    freeBytes: async () => engine.free,
  };
}

export function dsp() {
  return { peaks: async (_f: string, n: number) => Array.from({ length: n }, (_, i) => (i % 5) / 5) };
}

export function video() {
  return {
    VIDEO_STYLES: ['bars', 'line', 'circle', 'blob'],
    VIDEO_PALETTES: ['sunset', 'ocean', 'neon', 'mono', 'candy', 'forest'],
    createVideo: (opts: Record<string, unknown>) => {
      engine.calls.push('createVideo');
      engine.videoOpts = opts;
      engine.video = deferred();
      return engine.video.promise;
    },
    cancelVideo: () => {
      engine.calls.push('cancelVideo');
      engine.video?.reject(err('cancelled'));
    },
    onVideoProgress: (cb: (f: number) => void) => ((engine.videoProgress = cb), () => {}),
    onVideoPausedChange: (cb: (paused: boolean) => void) => ((engine.videoPaused = cb), () => {}),
  };
}

/** expo-file-system: every clip file is there unless listed in `missing`. */
export const files = { missing: new Set<string>(), copies: [] as string[], copyFails: false };
export function fileSystem() {
  class File {
    uri: string;
    constructor(dir: { uri: string } | string, rel?: string) {
      this.uri = typeof dir === 'string' ? dir : `${dir.uri}/${rel}`;
    }
    get exists() {
      return !files.missing.has(this.uri.replace('file:///doc/', ''));
    }
    async copy(to: File) {
      if (files.copyFails) throw new Error('copy failed');
      files.copies.push(`${this.uri} → ${to.uri}`);
    }
  }
  class Directory {
    uri: string;
    constructor(dir: { uri: string }, rel: string) {
      this.uri = `${dir.uri}/${rel}`;
    }
    exists = false;
    delete() {}
    create() {}
  }
  return { File, Directory, Paths: { document: { uri: 'file:///doc' }, cache: { uri: 'file:///cache' } } };
}

export const shared: { uri: string; opts: unknown }[] = [];
/** `failNext` shares reject (the native module's ERR_SHARING_* errors) before the share sheet opens. */
export const shareFaults = { failNext: 0 };
export const sharing = () => ({
  shareAsync: async (uri: string, opts: unknown) => {
    if (shareFaults.failNext > 0) {
      shareFaults.failNext -= 1;
      throw Object.assign(new Error('Another share request is being processed now.'), { code: 'ERR_SHARING_MUL' });
    }
    shared.push({ uri, opts });
  },
});
