/**
 * In-memory stand-in for `@/data/clips` (lane J owns the real one): just what the Studio uses, with the product.md §8
 * sample rows. Keeps these tests independent of J's database.
 */
import { useSyncExternalStore } from 'react';

import type { Clip } from '@/data/clips';
import type { EffectId, VoiceSettings } from '@/engine/types';

const base = (over: Partial<Clip> & Pick<Clip, 'id' | 'name'>): Clip => ({
  kind: 'original',
  sourceId: null,
  origin: 'mic',
  durationMs: 8000,
  file: `clips/${over.id}.wav`,
  sizeBytes: 1000,
  settings: null,
  video: null,
  createdAt: 0,
  ...over,
});
const robotCave: VoiceSettings = {
  layers: [
    { effect: 'robot', params: { pitch: 0, speed: 1, echo: 0.2, volume: 1 } },
    { effect: 'cave', params: { pitch: 0, speed: 1, echo: 0.4, volume: 1 } },
  ],
  ambience: 'rain',
  ambienceLevel: 0.15,
};
export const SAMPLE: Clip[] = [
  base({ id: 1, name: 'Recording 12' }),
  base({ id: 2, name: 'Recording 12 · Robot + Cave', kind: 'voice', sourceId: 1, settings: robotCave, file: 'clips/2.m4a' }),
  base({ id: 3, name: 'Pirate message for Sam', durationMs: 21000 }),
];

export const store = {
  clips: [] as Clip[],
  favs: [] as EffectId[],
  drafts: new Map<number, VoiceSettings>(),
  nextId: 10,
  saveError: null as unknown,
  /** Next saveVoice answers "existed". */
  existed: false,
  saved: [] as { sourceId: number; settings: VoiceSettings; name: string | null }[],
  listeners: new Set<() => void>(),
  reset() {
    store.clips = SAMPLE.map((c) => ({ ...c }));
    store.favs = ['robot', 'chipmunk', 'cave'];
    store.drafts.clear();
    store.nextId = 10;
    store.saveError = null;
    store.existed = false;
    store.saved = [];
    store.emit();
  },
  emit() {
    store.listeners.forEach((l) => l());
  },
};
const subscribe = (l: () => void) => (store.listeners.add(l), () => void store.listeners.delete(l));
const useAll = () => useSyncExternalStore(subscribe, () => store.clips);

export const studioVisits = { entered: 0, left: 0 };
export function clipsMock() {
  return {
    enterStudio: () => void studioVisits.entered++,
    leaveStudio: () => void studioVisits.left++,
    fileUri: (path: string) => `file:///doc/${path}`,
    useClip: (id: number) => useAll().find((c) => c.id === id) ?? null,
    useVoicesOf: (id: number) => useAll().filter((c) => c.sourceId === id),
    useFavoriteEffects: () => useSyncExternalStore(subscribe, () => store.favs),
    getStudioDraft: (id: number) => store.drafts.get(id) ?? null,
    setStudioDraft: (id: number, s: VoiceSettings | null) => (s ? store.drafts.set(id, s) : store.drafts.delete(id)),
    toggleFavorite: async (e: EffectId) => {
      const on = !store.favs.includes(e);
      store.favs = on ? [e, ...store.favs] : store.favs.filter((x) => x !== e);
      store.emit();
      return on;
    },
    renameClip: async (id: number, name: string) => {
      store.clips = store.clips.map((c) => (c.id === id ? { ...c, name } : c));
      store.emit();
    },
    deleteClips: async (ids: number[]) => {
      store.clips = store.clips.filter((c) => !ids.includes(c.id) && !(c.sourceId != null && ids.includes(c.sourceId)));
      store.emit();
    },
    saveVoice: async (sourceId: number, settings: VoiceSettings, name: string | null) => {
      store.saved.push({ sourceId, settings, name });
      if (store.saveError) throw store.saveError;
      const clip = base({ id: store.nextId++, name: name ?? 'default', kind: 'voice', sourceId, settings, file: `clips/${store.nextId - 1}.m4a` });
      if (store.existed) return { clip, existed: true };
      store.clips = [clip, ...store.clips];
      store.emit();
      return { clip, existed: false };
    },
  };
}
