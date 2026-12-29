/**
 * Voice + background catalogue (product.md §9.6). OWNER: lane J. `defaults` = slider start values from
 * spike/REPORT-dsp.md "Đề xuất thông số" (the recipe itself lives in the C++ core).
 * Names are the English UI text (also in i18n `studio.json` for screen readers if needed).
 */
import type { AmbienceId, EffectGroup, EffectId, EffectParams } from '../engine/types';

export interface EffectInfo {
  id: EffectId;
  name: string;
  group: EffectGroup;
  defaults: EffectParams;
}

/**
 * Slider start values (spike/REPORT-dsp.md "Đề xuất thông số mặc định" = core/warble.cpp `recipeFor`). Pitch and speed
 * are offsets on the voice's own recipe (0 st, 1×). Echo drives the recipe's reverb wet amount (`wet = echo × 0.7` in the
 * core), so its start value is `recipe wet / 0.7`: the slider at its default sounds exactly like the recipe; 0 for voices
 * without a reverb. Volume 1 = 100 % (no extra gain; the recipe keeps its own make-up gain).
 */
const d = (echo = 0): EffectParams => Object.freeze({ pitch: 0, speed: 1, echo, volume: 1 });

export const EFFECTS: readonly EffectInfo[] = [
  { id: 'chipmunk', name: 'Chipmunk', group: 'character', defaults: d() },
  { id: 'giant', name: 'Giant', group: 'character', defaults: d(0.17) },
  { id: 'monster', name: 'Monster', group: 'character', defaults: d(0.14) },
  { id: 'kid', name: 'Kid', group: 'character', defaults: d() },
  { id: 'higher_voice', name: 'Higher voice', group: 'character', defaults: d() },
  { id: 'deeper_voice', name: 'Deeper voice', group: 'character', defaults: d() },
  { id: 'zombie', name: 'Zombie', group: 'character', defaults: d(0.29) },
  { id: 'robot', name: 'Robot', group: 'machine', defaults: d() },
  { id: 'alien', name: 'Alien', group: 'machine', defaults: d(0.21) },
  { id: 'cyborg', name: 'Cyborg', group: 'machine', defaults: d(0.17) },
  { id: '8bit', name: '8-bit', group: 'machine', defaults: d() },
  { id: 'cave', name: 'Cave', group: 'places', defaults: d(0.5) },
  { id: 'cathedral', name: 'Cathedral', group: 'places', defaults: d(0.43) },
  { id: 'stadium', name: 'Stadium', group: 'places', defaults: d(0.5) },
  { id: 'bathroom', name: 'Bathroom', group: 'places', defaults: d(0.64) },
  { id: 'canyon_echo', name: 'Canyon echo', group: 'places', defaults: d(0.21) },
  { id: 'old_phone', name: 'Old phone', group: 'devices', defaults: d() },
  { id: 'walkie_talkie', name: 'Walkie-talkie', group: 'devices', defaults: d() },
  { id: 'megaphone', name: 'Megaphone', group: 'devices', defaults: d(0.17) },
  { id: 'gramophone', name: 'Gramophone', group: 'devices', defaults: d() },
  { id: 'underwater', name: 'Underwater', group: 'weird', defaults: d(0.43) },
  { id: 'reverse', name: 'Reverse', group: 'weird', defaults: d(0.21) },
  { id: 'ghost', name: 'Ghost', group: 'weird', defaults: d(0.43) },
  { id: 'choir', name: 'Choir', group: 'weird', defaults: d(0.43) },
  { id: 'wobble', name: 'Wobble', group: 'weird', defaults: d() },
];

export const GROUP_NAMES: Record<EffectGroup, string> = {
  character: 'Character',
  machine: 'Machine',
  places: 'Places',
  devices: 'Devices',
  weird: 'Weird',
};

export const AMBIENCES: readonly { id: AmbienceId; name: string; defaultLevel: number }[] = [
  { id: 'none', name: 'None', defaultLevel: 0 },
  { id: 'rain', name: 'Rain', defaultLevel: 0.15 },
  { id: 'wind', name: 'Wind', defaultLevel: 0.2 },
  { id: 'ocean', name: 'Ocean', defaultLevel: 0.2 },
  { id: 'space', name: 'Space', defaultLevel: 0.2 },
  { id: 'fan', name: 'Fan', defaultLevel: 0.2 },
  { id: 'radio_static', name: 'Radio static', defaultLevel: 0.15 },
];

export function effectInfo(id: EffectId): EffectInfo {
  const e = EFFECTS.find((x) => x.id === id);
  if (!e) throw new Error(`unknown effect ${id}`);
  return e;
}
