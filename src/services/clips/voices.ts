/**
 * Saving a voice (product.md §3.4): render the original with the settings to a WAV (dsp), encode it to M4A (audioIO),
 * then write the row. Nothing is left behind when it fails or the app is killed:
 *   - the WAV is rendered into incoming/ (emptied at the next start) and deleted as soon as the M4A exists;
 *   - the M4A lands in clips/ under a fresh name held from the sweep; killed before its row → the next start's orphan
 *     sweep deletes it; a failure here deletes it at once.
 * Same settings already saved for this original → that voice is returned (existed: true), nothing rendered.
 */
import { engineError, type VoiceSettings } from '@/engine/types';
import type { Clip } from '@/domain/clips';
import { canonicalSettings, defaultVoiceName, settingsHash, settingsJson, validName } from '@/domain/voiceSettings';
import { findSavedVoice, getClip, insertClipRow } from '@/db/repos/clips';
import { inTx } from '@/db/repos/common';
import { whileInFlight } from '@/db/services/inFlight';

import { asNoSpace, dropFiles, newVoicePath, tempWavFor } from './files';
import type { ClipDeps } from './ports';

/** Headroom on top of the files themselves (product.md §3.5). */
export const SAVE_HEADROOM_BYTES = 20 * 1024 * 1024;
const WAV_BYTES_PER_S = 44_100 * 2;
const M4A_BYTES_PER_S = 16_000;
/** Slowest recipe speed (Giant 0.88): the render can be this much longer than the original at speed 1. */
const SLOWEST_RECIPE = 0.88;

/** Bytes a save needs free: the temporary WAV + the M4A at the longest the output can be, + 20 MB. */
export function bytesNeededToSave(sourceMs: number, settings: VoiceSettings): number {
  const speeds = (settings.layers as { params: { speed: number } }[]).map((l) => l.params.speed);
  const slowest = Math.min(1, ...speeds) * SLOWEST_RECIPE;
  const outS = sourceMs / 1000 / slowest;
  return Math.ceil(outS * (WAV_BYTES_PER_S + M4A_BYTES_PER_S)) + SAVE_HEADROOM_BYTES;
}

let queue: Promise<unknown> = Promise.resolve();
/** One save at a time (the engine renders one thing at a time; a second Save waits instead of cancelling the first). */
function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

export function saveVoice(
  d: ClipDeps,
  sourceId: number,
  settings: VoiceSettings,
  name: string | null,
  onProgress?: (fraction: number) => void,
): Promise<{ clip: Clip; existed: boolean }> {
  return serial(() => save(d, sourceId, settings, name, onProgress));
}

async function save(
  d: ClipDeps,
  sourceId: number,
  settings: VoiceSettings,
  name: string | null,
  onProgress?: (fraction: number) => void,
): Promise<{ clip: Clip; existed: boolean }> {
  let src = getClip(d.db, sourceId);
  // Studio always works on the original ("Change voice" on a voice opens its original).
  if (src?.kind === 'voice' && src.sourceId != null) src = getClip(d.db, src.sourceId);
  if (!src) throw engineError('io', `clip ${sourceId} not found`);

  const canonical = canonicalSettings(settings);
  // Nothing changed: the original itself is "already saved".
  if (canonical.layers.length === 0 && canonical.ambience === 'none') return { clip: src, existed: true };
  const json = settingsJson(canonical);
  const hash = settingsHash(canonical);
  const saved = findSavedVoice(d.db, src.id, hash, json);
  if (saved) return { clip: saved, existed: true };

  if ((await d.engine.freeBytes()) < bytesNeededToSave(src.durationMs, canonical)) throw engineError('no_space', 'save');

  const out = newVoicePath(d);
  const wav = tempWavFor(out);
  const report = (f: number) => onProgress?.(Math.min(1, Math.max(0, f)));
  const source = src;
  return whileInFlight(out, async () => {
    try {
      const r = await d.engine.renderToWav(source.file, canonical, wav, (f) => report(f * 0.85));
      report(0.85);
      const enc = await d.engine.encodeM4a(wav, out);
      dropFiles(d, [wav]);
      report(0.95);
      const now = d.clock.now().getTime();
      const result = inTx(d.db, (tx) => {
        // A save of the same settings that finished while this one rendered.
        const again = findSavedVoice(tx, source.id, hash, json);
        if (again) return { id: again.id, existed: true };
        const id = insertClipRow(tx, {
          kind: 'voice',
          sourceId: source.id,
          name: (name != null ? validName(name) : null) ?? defaultVoiceName(source.name, canonical),
          origin: source.origin,
          durationMs: Math.max(0, Math.round(r.durationMs)),
          sampleRate: 44_100,
          filePath: out,
          sizeBytes: enc.bytes > 0 ? enc.bytes : d.files.size(out),
          settingsJson: json,
          settingsHash: hash,
          createdAt: now,
          updatedAt: now,
        });
        return { id, existed: false };
      });
      if (result.existed) dropFiles(d, [out]);
      report(1);
      return { clip: getClip(d.db, result.id)!, existed: result.existed };
    } catch (e) {
      dropFiles(d, [wav, out]);
      throw asNoSpace(e);
    }
  });
}
