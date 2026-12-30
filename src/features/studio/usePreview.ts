/**
 * The Studio's preview player over the dsp facade (product.md §3.4): a tap replaces whatever plays and starts from the
 * start; progress / end / error events; pause, resume, seek; stops when the app goes to the background, when the screen
 * loses focus and when it closes. Late answers of a replaced preview are ignored (a token per start).
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import * as dsp from '@/engine/dsp';
import type { EffectId, RelPath, VoiceSettings } from '@/engine/types';

import { outputToSourceMs, previewKey, previewSettings } from './settings';

/** The part of the dsp facade the Studio uses (tests and the dev demo swap it). */
export type PreviewEngine = Pick<
  typeof dsp,
  | 'startPreview'
  | 'pausePreview'
  | 'resumePreview'
  | 'seekPreview'
  | 'stopPreview'
  | 'onPreviewProgress'
  | 'onPreviewEnd'
  | 'onPreviewError'
  | 'onPreviewInterrupted'
  | 'peaks'
>;

export type PreviewKey = EffectId | 'original';
export type PlayStatus = 'idle' | 'loading' | 'playing' | 'paused';

export interface PreviewState {
  status: PlayStatus;
  positionMs: number;
  renderedMs: number;
  durationMs: number;
  /** The tile that plays / renders. */
  key: PreviewKey | null;
}

export function usePreview(engine: PreviewEngine, file: RelPath | null, sourceMs: number, onFail: (key: PreviewKey) => void) {
  const [state, setState] = useState<PreviewState>({ status: 'idle', positionMs: 0, renderedMs: 0, durationMs: sourceMs, key: null });
  const token = useRef(0);
  const live = useRef(state);
  const failRef = useRef(onFail);
  useLayoutEffect(() => {
    live.current = state;
    failRef.current = onFail;
  });

  const fail = useCallback((key: PreviewKey | null) => {
    token.current++;
    setState((s) => ({ ...s, status: 'idle', positionMs: 0, key: null }));
    if (key) failRef.current(key);
  }, []);

  useEffect(() => {
    const offs = [
      engine.onPreviewProgress((p) =>
        setState((s) => (s.status === 'idle' ? s : { ...s, positionMs: p.positionMs, renderedMs: p.renderedMs, durationMs: p.durationMs })),
      ),
      engine.onPreviewEnd(() => setState((s) => ({ ...s, status: 'idle', positionMs: 0, key: null }))),
      engine.onPreviewError(() => fail(live.current.key)),
      // Paused by the player (headphones / Bluetooth gone — B-700): the button shows Play, Play resumes from there.
      engine.onPreviewInterrupted(() => setState((s) => (s.status === 'playing' || s.status === 'loading' ? { ...s, status: 'paused' } : s))),
    ];
    return () => offs.forEach((off) => off());
  }, [engine, fail]);

  /** Stop + render `settings` from `fromSourceMs` (source time) and play as soon as the first chunk is there. */
  const start = useCallback(
    (settings: VoiceSettings, fromSourceMs = 0) => {
      if (!file) return;
      const me = ++token.current;
      const key = previewKey(settings);
      setState((s) => ({ ...s, status: 'loading', key, positionMs: 0, renderedMs: 0 }));
      engine.startPreview(file, previewSettings(settings), fromSourceMs).then(
        (h) => {
          if (me !== token.current) return;
          setState((s) => ({ ...s, status: s.status === 'paused' ? 'paused' : 'playing', durationMs: h.durationMs }));
        },
        (e: unknown) => {
          if (me !== token.current) return;
          if ((e as { code?: string } | null)?.code === 'cancelled') return;
          fail(key);
        },
      );
    },
    [engine, file, fail],
  );

  const stop = useCallback(() => {
    token.current++;
    engine.stopPreview();
    setState((s) => (s.status === 'idle' && s.key == null ? s : { ...s, status: 'idle', positionMs: 0, key: null }));
  }, [engine]);

  /** Play / pause button: pause ↔ resume; from idle it plays the current settings from the start. */
  const toggle = useCallback(
    (settings: VoiceSettings) => {
      const s = live.current;
      if (s.status === 'playing') {
        engine.pausePreview();
        setState((x) => ({ ...x, status: 'paused' }));
      } else if (s.status === 'paused') {
        engine.resumePreview();
        setState((x) => ({ ...x, status: 'playing' }));
      } else if (s.status === 'idle') start(settings, 0);
    },
    [engine, start],
  );

  /** Waveform drag: `ms` in output time. Idle → plays from there. */
  const seek = useCallback(
    (ms: number, settings: VoiceSettings) => {
      const s = live.current;
      if (s.status === 'playing' || s.status === 'paused') {
        engine.seekPreview(ms);
        setState((x) => ({ ...x, positionMs: ms }));
      } else start(settings, outputToSourceMs(ms, previewSettings(settings)));
    },
    [engine, start],
  );

  /** Where the listener is, in source time — a slider let go replays from there (product.md §3.4). */
  const sourcePosition = useCallback(
    (settings: VoiceSettings) => (live.current.status === 'idle' ? 0 : outputToSourceMs(live.current.positionMs, previewSettings(settings))),
    [],
  );

  // App to the background → stop (product brief: "Ra nền → dừng phát").
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') stop();
    });
    return () => sub.remove();
  }, [stop]);
  // Another screen on top, or this one closes → stop.
  useFocusEffect(useCallback(() => () => stop(), [stop]));

  return { ...state, start, stop, toggle, seek, sourcePosition };
}
