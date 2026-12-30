/**
 * Development / QA builds only: a preview engine that behaves like the real one on top of the dsp stub, so every Studio
 * state can be seen on an emulator before lane N1 lands (`/studio/1?demo=play`):
 * - `play`   — first chunk after 300 ms, progress every 100 ms, rendered part runs ahead, end event at the end.
 * - `slow`   — like `play`, first chunk after 2.5 s (the "getting ready" spinners).
 * - `fail`   — like `play`, but Robot fails ("Couldn't apply Robot").
 * - `silent` — like `play`, with a flat waveform (the "couldn't hear anything" strip).
 * Release builds never pass `demo` on (StudioScreen checks __DEV__).
 */
import type { PreviewProgress } from '@/engine/dsp';
import { engineError, type RelPath, type VoiceSettings } from '@/engine/types';

import type { PreviewEngine } from './usePreview';

export type DemoKind = 'play' | 'slow' | 'fail' | 'silent';
export const DEMO_KINDS: readonly DemoKind[] = ['play', 'slow', 'fail', 'silent'];

export function demoEngine(base: PreviewEngine, kind: DemoKind, sourceMs: number): PreviewEngine {
  const progress = new Set<(p: PreviewProgress) => void>();
  const ends = new Set<() => void>();
  const errors = new Set<(code: string) => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let wait: ReturnType<typeof setTimeout> | null = null;
  let pos = 0;
  let rendered = 0;
  let duration = sourceMs;
  let paused = false;
  const clear = () => {
    if (timer) clearInterval(timer);
    if (wait) clearTimeout(wait);
    timer = wait = null;
  };
  const tick = () => {
    if (paused) return;
    pos = Math.min(duration, pos + 100);
    rendered = Math.min(duration, Math.max(rendered, pos) + 400);
    progress.forEach((cb) => cb({ positionMs: pos, renderedMs: rendered, durationMs: duration }));
    if (pos >= duration) {
      clear();
      ends.forEach((cb) => cb());
    }
  };
  const sub = <T>(set: Set<T>, cb: T) => (set.add(cb), () => void set.delete(cb));
  return {
    async startPreview(source: RelPath, settings: VoiceSettings | null, fromMs = 0) {
      void source;
      clear();
      paused = false;
      const speed = (settings?.layers ?? []).reduce((k, l) => k * (l.params.speed || 1), 1);
      duration = Math.round(sourceMs / speed);
      pos = Math.round(fromMs / speed);
      rendered = pos;
      await new Promise<void>((r) => (wait = setTimeout(r, kind === 'slow' ? 2500 : 300)));
      if (kind === 'fail' && settings?.layers[0]?.effect === 'robot') throw engineError('io', 'demo');
      timer = setInterval(tick, 100);
      return { durationMs: duration };
    },
    pausePreview: () => void (paused = true),
    resumePreview: () => void (paused = false),
    seekPreview: (ms: number) => void (pos = Math.min(duration, Math.max(0, ms))),
    stopPreview: () => clear(),
    onPreviewProgress: (cb) => sub(progress, cb),
    onPreviewEnd: (cb) => sub(ends, cb),
    onPreviewError: (cb) => sub(errors, cb),
    onPreviewInterrupted: () => () => {},
    peaks: async (source: RelPath, buckets: number) => (kind === 'silent' ? Array.from({ length: buckets }, () => 0.004) : base.peaks(source, buckets)),
  };
}
