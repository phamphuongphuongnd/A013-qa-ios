import { memo } from 'react';
import Svg, { G, Path } from 'react-native-svg';

import type { AmbienceId, EffectGroup, EffectId } from '@/engine/types';
import { groupColors, useTheme } from '@/theme';

import type { IconPart } from './iconParts';
import { LUCIDE } from './lucide.gen';
import { BACKGROUND_DRAWINGS, VOICE_DRAWINGS } from './voiceIcons.gen';

/** A generated drawing in `color`: strokes 2 px round, soft parts at 20 %, dots solid. Decorative (the control around it is labelled). */
const Drawing = memo(function Drawing({ parts, grid, size, color, solid }: { parts: readonly IconPart[]; grid: number; size: number; color: string; solid?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${grid} ${grid}`} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" focusable={false}>
      {parts.map((p, i) => {
        // Keyed by drawing + index: a Path that loses its `fill` is painted black by react-native-svg (A002, API 37).
        const path =
          p.p === 's' ? (
            <Path key={`${i}${p.d.length}${solid ? "s" : ""}`} d={p.d} fill={solid ? color : 'none'} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <Path key={`${i}${p.d.length}`} d={p.d} fill={color} fillOpacity={p.p === 'f' ? 0.2 : 1} stroke="none" />
          );
        return p.t ? (
          <G key={`g${i}`} transform={p.t}>
            {path}
          </G>
        ) : (
          path
        );
      })}
    </Svg>
  );
});

// ---------------------------------------------------------------- Lucide (navigation, actions)

export type WbIconName = keyof typeof LUCIDE;
export const WB_ICON_NAMES = Object.keys(LUCIDE) as WbIconName[];

/**
 * The mockup's own Lucide icons (24 grid, stroke 2): `mic`, `play`, `pause`, `ellipsisVertical`, `star`, `film`, `slidersHorizontal`,
 * `layers`, `waves`, `share2`… `solid` fills the shape too (play, pause, star of a favourite). 24 default, 20 in rows, 16 small.
 */
export function WbIcon({ name, size = 24, color, solid }: { name: WbIconName; size?: number; color: string; solid?: boolean }) {
  return <Drawing parts={LUCIDE[name]} grid={24} size={size} color={color} solid={solid} />;
}

// ---------------------------------------------------------------- voices, backgrounds

/** Mockup file name of each voice (design/design-system/icons/voices). */
const VOICE_FILE = {
  chipmunk: 'chipmunk',
  giant: 'giant',
  monster: 'monster',
  kid: 'kid',
  higher_voice: 'higher-voice',
  deeper_voice: 'deeper-voice',
  zombie: 'zombie',
  robot: 'robot',
  alien: 'alien',
  cyborg: 'cyborg',
  '8bit': '8-bit',
  cave: 'cave',
  cathedral: 'cathedral',
  stadium: 'stadium',
  bathroom: 'bathroom',
  canyon_echo: 'canyon-echo',
  old_phone: 'old-phone',
  walkie_talkie: 'walkie-talkie',
  megaphone: 'megaphone',
  gramophone: 'gramophone',
  underwater: 'underwater',
  reverse: 'reverse',
  ghost: 'ghost',
  choir: 'choir',
  wobble: 'wobble',
} as const satisfies Record<EffectId, keyof typeof VOICE_DRAWINGS>;

/** The voice's group (product.md §9.6; also in src/domain/effects.ts, kept here so an icon needs no catalogue). */
const VOICE_GROUP: Record<EffectId, EffectGroup> = {
  chipmunk: 'character',
  giant: 'character',
  monster: 'character',
  kid: 'character',
  higher_voice: 'character',
  deeper_voice: 'character',
  zombie: 'character',
  robot: 'machine',
  alien: 'machine',
  cyborg: 'machine',
  '8bit': 'machine',
  cave: 'places',
  cathedral: 'places',
  stadium: 'places',
  bathroom: 'places',
  canyon_echo: 'places',
  old_phone: 'devices',
  walkie_talkie: 'devices',
  megaphone: 'devices',
  gramophone: 'devices',
  underwater: 'weird',
  reverse: 'weird',
  ghost: 'weird',
  choir: 'weird',
  wobble: 'weird',
};
export const voiceGroup = (id: EffectId): EffectGroup => VOICE_GROUP[id];

const AMBIENCE_FILE = {
  none: 'none',
  rain: 'rain',
  wind: 'wind',
  ocean: 'ocean',
  space: 'space',
  fan: 'fan',
  radio_static: 'radio-static',
} as const satisfies Record<AmbienceId, keyof typeof BACKGROUND_DRAWINGS>;

/**
 * A voice's own icon (32 grid, currentColor + a 20 % soft part), in its group colour unless `color` is given (on an
 * `inverse` chip: `colors.onInverse`). 36 in a tile, 20 in a chip, 18 in a tag.
 */
export function VoiceIcon({ id, size = 32, color }: { id: EffectId; size?: number; color?: string }) {
  const { colors } = useTheme();
  return <Drawing parts={VOICE_DRAWINGS[VOICE_FILE[id]]} grid={32} size={size} color={color ?? groupColors(colors, VOICE_GROUP[id]).fg} />;
}

/** A background sound's icon (32 grid), `ink` unless `color` is given. */
export function AmbienceIcon({ id, size = 32, color }: { id: AmbienceId; size?: number; color?: string }) {
  const { colors } = useTheme();
  return <Drawing parts={BACKGROUND_DRAWINGS[AMBIENCE_FILE[id]]} grid={32} size={size} color={color ?? colors.ink} />;
}
