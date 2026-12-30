/**
 * Jest stand-ins for the engine: renderToWav / encodeM4a write small files into the fake FileStore, with switches for the
 * failures the tests need (full phone, kill, cancel). Not part of the app bundle (only tests import it).
 */
import { engineError, type EngineErrorCode, type VoiceSettings } from '@/engine/types';
import type { RecordingResult } from '@/engine/audioIO';
import { makeTestDeps, type TestDeps } from '@/db/services/testing/fakes';

import type { ClipDeps, ClipEngine } from '../ports';

export interface MockEngine extends ClipEngine {
  calls: string[];
  free: number;
  /** Next renderToWav / encodeM4a rejects with this code (once). */
  failRender: EngineErrorCode | null;
  failEncode: EngineErrorCode | null;
  /** Called between writing the WAV and resolving (simulate a kill: throw / inspect files). */
  onRendered: (() => void) | null;
  /** Called after the M4A is written. */
  onEncoded: (() => void) | null;
  recovered: RecordingResult | null;
  lastSettings: VoiceSettings | null;
}

export function makeMockEngine(files: TestDeps['files']): MockEngine {
  const e: MockEngine = {
    calls: [],
    free: 8 * 1024 * 1024 * 1024,
    failRender: null,
    failEncode: null,
    onRendered: null,
    onEncoded: null,
    recovered: null,
    lastSettings: null,
    async renderToWav(source, settings, out, onProgress) {
      e.calls.push(`render ${source} → ${out}`);
      e.lastSettings = settings;
      files.files.set(out, new Uint8Array(1000));
      onProgress?.(0.5);
      if (e.failRender) {
        const code = e.failRender;
        e.failRender = null;
        throw engineError(code, 'render');
      }
      e.onRendered?.();
      onProgress?.(1);
      const speed = (settings.layers as { params: { speed: number } }[]).reduce((s, l) => s * l.params.speed, 1);
      return { durationMs: Math.round(8000 / speed) };
    },
    cancelRender() {
      e.calls.push('cancelRender');
    },
    async encodeM4a(wav, out) {
      e.calls.push(`encode ${wav} → ${out}`);
      if (!files.files.has(wav)) throw engineError('io', 'no wav');
      files.files.set(out, new Uint8Array(160));
      if (e.failEncode) {
        const code = e.failEncode;
        e.failEncode = null;
        throw engineError(code, 'encode');
      }
      e.onEncoded?.();
      return { bytes: 160 };
    },
    async peaks(wav, buckets) {
      if (!files.files.has(wav)) throw engineError('io', 'no wav');
      return Array.from({ length: buckets }, (_, i) => ((i % 10) + 1) / 10);
    },
    async freeBytes() {
      return e.free;
    },
    async recoverPartial() {
      const r = e.recovered;
      e.recovered = null;
      return r;
    },
  };
  return e;
}

export type ClipTestDeps = ClipDeps & TestDeps & { engine: MockEngine };

export function makeClipTestDeps(opts: { now?: string } = {}): ClipTestDeps {
  const base = makeTestDeps({ now: opts.now ?? '2026-12-28T14:05:00' });
  return { ...base, engine: makeMockEngine(base.files) };
}
