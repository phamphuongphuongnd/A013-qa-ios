/** Factories for jest.mock in the Studio tests (hoisted there). Nothing here imports app code at module level. */
import type { ReactNode } from 'react';

export const win = { width: 360, height: 800, fontScale: 1 };
export const windowDimensions = () => ({ __esModule: true, default: () => ({ width: win.width, height: win.height, scale: 2, fontScale: win.fontScale }) });

export const nav = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  navigate: jest.fn(),
  canGoBack: () => true,
  params: {} as Record<string, string>,
  /** The screen's focus-effect cleanups (blur). */
  blurs: [] as (() => void)[],
  reset() {
    for (const f of [nav.push, nav.replace, nav.back, nav.navigate]) f.mockClear();
    nav.params = {};
    nav.blurs = [];
  },
};

export function expoRouter() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useEffect } = require('react') as typeof import('react');
  return {
    router: nav,
    useRouter: () => nav,
    useLocalSearchParams: () => nav.params,
    useIsFocused: () => true,
    useNavigation: () => ({ addListener: () => () => {}, isFocused: () => true }),
    useFocusEffect: (f: () => void | (() => void)) =>
      useEffect(() => {
        const off = f();
        if (off) nav.blurs.push(off);
        return off ?? undefined;
      }, [f]),
    usePreventRemove: () => {},
  };
}

export const safeArea = () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) });
const through = ({ children }: { children: ReactNode }) => children;
export const screens = () => ({ FullWindowOverlay: through });
export function gestures() {
  const gesture = () => ({});
  return {
    GestureDetector: through,
    GestureHandlerRootView: through,
    usePanGesture: gesture,
    usePinchGesture: gesture,
    useTapGesture: gesture,
    useRotationGesture: gesture,
    useSimultaneousGestures: gesture,
    useExclusiveGestures: gesture,
  };
}
export const haptics = () => ({
  selectionAsync: async () => {},
  notificationAsync: async () => {},
  impactAsync: async () => {},
  NotificationFeedbackType: { Success: 's', Error: 'e' },
  ImpactFeedbackStyle: { Light: 'l' },
});

/** expo-sharing: what was shared. */
export const shared = { uris: [] as string[], available: true, fail: false };
export const sharing = () => ({
  isAvailableAsync: async () => shared.available,
  shareAsync: async (uri: string) => {
    if (shared.fail) throw new Error('share failed');
    shared.uris.push(uri);
  },
});

/**
 * The dsp facade as a remote control: every startPreview call is recorded and waits until the test answers it
 * (`answer` / `refuse`); events are fired by hand.
 */
export function dspMock() {
  type Call = { source: string; settings: unknown; fromMs: number; resolve: (h: { durationMs: number }) => void; reject: (e: unknown) => void };
  const calls: Call[] = [];
  const progress = new Set<(p: { positionMs: number; renderedMs: number; durationMs: number }) => void>();
  const ends = new Set<() => void>();
  const errors = new Set<(code: string) => void>();
  const interrupts = new Set<() => void>();
  const sub = <T,>(s: Set<T>, cb: T) => (s.add(cb), () => void s.delete(cb));
  const api = {
    __esModule: true,
    calls,
    peaksValue: null as number[] | null,
    startPreview: jest.fn(
      (source: string, settings: unknown, fromMs = 0) =>
        new Promise<{ durationMs: number }>((resolve, reject) => calls.push({ source, settings, fromMs, resolve, reject })),
    ),
    pausePreview: jest.fn(),
    resumePreview: jest.fn(),
    seekPreview: jest.fn(),
    stopPreview: jest.fn(),
    onPreviewProgress: (cb: Parameters<typeof progress.add>[0]) => sub(progress, cb),
    onPreviewEnd: (cb: () => void) => sub(ends, cb),
    onPreviewError: (cb: (code: string) => void) => sub(errors, cb),
    onPreviewInterrupted: (cb: () => void) => sub(interrupts, cb),
    peaks: jest.fn(async (_s: string, n: number): Promise<number[]> => api.peaksValue ?? Array.from({ length: n }, (_, i) => 0.3 + 0.4 * Math.abs(Math.sin(i)))),
    emitProgress: (p: { positionMs: number; renderedMs: number; durationMs: number }) => progress.forEach((cb) => cb(p)),
    emitEnd: () => ends.forEach((cb) => cb()),
    emitError: (code = 'io') => errors.forEach((cb) => cb(code)),
    emitInterrupted: () => interrupts.forEach((cb) => cb()),
    reset(): void {
      calls.length = 0;
      api.peaksValue = null;
      for (const f of [api.startPreview, api.pausePreview, api.resumePreview, api.seekPreview, api.stopPreview, api.peaks]) f.mockClear();
    },
  };
  return api;
}
export type DspMock = ReturnType<typeof dspMock>;
