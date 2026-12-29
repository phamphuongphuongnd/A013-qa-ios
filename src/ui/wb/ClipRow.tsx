import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { atLeastScale, useTheme } from '@/theme';

import { haptics } from '../haptics';
import { TOUCH_MIN } from '../touch';
import { Txt } from '../Txt';
import { WB_WORDS } from './a11y';
import { WbIcon } from './icons';

export interface ClipRowProps {
  /** "Recording 12 · Robot + Cave". */
  title: string;
  /** "Robot + Cave · 0:08 · Dec 28" / "Original · 0:08 · Dec 28". */
  subtitle: string;
  /** A film icon after the subtitle. */
  hasVideo?: boolean;
  /** Played right here: ground `surface2`, pause in an `inverse` disc, a thin `accent` bar at the bottom. */
  playing?: boolean;
  /** 0–1 of the clip played (the bar under a playing row). */
  progress?: number;
  /** Multi-select mode (S-11 "3 selected"): the disc becomes a ring / a ticked disc, no "⋯". */
  selecting?: boolean;
  selected?: boolean;
  onPlay?: () => void;
  /** Open the clip (S-07), or toggle it in multi-select. */
  onPress: () => void;
  /** Press and hold: start multi-select. */
  onLongPress?: () => void;
  /** "⋯": Rename, Share, Change voice, Delete. */
  onMore?: () => void;
  /** Hairline above (every row but the first of a card). */
  divider?: boolean;
  testID?: string;
}

/**
 * Row of My clips (mockup `.li` in a `.card`, product.md S-11): ▶ disc 40 dp (48 touch) · name + subtitle · "⋯". Long names
 * end in "…" at normal sizes and wrap from 130 % text. Sits in a `surface` card; the screen gives the rows `divider`.
 */
export function ClipRow({ title, subtitle, hasVideo, playing, progress = 0, selecting, selected, onPlay, onPress, onLongPress, onMore, divider, testID }: ClipRowProps) {
  const { colors } = useTheme();
  const big = atLeastScale(useWindowDimensions().fontScale, 1.3);
  const lit = selecting ? !!selected : !!playing;
  const open = () => {
    if (selecting) haptics.tick();
    onPress();
  };
  return (
    <View testID={testID} style={styles.row}>
      {lit ? <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.surface2 }]} /> : null}
      {divider ? <View style={[styles.hair, { backgroundColor: colors.line }]} /> : null}
      {selecting ? (
        <View style={styles.discTouch} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {selected ? (
            <View style={[styles.disc, { backgroundColor: colors.inverse }]}>
              <WbIcon name="check" size={20} color={colors.onInverse} />
            </View>
          ) : (
            <View style={[styles.ring, { borderColor: colors.ink2 }]} />
          )}
        </View>
      ) : (
        <Pressable
          onPress={onPlay}
          accessibilityRole="button"
          accessibilityLabel={`${playing ? WB_WORDS.pause : WB_WORDS.play}, ${title}`}
          style={({ pressed }) => [styles.discTouch, { opacity: pressed ? 0.7 : 1 }]}
        >
          <View style={[styles.disc, { backgroundColor: playing ? colors.inverse : colors.surface2 }]}>
            <WbIcon name={playing ? 'pause' : 'play'} size={16} color={playing ? colors.onInverse : colors.ink} solid />
          </View>
        </Pressable>
      )}
      <Pressable
        onPress={open}
        onLongPress={
          onLongPress && !selecting
            ? () => {
                haptics.tick();
                onLongPress();
              }
            : undefined
        }
        accessibilityRole={selecting ? 'checkbox' : 'button'}
        accessibilityState={selecting ? { checked: !!selected } : undefined}
        accessibilityLabel={`${title}, ${subtitle}`}
        accessibilityActions={onLongPress && !selecting ? [{ name: 'longpress' }] : undefined}
        onAccessibilityAction={onLongPress && !selecting ? (e) => e.nativeEvent.actionName === 'longpress' && onLongPress() : undefined}
        style={styles.texts}
      >
        <Txt variant="strong" numberOfLines={big ? undefined : 1}>
          {title}
        </Txt>
        <View style={styles.sub}>
          <Txt variant="caption" color="ink2" numberOfLines={big ? undefined : 1} style={styles.shrink}>
            {subtitle}
          </Txt>
          {hasVideo ? <WbIcon name="film" size={16} color={colors.ink2} /> : null}
        </View>
      </Pressable>
      {selecting || !onMore ? (
        <View style={styles.end} />
      ) : (
        <Pressable onPress={onMore} accessibilityRole="button" accessibilityLabel={`${WB_WORDS.more}, ${title}`} style={({ pressed }) => [styles.more, pressed && { backgroundColor: colors.surface2 }]}>
          <WbIcon name="ellipsisVertical" size={20} color={colors.ink2} />
        </Pressable>
      )}
      {playing && !selecting ? <View style={[styles.progress, { width: `${Math.min(1, Math.max(0, progress)) * 100}%`, backgroundColor: colors.accent }]} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', paddingLeft: 6, gap: 4 },
  hair: { position: 'absolute', top: 0, right: 0, left: 58, height: 1 },
  discTouch: { width: TOUCH_MIN, height: TOUCH_MIN, alignItems: 'center', justifyContent: 'center' },
  disc: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  ring: { width: 24, height: 24, borderRadius: 12, borderWidth: 2 },
  texts: { flex: 1, minWidth: 0, minHeight: 64, justifyContent: 'center', paddingVertical: 8 },
  sub: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  shrink: { flexShrink: 1 },
  more: { width: TOUCH_MIN, height: TOUCH_MIN, borderRadius: TOUCH_MIN / 2, alignItems: 'center', justifyContent: 'center' },
  end: { width: 12 },
  progress: { position: 'absolute', left: 0, bottom: 0, height: 3, borderTopRightRadius: 2, borderBottomRightRadius: 2 },
});
