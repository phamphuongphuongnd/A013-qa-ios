/**
 * Voice settings as data: canonical form (what is stored and compared), the duplicate-save hash, parsing a stored value
 * back, labels and default names (product.md §3.1, §3.4). Pure — no database, no engine.
 */
import { AMBIENCE_IDS, EFFECT_IDS, type AmbienceId, type EffectId, type EffectParams, type Layer, type VoiceSettings } from '../engine/types';
import { AMBIENCES, effectInfo } from './effects';

/** Clip names: 1–40 characters (product.md §3.2, S-06). */
export const MAX_NAME_CHARS = 40;
/** Background volume when none was picked yet (REPORT-dsp §Tiếng nền). */
export const DEFAULT_AMBIENCE_LEVEL = 0.2;

/** Characters as people count them (an emoji is one). */
export const charCount = (s: string) => [...s].length;
/** Trimmed, NFC (the same text typed on two keyboards compares equal). */
export const cleanName = (name: string) => name.normalize('NFC').trim();

/** At most `max` characters, ending in "…" when cut. */
export function clip(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  return `${chars.slice(0, Math.max(0, max - 1)).join('').trimEnd()}…`;
}

const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, n));
};
/** Slider steps are coarser than this; rounding makes 1.0000001 and 1 the same saved voice. */
const round = (v: number, step: number) => Math.round(v / step) * step;
const r3 = (v: number) => Number(v.toFixed(3));

export function normalizeParams(p: Partial<EffectParams> | undefined): EffectParams {
  return {
    pitch: r3(round(clamp(p?.pitch, -12, 12, 0), 0.01)),
    speed: r3(round(clamp(p?.speed, 0.5, 2, 1), 0.001)),
    echo: r3(round(clamp(p?.echo, 0, 1, 0), 0.001)),
    volume: r3(round(clamp(p?.volume, 0, 2, 1), 0.001)),
  };
}

const isEffect = (v: unknown): v is EffectId => (EFFECT_IDS as readonly unknown[]).includes(v);
const isAmbience = (v: unknown): v is AmbienceId => (AMBIENCE_IDS as readonly unknown[]).includes(v);

/**
 * The stored / compared form: known voices only (at most 2), params clamped + rounded, a Reverse layered on a Reverse
 * dropped (product.md §3.4), background level 0 when there is no background (it changes nothing then).
 */
export function canonicalSettings(s: VoiceSettings): VoiceSettings {
  const layers: Layer[] = [];
  for (const l of (s.layers as Layer[]).slice(0, 2)) {
    if (!l || !isEffect(l.effect)) continue;
    if (l.effect === 'reverse' && layers.some((x) => x.effect === 'reverse')) continue;
    layers.push({ effect: l.effect, params: normalizeParams(l.params) });
  }
  const ambience = isAmbience(s.ambience) ? s.ambience : 'none';
  const ambienceLevel = ambience === 'none' ? 0 : r3(round(clamp(s.ambienceLevel, 0, 1, DEFAULT_AMBIENCE_LEVEL), 0.001));
  return { layers: layers as VoiceSettings['layers'], ambience, ambienceLevel };
}

/** Canonical JSON with a fixed key order (what `settings_json` holds). */
export function settingsJson(s: VoiceSettings): string {
  const c = canonicalSettings(s);
  return JSON.stringify({
    layers: c.layers.map((l) => ({
      effect: l.effect,
      params: { pitch: l.params.pitch, speed: l.params.speed, echo: l.params.echo, volume: l.params.volume },
    })),
    ambience: c.ambience,
    ambienceLevel: c.ambienceLevel,
  });
}

/** cyrb53 — 53-bit string hash (public domain, bryc), as 14 hex digits. */
function cyrb53(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** "Same settings already saved for this original" key (`settings_hash`). */
export const settingsHash = (s: VoiceSettings): string => cyrb53(settingsJson(s));

/** A stored value back; null when it is not readable as settings (a row can never break a screen). */
export function parseSettings(json: string | null | undefined): VoiceSettings | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as Partial<VoiceSettings> | null;
    if (!v || typeof v !== 'object' || !Array.isArray(v.layers)) return null;
    return canonicalSettings(v as VoiceSettings);
  } catch {
    return null;
  }
}

/** Studio's starting point: the original, or one voice at its default slider values. */
export function defaultSettings(effect?: EffectId): VoiceSettings {
  return {
    layers: effect ? [{ effect, params: { ...effectInfo(effect).defaults } }] : [],
    ambience: 'none',
    ambienceLevel: DEFAULT_AMBIENCE_LEVEL,
  };
}

/** "Robot + Cave" · "Chipmunk + Rain" · "Original" (the voices, then the background — S-11 row, S-07 chips). */
export function voiceLabel(s: VoiceSettings | null): string {
  if (!s) return 'Original';
  const parts = (s.layers as Layer[]).map((l) => effectInfo(l.effect).name);
  if (s.ambience !== 'none') parts.push(AMBIENCES.find((a) => a.id === s.ambience)?.name ?? s.ambience);
  return parts.length ? parts.join(' + ') : 'Original';
}

/**
 * "<original> · <Voice 1>[ + <Voice 2>]" (+ the background, as in product.md §8 "Birthday song · Chipmunk + Rain"),
 * within 40 characters: the original's name is shortened first ("A very long … · Robot").
 */
export function defaultVoiceName(sourceName: string, s: VoiceSettings): string {
  const suffix = ` · ${voiceLabel(s)}`;
  const base = cleanName(sourceName) || 'Clip';
  const room = MAX_NAME_CHARS - charCount(suffix);
  if (room < 4) return clip(`${base}${suffix}`, MAX_NAME_CHARS);
  return `${clip(base, room)}${suffix}`;
}

/** A name the user typed: trimmed, at most 40 characters; null when empty. */
export function validName(name: string): string | null {
  const n = cleanName(name);
  if (!n) return null;
  return [...n].slice(0, MAX_NAME_CHARS).join('');
}
