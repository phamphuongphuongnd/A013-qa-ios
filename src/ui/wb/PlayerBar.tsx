import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { useTheme } from '@/theme';

import { FocusOutline } from '../Button';
import { Txt } from '../Txt';
import { WB_WORDS, clock } from './a11y';
import { WbIcon } from './icons';
import { Spin } from './motion';

/** Waveform bars (mockup `.wv`): 3 dp wide, 2 dp apart, round ends, symmetric round the middle line. */
export const BAR_W = 3;
export const BAR_STEP = 5;
const MIN_BAR = 3.4;

/** How many bars fit in `width` dp. Pure. */
export const barCount = (width: number): number => Math.max(0, Math.floor((width + BAR_STEP - BAR_W) / BAR_STEP));

/** `peaks` (0–1, any length) → `n` bars: the loudest peak of each slice, so a short click still shows. Pure. */
export function resamplePeaks(peaks: readonly number[], n: number): number[] {
  if (n <= 0) return [];
  if (!peaks.length) return Array.from({ length: n }, () => 0);
  return Array.from({ length: n }, (_, i) => {
    const a = Math.floor((i * peaks.length) / n);
    const b = Math.max(a + 1, Math.floor(((i + 1) * peaks.length) / n));
    let m = 0;
    for (let k = a; k < b && k < peaks.length; k++) m = Math.max(m, peaks[k] ?? 0);
    return Math.min(1, Math.max(0, m));
  });
}

/**
 * Static waveform of a whole clip: bars up to `played` (0–1) in `accent`, the rest `ink3`, bars past `built` (0–1) `ink3`
 * at 45 % (not built yet). `head`: the 2 dp `ink` line at `played`. Decorative for screen readers (§5.2).
 */
export function Waveform({ peaks, played, built = 1, head, height = 48, width }: { peaks: readonly number[]; played: number; built?: number; head?: boolean; height?: number; width: number }) {
  const { colors } = useTheme();
  const n = barCount(width);
  const bars = resamplePeaks(peaks, n);
  const room = height - 4;
  return (
    <Svg width={width} height={height} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" focusable={false}>
      {bars.map((p, i) => {
        const h = MIN_BAR + p * (room - MIN_BAR);
        const at = (i + 0.5) / Math.max(1, n);
        const fill = at <= played ? colors.accent : colors.ink3;
        return <Rect key={i} x={i * BAR_STEP} y={(height - h) / 2} width={BAR_W} height={h} rx={1.5} fill={fill} opacity={at > built ? 0.45 : 1} />;
      })}
      {head ? <Rect x={Math.min(width - 2, Math.max(0, played * width - 1))} y={0} width={2} height={height} rx={1} fill={colors.ink} /> : null}
    </Svg>
  );
}

/** The round play / pause button (mockup `.pb`, 56 dp, `inverse`). `busy`: a spinner while the voice is being built. */
export function PlayButton({ playing, busy, onPress, size = 56, tone = 'inverse', testID }: { playing: boolean; busy?: boolean; onPress: () => void; size?: number; tone?: 'inverse' | 'soft'; testID?: string }) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const bg = tone === 'inverse' ? colors.inverse : colors.surface2;
  const fg = tone === 'inverse' ? colors.onInverse : colors.ink;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      accessibilityRole="button"
      accessibilityLabel={playing ? WB_WORDS.pause : WB_WORDS.play}
      accessibilityState={{ busy: !!busy }}
      style={({ pressed }) => [{ width: size, height: size, borderRadius: size / 2 }, styles.center, { opacity: pressed ? 0.8 : 1 }]}
    >
      <View style={[StyleSheet.absoluteFill, { borderRadius: size / 2, backgroundColor: bg }]} />
      {busy ? <Spin size={26} color={fg} stroke={3} /> : <WbIcon name={playing ? 'pause' : 'play'} size={24} color={fg} solid />}
      {focused ? <FocusOutline radius={size / 2} /> : null}
    </Pressable>
  );
}

export interface PlayerBarProps {
  /** Loudness of the whole clip, 0–1, any number of points (engine `peaks`). */
  peaks: readonly number[];
  /** Seconds. */
  duration: number;
  /** Seconds played. */
  position: number;
  playing: boolean;
  /** The voice is being built: spinner in the button. */
  busy?: boolean;
  /** Seconds built so far on a long clip ("vạch đã dựng"); the rest of the wave is drawn faded. Leave out when all is built. */
  built?: number;
  onToggle: () => void;
  /** Drag (or tap) on the wave: the second to play from, once the finger lifts. */
  onSeek?: (seconds: number) => void;
  /** Wave height (48; the Clip screen's big player can take more). */
  waveHeight?: number;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Player (mockup `.player`, product.md §5.0): play / pause 56 dp, the clip's static waveform you can drag to seek, the
 * time "0:03" left and "0:08" right under it. While dragging the head follows the finger; the seek happens on release.
 */
export function PlayerBar({ peaks, duration, position, playing, busy, built, onToggle, onSeek, waveHeight = 48, testID, style }: PlayerBarProps) {
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const box = useRef<ComponentRef<typeof View>>(null);
  const start = useRef(0);
  const dur = duration > 0 ? duration : 0;
  const frac = (s: number) => (dur ? Math.min(1, Math.max(0, s / dur)) : 0);
  const shown = drag ?? frac(position);
  const at = (e: GestureResponderEvent) => (width ? Math.min(1, Math.max(0, (e.nativeEvent.pageX - start.current) / width)) : 0);
  const seekable = !!onSeek && dur > 0;
  return (
    <View testID={testID} style={[styles.player, style]}>
      <PlayButton playing={playing} busy={busy} onPress={onToggle} testID={testID ? `${testID}-play` : undefined} />
      <View style={styles.grow}>
        <View
          ref={box}
          collapsable={false}
          onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}
          style={{ height: waveHeight }}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          onStartShouldSetResponder={() => seekable}
          onMoveShouldSetResponder={() => seekable}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(e) => {
            const x = e.nativeEvent.pageX;
            box.current?.measureInWindow((left) => {
              start.current = left;
              setDrag(Math.min(1, Math.max(0, (x - left) / (width || 1))));
            });
          }}
          onResponderMove={(e) => setDrag(at(e))}
          onResponderRelease={(e) => {
            const f = at(e);
            setDrag(null);
            onSeek?.(f * dur);
          }}
          onResponderTerminate={() => setDrag(null)}
        >
          {width ? <Waveform peaks={peaks} played={shown} built={built == null ? 1 : frac(built)} head={drag != null || playing || position > 0} height={waveHeight} width={width} /> : null}
        </View>
        <View style={styles.time}>
          <Txt variant="label">{clock((drag ?? frac(position)) * dur)}</Txt>
          <Txt variant="caption" color="ink2">
            {clock(dur)}
          </Txt>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  player: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16 },
  center: { alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0 },
  time: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, gap: 8 },
});
