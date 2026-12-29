import { useState } from 'react';
import { Animated, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useTheme } from '@/theme';

import { FocusOutline } from '../Button';
import { WB_WORDS } from './a11y';
import { WbIcon } from './icons';
import { useLoop, useReduceMotion } from './motion';
import { RECORD_RINGS } from './rings.gen';

const BOX = 240;

/** One wavy ring, breathing 1 → 1.045 over 2 s (mockup `@keyframes br`), each ring a little later than the one inside. */
function Ring({ d, opacity, delay, run, color }: { d: string; opacity: number; delay: number; run: boolean; color: string }) {
  const v = useLoop(run, 2000, { alternate: true, delay });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.045] }) }] }]}>
      <Svg width={BOX} height={BOX} viewBox={`0 0 ${BOX} ${BOX}`} style={styles.over} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" focusable={false}>
        <Path d={d} fill="none" stroke={color} strokeWidth={2} opacity={opacity} />
      </Svg>
    </Animated.View>
  );
}

export interface RecordButtonProps {
  /** record: the microphone (S-03) · stop: the rounded square (S-04, no rings). */
  mode?: 'record' | 'stop';
  onPress: () => void;
  /** The breathing rings (S-03, S-02). Default: on for `record`, off for `stop`. */
  rings?: boolean;
  disabled?: boolean;
  /** Default "Record" / "Stop recording". */
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * The record button (mockup `.rec` + `.rb`): a 96 dp `accent` disc, always centred; in `record` mode three wavy rings round
 * it breathe on a 2 s cycle (they stand still when the phone's animations are off). The whole thing takes 240 × 240 dp;
 * the screen may overlap its edges (the mockup pulls it 20 dp up and 22 dp down).
 */
export function RecordButton({ mode = 'record', onPress, rings, disabled, accessibilityLabel, testID, style }: RecordButtonProps) {
  const { colors, size } = useTheme();
  const still = useReduceMotion();
  const [focused, setFocused] = useState(false);
  const showRings = rings ?? mode === 'record';
  const d = size.record;
  return (
    <View style={[styles.box, !showRings && styles.bare, style]}>
      {showRings ? RECORD_RINGS.map((r, i) => <Ring key={i} d={r.d} opacity={r.opacity} delay={i * 150} run={!still && !disabled} color={colors.accent} />) : null}
      <Pressable
        testID={testID}
        onPress={onPress}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? (mode === 'stop' ? WB_WORDS.stop : WB_WORDS.record)}
        accessibilityState={{ disabled: !!disabled }}
        style={({ pressed }) => [{ width: d, height: d, borderRadius: d / 2 }, styles.center, { opacity: disabled ? 0.4 : pressed ? 0.85 : 1 }]}
      >
        <View style={[StyleSheet.absoluteFill, { borderRadius: d / 2, backgroundColor: colors.accent }]} />
        {mode === 'stop' ? <View style={[styles.square, { backgroundColor: colors.onAccent }]} /> : <WbIcon name="mic" size={40} color={colors.onAccent} />}
        {focused ? <FocusOutline radius={d / 2} /> : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: BOX, height: BOX, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  bare: { width: undefined, height: undefined },
  over: { overflow: 'visible' },
  center: { alignItems: 'center', justifyContent: 'center' },
  square: { width: 32, height: 32, borderRadius: 8 },
});
