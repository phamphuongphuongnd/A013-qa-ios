/**
 * Pure rules of the Studio (product.md §3.4): what a tap on a voice, a layer, a background or a slider does to the
 * settings, the default voice name and the slider labels. No React, no engine — tested on its own.
 */
import type { AmbienceId, EffectId, EffectParams, Layer, VoiceSettings } from '@/engine/types';
import { AMBIENCES, effectInfo } from '@/domain/effects';

/** Ambience level when nothing was chosen yet (REPORT-dsp §Tiếng nền). */
export const DEFAULT_AMBIENCE_LEVEL = 0.2;
export const EMPTY_SETTINGS: VoiceSettings = { layers: [], ambience: 'none', ambienceLevel: DEFAULT_AMBIENCE_LEVEL };
/** product.md S-06: names are at most 40 characters. */
export const NAME_MAX = 40;

export const layerOf = (effect: EffectId): Layer => ({ effect, params: { ...effectInfo(effect).defaults } });

/** Voice 1 of the settings, or null when the original is chosen. */
export const voice1 = (s: VoiceSettings): Layer | null => s.layers[0] ?? null;
export const voice2 = (s: VoiceSettings): Layer | null => s.layers[1] ?? null;

/**
 * A tap on a voice in the grid: it becomes voice 1 with its own defaults; a second layer stays, unless both would be
 * Reverse (product.md §3.4) — then the layer goes.
 */
export function chooseVoice(s: VoiceSettings, effect: EffectId): VoiceSettings {
  const first = layerOf(effect);
  const second = voice2(s);
  const layers: VoiceSettings['layers'] = second && !(effect === 'reverse' && second.effect === 'reverse') ? [first, second] : [first];
  return { ...s, layers };
}

/** "Original": no voice; the background stays. */
export const chooseOriginal = (s: VoiceSettings): VoiceSettings => ({ ...s, layers: [] });

export type LayerResult = { ok: true; settings: VoiceSettings } | { ok: false; reason: 'no_voice' | 'reverse_twice' };

/** Layer sheet: the second voice, applied after voice 1. */
export function chooseLayer2(s: VoiceSettings, effect: EffectId): LayerResult {
  const first = voice1(s);
  if (!first) return { ok: false, reason: 'no_voice' };
  if (effect === 'reverse' && first.effect === 'reverse') return { ok: false, reason: 'reverse_twice' };
  return { ok: true, settings: { ...s, layers: [first, layerOf(effect)] } };
}

export function removeLayer2(s: VoiceSettings): VoiceSettings {
  const first = voice1(s);
  return { ...s, layers: first ? [first] : [] };
}

/** Slider values of layer `index` (0 or 1). Unknown layer → unchanged. */
export function setParams(s: VoiceSettings, index: 0 | 1, params: EffectParams): VoiceSettings {
  const layer = s.layers[index];
  if (!layer) return s;
  const layers = s.layers.map((l, i) => (i === index ? { ...l, params: { ...params } } : l)) as VoiceSettings['layers'];
  return { ...s, layers };
}

/** "Reset" → the voice's own defaults. */
export function resetParams(s: VoiceSettings, index: 0 | 1): VoiceSettings {
  const layer = s.layers[index];
  return layer ? setParams(s, index, effectInfo(layer.effect).defaults) : s;
}

/** A new background starts at its own level (Rain and Radio static are quieter); the same one keeps the level. */
export function setAmbience(s: VoiceSettings, ambience: AmbienceId): VoiceSettings {
  if (ambience === s.ambience) return s;
  const level = AMBIENCES.find((a) => a.id === ambience)?.defaultLevel || DEFAULT_AMBIENCE_LEVEL;
  return { ...s, ambience, ambienceLevel: ambience === 'none' ? s.ambienceLevel : level };
}

export const setAmbienceLevel = (s: VoiceSettings, level: number): VoiceSettings => ({ ...s, ambienceLevel: clamp(level, 0, 1) });

/** Something to save: a voice or a background. The plain original is already in the library. */
export const hasChanges = (s: VoiceSettings): boolean => s.layers.length > 0 || s.ambience !== 'none';

/** What the preview plays: null = the original as it is. */
export const previewSettings = (s: VoiceSettings): VoiceSettings | null => (hasChanges(s) ? s : null);

/** What the Studio remembers per original when left unsaved (product.md §3.4). */
export const draftOf = (s: VoiceSettings): VoiceSettings | null => (hasChanges(s) ? s : null);

/** The tile the preview belongs to. */
export const previewKey = (s: VoiceSettings): EffectId | 'original' => voice1(s)?.effect ?? 'original';

/**
 * product.md §3.4: "<original> · <Voice 1>[ + <Voice 2>]" (+ the background, as in the §8 sample "Birthday song ·
 * Chipmunk + Rain"), cut to NAME_MAX.
 */
export function defaultVoiceName(originalName: string, s: VoiceSettings): string {
  const parts = s.layers.map((l) => effectInfo(l.effect).name);
  if (s.ambience !== 'none') parts.push(AMBIENCES.find((a) => a.id === s.ambience)?.name ?? s.ambience);
  const full = parts.length ? `${originalName} · ${parts.join(' + ')}` : originalName;
  return cut(full, NAME_MAX);
}

/** Cuts by characters people see (an emoji is one), never in the middle of one; trailing spaces go. */
export function cut(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join('').trimEnd();
}

/** Output time → source time: speed changes the length (slider "Speed" of each layer multiplies). */
export function outputToSourceMs(ms: number, s: VoiceSettings | null): number {
  const speed = (s?.layers ?? []).reduce((k, l) => k * (l.params.speed || 1), 1);
  return Math.max(0, Math.round(ms * speed));
}

// ── Labels ────────────────────────────────────────────────────────────────────
/** "0:03", "2:30", "10:00". */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
/** "+3", "0", "−2" (a real minus sign, as on the mockup). */
export const formatPitch = (semitones: number): string => {
  const n = Math.round(semitones);
  return n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : '0';
};
/** "1.0×". */
export const formatSpeed = (speed: number): string => `${speed.toFixed(1)}×`;
/** 0.4 → "40%". */
export const formatPercent = (fraction: number): string => `${Math.round(fraction * 100)}%`;

export const SLIDERS = {
  pitch: { min: -12, max: 12, step: 1, a11yStep: 1, format: formatPitch },
  speed: { min: 0.5, max: 2, step: 0.1, a11yStep: 0.1, format: formatSpeed },
  echo: { min: 0, max: 1, step: 0.05, a11yStep: 0.1, format: formatPercent },
  volume: { min: 0, max: 2, step: 0.05, a11yStep: 0.1, format: formatPercent },
} as const;
export type SliderKey = keyof typeof SLIDERS;
export const SLIDER_KEYS = Object.keys(SLIDERS) as SliderKey[];

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
