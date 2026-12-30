import { useState } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import type { EffectGroup, EffectId } from '@/engine/types';
import { atLeastScale, groupColors, isTabletWidth, useTheme } from '@/theme';

import { FocusOutline } from '../Button';
import { haptics } from '../haptics';
import { Txt } from '../Txt';
import { voiceTileLabel } from './a11y';
import { VoiceIcon, WbIcon } from './icons';
import { Eq, Spin } from './motion';

/** What a tile is doing (product.md §5.0): `loading` = the voice is being built, `playing` = heard now, `failed` = building it failed. */
export type TileState = 'idle' | 'loading' | 'playing' | 'failed';

export interface EffectTileProps {
  /** An entry of EFFECTS (src/domain/effects.ts): id, English name, group. */
  effect: { id: EffectId; name: string; group: EffectGroup };
  selected?: boolean;
  state?: TileState;
  favorite?: boolean;
  onPress?: () => void;
  /** Press and hold: "Add to favorites" / "Remove from favorites" menu. */
  onLongPress?: () => void;
  /** Grid locked while saving (mockup `.dim`, 40 %). */
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Voice tile (mockup `.tile`, product.md §5.0): the voice's icon over its name, 96 dp high (it grows with the text). Six
 * looks — plain · selected (2 dp group border + `-soft` ground) · loading (spinner round the icon) · playing (three dancing
 * bars under the name) · favourite (star top right) · failed (red dot top left) — they combine. Read as
 * "Robot voice, selected, playing".
 */
export function EffectTile({ effect, selected = false, state = 'idle', favorite = false, onPress, onLongPress, disabled, testID, style }: EffectTileProps) {
  const { colors, radius, size } = useTheme();
  const g = groupColors(colors, effect.group);
  const [focused, setFocused] = useState(false);
  const loading = state === 'loading';
  const playing = state === 'playing';
  const iconSize = loading ? 28 : playing ? 34 : 36;
  // The name's room (tile width − 2 × 4 padding): its longest word must fit on one line at the size it grows to.
  const [room, setRoom] = useState(0);
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onLongPress={
        onLongPress
          ? () => {
              haptics.tick();
              onLongPress();
            }
          : undefined
      }
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      accessibilityRole="button"
      accessibilityLabel={voiceTileLabel(effect.name, { selected, playing, favorite, failed: state === 'failed' })}
      accessibilityState={{ selected, busy: loading, disabled: !!disabled }}
      accessibilityActions={onLongPress ? [{ name: 'longpress' }] : undefined}
      onAccessibilityAction={onLongPress ? (e) => e.nativeEvent.actionName === 'longpress' && onLongPress() : undefined}
      onLayout={(e) => setRoom(Math.max(0, e.nativeEvent.layout.width - 8))}
      style={({ pressed }) => [styles.frame, { minHeight: size.tileH, borderRadius: radius.md, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 }, style]}
    >
      {/* Grounds as children that mount with the state: Android drops round corners of a view that gets a ground later. */}
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius.md, backgroundColor: colors.surface }]} />
      {selected ? <View style={[StyleSheet.absoluteFill, { borderRadius: radius.md, backgroundColor: g.soft, borderWidth: 2, borderColor: g.fg }]} /> : null}
      {favorite ? (
        <View style={styles.fav}>
          <WbIcon name="star" size={13} color={g.fg} solid />
        </View>
      ) : null}
      {state === 'failed' ? <View style={[styles.err, { backgroundColor: colors.error }]} /> : null}
      <View style={[styles.body, playing && styles.bodyPlaying]}>
        <View style={{ width: iconSize, height: iconSize }}>
          <VoiceIcon id={effect.id} size={iconSize} color={g.fg} />
          {loading ? (
            <View style={styles.spin} pointerEvents="none">
              <Spin size={42} color={g.fg} stroke={2} />
            </View>
          ) : null}
        </View>
        <Txt variant="label" align="center" style={styles.name} maxFontSizeMultiplier={nameMaxScale(effect.name, room)}>
          {breakableName(effect.name)}
        </Txt>
        {playing ? <Eq color={g.fg} /> : null}
      </View>
      {focused ? <FocusOutline radius={radius.md} /> : null}
    </Pressable>
  );
}

/** Width of one character of t-label (Figtree SemiBold 13), on the wide side so a word never ends up a hair too wide. */
const LABEL_CHAR = 13 * 0.66;

/**
 * How far a voice name may grow (U2: at 200 % "Chipmunk" broke as "Chipmun-k" in a 3-column tile): up to 200 %, but never
 * past the size where its longest word (split at spaces, and after a hyphen — which stays on the first line) still
 * fits `room` dp. Not below 100 %. `room` 0 (not measured yet) = 200 %. Pure.
 */
export function nameMaxScale(name: string, room: number): number {
  if (room <= 0) return 2;
  const longest = Math.max(1, ...name.split(/\s+/).flatMap((w) => w.split(/(?<=-)/)).map((w) => w.length));
  return Math.max(1, Math.min(2, Math.floor((room / (longest * LABEL_CHAR)) * 100) / 100));
}

/**
 * The name as drawn: a zero-width space after each hyphen, so Android breaks "Walkie-talkie" as "Walkie-" / "talkie"
 * (it broke "Walkie-tal" / "kie" on 320 dp at 130 %, the B-004 family). Screen readers get the plain name (the tile's label).
 */
export function breakableName(name: string): string {
  return name.replace(/-(?=\S)/g, '-\u200B');
}

/**
 * Columns of the voice grid (product.md §5.2): 3 on a phone (tiles ≥ 88 dp down to 320 dp), 2 from 130 % text (a ~100 dp
 * tile would break "Megaphone" inside the word), 5 on the tablet's split Studio (`room` = the grid's own width).
 */
export function voiceColumns(room: number, fontScale: number): number {
  if (atLeastScale(fontScale, 1.3)) return isTabletWidth(room) ? 3 : 2;
  return isTabletWidth(room) ? 5 : 3;
}

const styles = StyleSheet.create({
  frame: { flex: 1, minWidth: 0, justifyContent: 'center' },
  body: { alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 4, paddingVertical: 12 },
  bodyPlaying: { gap: 5 },
  // Mockup: the spinner sits 7 dp round the 28 dp icon.
  spin: { position: 'absolute', left: -7, top: -7 },
  name: { alignSelf: 'stretch' },
  fav: { position: 'absolute', right: 9, top: 9 },
  err: { position: 'absolute', left: 10, top: 10, width: 9, height: 9, borderRadius: 5 },
});
