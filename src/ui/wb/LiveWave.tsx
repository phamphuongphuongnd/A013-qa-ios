import { useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { useTheme } from '@/theme';

/** Live bars (mockup S-04): 5 dp wide, 3 dp apart, round ends, symmetric round the middle. */
export const LIVE_W = 5;
export const LIVE_STEP = 8;
/** Silence still shows a 7 % stub (the mockup's quiet bars: 21 of 300). */
const QUIET = 0.07;

/** How many live bars fit in `width` dp. Pure. */
export const liveBarCount = (width: number): number => Math.max(0, Math.floor((width + LIVE_STEP - LIVE_W) / LIVE_STEP));

/**
 * The microphone's loudness while recording (S-04): one bar per level, newest on the right, the oldest dropping off the
 * left. `levels` 0–1, oldest first (any length; only the last that fit are drawn). `accent`; `paused` greys it to `ink3`.
 * Decorative: the screen says "Recording" / "Paused" in words.
 */
export function LiveWave({ levels, height = 300, paused, style }: { levels: readonly number[]; height?: number; paused?: boolean; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const n = liveBarCount(width);
  const last = levels.slice(Math.max(0, levels.length - n));
  // Right-aligned: the first bars wait at the quiet stub until enough levels came in.
  const bars = [...Array.from({ length: n - last.length }, () => 0), ...last];
  const x0 = Math.max(0, (width - (n * LIVE_STEP - (LIVE_STEP - LIVE_W))) / 2);
  return (
    <View style={[{ height }, styles.box, style]} onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {width ? (
        <Svg width={width} height={height} focusable={false}>
          {bars.map((l, i) => {
            const h = Math.max(QUIET, Math.min(1, l)) * height * 0.9;
            return <Rect key={i} x={x0 + i * LIVE_STEP} y={(height - h) / 2} width={LIVE_W} height={h} rx={LIVE_W / 2} fill={paused ? colors.ink3 : colors.accent} />;
          })}
        </Svg>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: 'stretch' },
});
