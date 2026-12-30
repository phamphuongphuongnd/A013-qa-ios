/**
 * In-memory stand-in for `@/data/clips` in the U3 screen tests (jest.mock('@/data/clips', () => require(…/fakeClips))):
 * same exported names, plus `seed` / `fake` to set the scene and see what was written. Screen tests never depend on the
 * data lane's own implementation.
 */
import { useSyncExternalStore } from 'react';

import type { Clip, ClipQuery, ClipVideo } from '@/data/clips';
import type { EffectId, VoiceSettings } from '@/engine/types';

export const fake = {
  clips: [] as Clip[],
  deleted: [] as number[][],
  renamed: [] as [number, string][],
  videos: [] as [number, ClipVideo][],
  failDelete: false,
  failRename: false,
};

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const set = (next: Clip[]) => {
  fake.clips = next;
  emit();
};
const useStore = () => useSyncExternalStore(subscribe, () => fake.clips);

const DAY = 86_400_000;
export const BASE = new Date(2026, 11, 28, 15, 42).getTime();
export const ROBOT_CAVE: VoiceSettings = {
  layers: [
    { effect: 'robot', params: { pitch: 0, speed: 1, echo: 0.2, volume: 1 } },
    { effect: 'cave', params: { pitch: 0, speed: 1, echo: 0.4, volume: 1 } },
  ],
  ambience: 'rain',
  ambienceLevel: 0.15,
};

export function clip(id: number, over: Partial<Clip> = {}): Clip {
  const kind = over.kind ?? 'original';
  const sec = (over.durationMs ?? 8000) / 1000;
  return {
    id,
    kind,
    sourceId: null,
    name: `Clip ${id}`,
    origin: 'mic',
    durationMs: 8000,
    file: `clips/${id}.${kind === 'original' ? 'wav' : 'm4a'}`,
    sizeBytes: kind === 'original' ? sec * 88_200 : sec * 16_000,
    settings: null,
    video: null,
    createdAt: BASE - id * 60_000,
    ...over,
  };
}

/** product.md §8: the 8 sample rows. */
export function sampleClips(): Clip[] {
  return [
    clip(2, { kind: 'voice', sourceId: 1, name: 'Recording 12 · Robot + Cave', settings: { ...ROBOT_CAVE, ambience: 'none' }, video: { file: 'videos/2.mp4', style: 'circle', palette: 'neon', showTitle: true, showVoice: true, watermark: true }, createdAt: BASE }),
    clip(1, { name: 'Recording 12', createdAt: BASE - 1000 }),
    clip(4, { kind: 'voice', sourceId: 3, name: 'Pirate message for Sam · Giant', durationMs: 21_000, settings: { layers: [{ effect: 'giant', params: { pitch: 0, speed: 1, echo: 0, volume: 1 } }], ambience: 'none', ambienceLevel: 0.2 }, createdAt: BASE - DAY }),
    clip(3, { name: 'Pirate message for Sam', durationMs: 21_000, createdAt: BASE - DAY - 1000 }),
    clip(5, { kind: 'voice', name: 'Birthday song · Chipmunk + Rain', durationMs: 46_000, settings: { layers: [{ effect: 'chipmunk', params: { pitch: 0, speed: 1, echo: 0, volume: 1 } }], ambience: 'rain', ambienceLevel: 0.15 }, createdAt: BASE - 2 * DAY }),
    clip(6, { kind: 'voice', name: 'Podcast intro · Deeper voice', durationMs: 72_000, settings: { layers: [{ effect: 'deeper_voice', params: { pitch: 0, speed: 1, echo: 0, volume: 1 } }], ambience: 'none', ambienceLevel: 0.2 }, createdAt: BASE - 4 * DAY }),
    clip(7, { name: 'Game night clip', origin: 'video', durationMs: 150_000, createdAt: BASE - 6 * DAY }),
    clip(8, { kind: 'voice', name: 'Voicemail prank · Old phone', durationMs: 15_000, settings: { layers: [{ effect: 'old_phone', params: { pitch: 0, speed: 1, echo: 0, volume: 1 } }], ambience: 'none', ambienceLevel: 0.2 }, createdAt: BASE - 8 * DAY }),
  ];
}

export function seed(clips: Clip[]): void {
  Object.assign(fake, { deleted: [], renamed: [], videos: [], failDelete: false, failRename: false });
  set(clips);
}

function query(all: Clip[], q: ClipQuery): Clip[] {
  const s = q.search?.trim().toLowerCase();
  let out = all.filter((c) => !s || c.name.toLowerCase().includes(s));
  if (q.filter === 'originals') out = out.filter((c) => c.kind === 'original');
  if (q.filter === 'voices') out = out.filter((c) => c.kind === 'voice');
  if (q.filter === 'with_video') out = out.filter((c) => c.video);
  const by = {
    newest: (a: Clip, b: Clip) => b.createdAt - a.createdAt,
    oldest: (a: Clip, b: Clip) => a.createdAt - b.createdAt,
    name: (a: Clip, b: Clip) => a.name.localeCompare(b.name),
    longest: (a: Clip, b: Clip) => b.durationMs - a.durationMs,
  }[q.sort ?? 'newest'];
  return [...out].sort(by);
}

export function useClips(q: ClipQuery = {}): Clip[] {
  const all = useStore();
  return query(all, q);
}
export const useClip = (id: number) => useStore().find((c) => c.id === id) ?? null;
export const useRecentClips = (n = 3) => query(useStore(), { sort: 'newest' }).slice(0, n);
export const useVoicesOf = (id: number) => useStore().filter((c) => c.sourceId === id);
export function useStorageSummary() {
  const all = useStore();
  return { count: all.length, bytes: all.reduce((s, c) => s + c.sizeBytes, 0) };
}
export const useFavoriteEffects = (): EffectId[] => [];
export const nextRecordingName = async () => 'Recording 13';
export const addOriginal = async () => {
  throw new Error('not in U3 tests');
};
export const saveVoice = addOriginal;
export async function renameClip(id: number, name: string) {
  if (fake.failRename) throw new Error('rename');
  fake.renamed.push([id, name]);
  set(fake.clips.map((c) => (c.id === id ? { ...c, name } : c)));
}
export async function deleteClips(ids: number[]) {
  if (fake.failDelete) throw new Error('delete');
  fake.deleted.push(ids);
  const gone = new Set(ids);
  set(fake.clips.filter((c) => !gone.has(c.id) && !(c.sourceId != null && gone.has(c.sourceId))));
}
/** As the real facade (src/db/services/deleteAll.ts): every clip at once, synchronous; throws when nothing was deleted. */
export function deleteAllClips() {
  if (fake.failDelete) throw new Error('delete');
  fake.deleted.push(fake.clips.map((c) => c.id));
  set([]);
}
export async function setClipVideo(id: number, video: ClipVideo) {
  fake.videos.push([id, video]);
  set(fake.clips.map((c) => (c.id === id ? { ...c, video } : c)));
}
export const toggleFavorite = async () => true;
/** As the real facade for a clip with no stored peaks: the (mocked) engine reads the file. */
export const clipPeaks = (c: Pick<Clip, 'id' | 'file'>, n: number): Promise<number[]> =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  (require('@/engine/dsp') as typeof import('@/engine/dsp')).peaks(c.file, n);
export const getStudioDraft = () => null;
export const setStudioDraft = () => {};
