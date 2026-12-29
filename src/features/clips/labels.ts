/**
 * Names of the fixed choices, written out key by key (src/i18n/__tests__/keys.test.ts finds every key in the code; a key
 * built from a variable would need its own list there).
 */
import type { ClipFilter, ClipSort } from '@/data/clips';
import type { SoundKind } from '@/engine/audioIO';
import type { VideoPalette, VideoStyle } from '@/engine/video';
import { t } from '@/i18n';

export const FILTER_LABEL: Record<ClipFilter, () => string> = {
  all: () => t('clips:s11.filter.all'),
  originals: () => t('clips:s11.filter.originals'),
  voices: () => t('clips:s11.filter.voices'),
  with_video: () => t('clips:s11.filter.with_video'),
};

export const SORT_LABEL: Record<ClipSort, () => string> = {
  newest: () => t('clips:s11.sortBy.newest'),
  oldest: () => t('clips:s11.sortBy.oldest'),
  name: () => t('clips:s11.sortBy.name'),
  longest: () => t('clips:s11.sortBy.longest'),
};

export const SOUND_LABEL: Record<SoundKind, () => string> = {
  ringtone: () => t('clips:s09.ringtone'),
  notification: () => t('clips:s09.notification'),
  alarm: () => t('clips:s09.alarm'),
};

export const STYLE_LABEL: Record<VideoStyle, () => string> = {
  bars: () => t('clips:s08.styles.bars'),
  line: () => t('clips:s08.styles.line'),
  circle: () => t('clips:s08.styles.circle'),
  blob: () => t('clips:s08.styles.blob'),
};

export const PALETTE_LABEL: Record<VideoPalette, () => string> = {
  sunset: () => t('clips:s08.palettes.sunset'),
  ocean: () => t('clips:s08.palettes.ocean'),
  neon: () => t('clips:s08.palettes.neon'),
  mono: () => t('clips:s08.palettes.mono'),
  candy: () => t('clips:s08.palettes.candy'),
  forest: () => t('clips:s08.palettes.forest'),
};
