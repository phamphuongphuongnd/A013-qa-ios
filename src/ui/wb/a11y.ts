/**
 * Words the kit says to screen readers (product.md §5.2). English only, like the app; kept here and not in common.json
 * because that file belongs to the coordinator (CONTRACTS.md) — move them there when it is convenient.
 */
export const WB_WORDS = {
  voice: 'voice',
  selected: 'selected',
  playing: 'playing',
  favorite: 'favorite',
  failed: 'couldn’t apply',
  play: 'Play',
  pause: 'Pause',
  record: 'Record',
  stop: 'Stop recording',
  more: 'More',
  position: 'Position',
  of: 'of',
} as const;

/**
 * Label of a voice tile: "Robot voice, selected, playing" (§5.2). A name that already ends in "voice" gets no second one
 * ("Higher voice, selected" — DOI-CHIEU b-1, the mockup's "Higher voice voice" was wrong).
 */
export function voiceTileLabel(name: string, s: { selected?: boolean; playing?: boolean; favorite?: boolean; failed?: boolean } = {}): string {
  const base = /\bvoice$/i.test(name.trim()) ? name.trim() : `${name.trim()} ${WB_WORDS.voice}`;
  return [base, s.selected && WB_WORDS.selected, s.playing && WB_WORDS.playing, s.favorite && WB_WORDS.favorite, s.failed && WB_WORDS.failed].filter(Boolean).join(', ');
}

/** 8.4 → "0:08", 754 → "12:34" (whole seconds, rounded down — the clock never shows a second not reached yet). */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
