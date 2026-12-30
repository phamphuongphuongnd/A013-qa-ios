/**
 * Fakes for the Record screens' tests: the audio engine (src/engine/audioIO.ts), the clips facade, the router, the
 * system pickers and files, plus a small render harness (theme + toast host, no database). jest.mock factories in the
 * test files require this module; nothing here imports app code at module level.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import type { ReactElement, ReactNode } from 'react';

import type { ImportProbe, InterruptReason, MicPermission, RecordingResult } from '@/engine/audioIO';
import type { Clip } from '@/data/clips';

type Fn<A extends unknown[] = []> = (...a: A) => void;

// ---------------------------------------------------------------- engine

export const eng = {
  perm: 'undetermined' as MicPermission,
  /** What the system question answers. */
  answer: 'granted' as MicPermission,
  free: 8 * 1024 ** 3,
  startError: null as null | string,
  stop: { file: 'clips/rec-1.wav', durationMs: 8000, silent: false, stoppedBy: 'user' } as RecordingResult,
  recovered: null as RecordingResult | null,
  probe: { durationMs: 30_000, hasAudio: true, name: 'probe-name' } as ImportProbe,
  probeError: null as null | string,
  importError: null as null | string,
  /** Holds importMedia until `finishImport()`. */
  holdImport: false,
  calls: [] as string[],
  started: [] as string[],
  imports: [] as { uri: string; out: string; maxMs: number }[],
  progress: null as null | ((f: number) => void),
  finishImport: null as null | (() => void),
  failImport: null as null | ((code: string) => void),
  on: { level: [] as Fn<[number]>[], elapsed: [] as Fn<[number]>[], interrupted: [] as Fn<[InterruptReason]>[], autoStop: [] as Fn<[RecordingResult]>[], playEnd: [] as Fn[], playProgress: [] as Fn<[number]>[], playInterrupted: [] as Fn[] },
  reset() {
    Object.assign(eng, {
      perm: 'undetermined',
      answer: 'granted',
      free: 8 * 1024 ** 3,
      startError: null,
      stop: { file: 'clips/rec-1.wav', durationMs: 8000, silent: false, stoppedBy: 'user' },
      recovered: null,
      probe: { durationMs: 30_000, hasAudio: true, name: 'probe-name' },
      probeError: null,
      importError: null,
      holdImport: false,
      calls: [],
      started: [],
      imports: [],
      progress: null,
      finishImport: null,
      failImport: null,
      on: { level: [], elapsed: [], interrupted: [], autoStop: [], playEnd: [], playProgress: [], playInterrupted: [] },
    });
  },
};

const err = (code: string) => Object.assign(new Error(code), { code });
const sub = <T,>(list: T[], cb: T) => {
  list.push(cb);
  return () => {
    const i = list.indexOf(cb);
    if (i >= 0) list.splice(i, 1);
  };
};

export function audioIO() {
  const call = (name: string) => void eng.calls.push(name);
  return {
    getMicPermission: async () => (call('getMic'), eng.perm),
    requestMicPermission: async () => (call('requestMic'), (eng.perm = eng.answer)),
    openAppSettings: () => call('openAppSettings'),
    startRecording: async (out: string) => {
      call('start');
      eng.started.push(out);
      if (eng.startError) throw err(eng.startError);
    },
    pauseRecording: async () => call('pause'),
    resumeRecording: async () => call('resume'),
    stopRecording: async () => (call('stop'), eng.stop),
    cancelRecording: async () => call('cancel'),
    onLevel: (cb: Fn<[number]>) => sub(eng.on.level, cb),
    onElapsed: (cb: Fn<[number]>) => sub(eng.on.elapsed, cb),
    onInterrupted: (cb: Fn<[InterruptReason]>) => sub(eng.on.interrupted, cb),
    onAutoStop: (cb: Fn<[RecordingResult]>) => sub(eng.on.autoStop, cb),
    recoverPartial: async () => (call('recover'), eng.recovered),
    probeMedia: async (uri: string) => {
      call(`probe ${uri}`);
      if (eng.probeError) throw err(eng.probeError);
      return eng.probe;
    },
    importMedia: (uri: string, out: string, maxMs: number, onProgress?: (f: number) => void) => {
      call('import');
      eng.imports.push({ uri, out, maxMs });
      eng.progress = onProgress ?? null;
      const durationMs = Math.min(eng.probe.durationMs, maxMs);
      if (eng.importError) return Promise.reject(err(eng.importError));
      if (!eng.holdImport) return Promise.resolve({ durationMs, truncated: durationMs < eng.probe.durationMs });
      return new Promise((resolve, reject) => {
        eng.finishImport = () => resolve({ durationMs, truncated: durationMs < eng.probe.durationMs });
        eng.failImport = (code) => reject(err(code));
      });
    },
    cancelImport: () => call('cancelImport'),
    play: async (file: string, fromMs = 0) => (call(fromMs ? `play ${file} ${fromMs}` : `play ${file}`), { durationMs: 8000 }),
    stop: () => call('stopPlay'),
    onPlayEnd: (cb: Fn) => sub(eng.on.playEnd, cb),
    onPlayProgress: (cb: Fn<[number]>) => sub(eng.on.playProgress, cb),
    onPlayInterrupted: (cb: Fn) => sub(eng.on.playInterrupted, cb),
    freeBytes: async () => eng.free,
  };
}

// ---------------------------------------------------------------- clips

const clip = (id: number, name: string, extra: Partial<Clip> = {}): Clip => ({
  id,
  kind: 'original',
  sourceId: null,
  name,
  origin: 'mic',
  durationMs: 8000,
  file: `clips/${id}.wav`,
  sizeBytes: 1,
  settings: null,
  video: null,
  createdAt: id,
  ...extra,
});

export const SAMPLE_RECENT: Clip[] = [
  clip(2, 'Recording 12 · Robot + Cave', {
    kind: 'voice',
    sourceId: 1,
    file: 'clips/2.m4a',
    settings: { layers: [{ effect: 'robot', params: { pitch: 0, speed: 1, echo: 0, volume: 1 } }], ambience: 'none', ambienceLevel: 0.2 },
  }),
  clip(4, 'Pirate message for Sam · Giant', { kind: 'voice', sourceId: 3, durationMs: 21_000 }),
  clip(5, 'Birthday song · Chipmunk + Rain', { kind: 'voice', durationMs: 46_000 }),
];

export const data = {
  recent: SAMPLE_RECENT as Clip[],
  added: [] as { file: string; durationMs: number; origin: string; name?: string }[],
  nextId: 100,
  /** What J's start-up recovery rescued (takeRecoveredRecording gives it once). */
  recovered: null as Clip | null,
  paths: 0,
  reset() {
    Object.assign(data, { recent: SAMPLE_RECENT, added: [], nextId: 100, recovered: null, paths: 0 });
  },
};

export function clips() {
  return {
    useRecentClips: (n = 3) => data.recent.slice(0, n),
    newRecordingPath: () => `originals/new-${++data.paths}.wav`,
    takeRecoveredRecording: async () => {
      const c = data.recovered;
      data.recovered = null;
      return c;
    },
    addOriginal: async (input: { file: string; durationMs: number; origin: 'mic' | 'file' | 'video'; name?: string }) => {
      data.added.push(input);
      return clip(data.nextId++, input.name ?? 'Recording 13', { file: input.file, durationMs: input.durationMs, origin: input.origin });
    },
  };
}

// ---------------------------------------------------------------- router, pickers, files, keep-awake

export const nav = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  navigate: jest.fn(),
  params: {} as Record<string, string>,
  focused: true,
  reset() {
    for (const f of [nav.push, nav.replace, nav.back, nav.navigate]) f.mockClear();
    nav.params = {};
    nav.focused = true;
  },
};

export function expoRouter() {
  return {
    router: nav,
    useRouter: () => nav,
    useLocalSearchParams: () => nav.params,
    useIsFocused: () => nav.focused,
  };
}

export const picks = {
  document: null as null | { uri: string; name: string },
  video: null as null | { uri: string; fileName: string | null },
  opened: [] as string[],
  reset() {
    Object.assign(picks, { document: null, video: null, opened: [] });
  },
};

export const documentPicker = () => ({
  getDocumentAsync: async (opts: { type: string[] }) => {
    picks.opened.push(`document ${opts.type.join(',')}`);
    return picks.document ? { canceled: false, assets: [picks.document] } : { canceled: true, assets: null };
  },
});

export const imagePicker = () => ({
  launchImageLibraryAsync: async (opts: { mediaTypes: string[] }) => {
    picks.opened.push(`library ${opts.mediaTypes.join(',')}`);
    return picks.video ? { canceled: false, assets: [picks.video] } : { canceled: true, assets: null };
  },
});

export const files = { deleted: [] as string[], existing: new Set<string>() };
export function fileSystem() {
  class File {
    path: string;
    constructor(_base: unknown, rel: string) {
      this.path = rel;
    }
    get exists() {
      return files.existing.has(this.path);
    }
    delete() {
      files.deleted.push(this.path);
      files.existing.delete(this.path);
    }
  }
  return { File, Paths: { document: 'doc' } };
}

export const keepAwake = { on: new Set<string>() };
export const keepAwakeModule = () => ({
  activateKeepAwakeAsync: async (tag: string) => void keepAwake.on.add(tag),
  deactivateKeepAwake: async (tag: string) => void keepAwake.on.delete(tag),
});

// ---------------------------------------------------------------- render

export const win = { width: 360, height: 800, fontScale: 1 };
export const windowDimensions = () => ({ __esModule: true, default: () => ({ width: win.width, height: win.height, scale: 2, fontScale: win.fontScale }) });
const through = ({ children }: { children: ReactNode }) => children;
export const safeArea = () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) });
export const gestures = () => ({ GestureDetector: through, GestureHandlerRootView: through, usePanGesture: () => ({}) });

type Root = import('test-renderer').Root;
type TestInstance = import('test-renderer').TestInstance;
let root: Root | null = null;

export async function render(el: ReactElement, opts: { scheme?: 'light' | 'dark'; width?: number; height?: number; fontScale?: number } = {}): Promise<TestInstance> {
  const { act } = require('react') as typeof import('react');
  const { createRoot } = require('test-renderer') as typeof import('test-renderer');
  const { ThemeProvider } = require('@/theme') as typeof import('@/theme');
  const { ToastHost } = require('@/ui') as typeof import('@/ui');
  const { resetPushGuard } = require('@/navigation/push') as typeof import('@/navigation/push');
  win.width = opts.width ?? 360;
  win.height = opts.height ?? 800;
  win.fontScale = opts.fontScale ?? 1;
  await unmount();
  resetPushGuard();
  const r = createRoot();
  root = r;
  await act(async () =>
    r.render(
      <ThemeProvider mode={opts.scheme ?? 'light'}>
        {el}
        <ToastHost />
      </ThemeProvider>,
    ),
  );
  return r.container;
}

export async function unmount(): Promise<void> {
  const { act } = require('react') as typeof import('react');
  const { resetToast } = require('@/ui/Toast') as typeof import('@/ui/Toast');
  const r = root;
  root = null;
  if (r) await act(async () => r.unmount());
  resetToast();
}

/** Real time for effects, promises and sheet slides. */
export const settle = async (ms = 40) => {
  const { act } = require('react') as typeof import('react');
  await act(async () => void (await new Promise<void>((res) => setTimeout(res, ms))));
};

/** Runs engine callbacks inside act. */
export const emit = async (fn: () => void) => {
  const { act } = require('react') as typeof import('react');
  await act(async () => fn());
};

const textOf = (n: TestInstance | string): string => (typeof n === 'string' ? n : n.children.map((c) => textOf(c as TestInstance | string)).join(''));
export function texts(node: TestInstance): string[] {
  const out: string[] = [];
  const walk = (n: TestInstance | string) => {
    if (typeof n === 'string') return void out.push(n);
    if (n.type === 'Text') {
      const s = textOf(n);
      if (s) out.push(s);
      return;
    }
    n.children.forEach((c) => walk(c as TestInstance | string));
  };
  walk(node);
  return out;
}
const host = (n: TestInstance) => typeof n.type === 'string';
export const allById = (c: TestInstance, id: string) => c.queryAll((n) => host(n) && n.props.testID === id);
export const has = (c: TestInstance, id: string) => allById(c, id).length > 0;
export function byId(c: TestInstance, id: string): TestInstance {
  const n = allById(c, id)[0];
  if (!n) throw new Error(`no testID "${id}" in: ${texts(c).join(' | ')}`);
  return n;
}
export const tap = async (n: TestInstance) => {
  const { act } = require('react') as typeof import('react');
  await act(async () => void n.props.onClick?.({ stopPropagation() {}, nativeEvent: {} }));
};
export const silentButtons = (c: TestInstance) => c.queryAll((n) => host(n) && typeof n.props.onClick === 'function' && n.props.accessible !== false && !n.props.accessibilityLabel);
/** Text that is an i18n key, not words. */
export const rawKeys = (c: TestInstance) => texts(c).filter((s) => /\b(record|onboarding|common):[\w.]+/.test(s));
