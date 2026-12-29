import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

let lastReduce = false;

/**
 * True while the phone's "Remove animations" (Android) / "Reduce Motion" (iOS) is on. Breathing rings, dancing bars and
 * spinners then stand still in their last state (product.md §5.2, design-system README).
 */
export function useReduceMotion(): boolean {
  // The last answer the phone gave: a tile mounted later starts right, not one frame of animation first.
  const [on, setOn] = useState(lastReduce);
  useEffect(() => {
    let live = true;
    const set = (v: boolean) => {
      lastReduce = v;
      if (live) setOn(v);
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(set);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', set);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return on;
}

/** A value looping 0 → 1 (→ 0 with `alternate`) on the native driver while `run`; parked at `rest` otherwise. */
export function useLoop(run: boolean, ms: number, { alternate = false, delay = 0, rest = 0, linear = false }: { alternate?: boolean; delay?: number; rest?: number; linear?: boolean } = {}) {
  const [v] = useState(() => new Animated.Value(rest));
  useEffect(() => {
    if (!run) {
      v.setValue(rest);
      return;
    }
    v.setValue(0);
    const easing = linear ? Easing.linear : Easing.inOut(Easing.ease);
    const one = Animated.timing(v, { toValue: 1, duration: ms, easing, useNativeDriver: true });
    const cycle = alternate ? Animated.sequence([one, Animated.timing(v, { toValue: 0, duration: ms, easing, useNativeDriver: true })]) : one;
    const loop = Animated.sequence([Animated.delay(delay), Animated.loop(cycle)]);
    loop.start();
    return () => loop.stop();
  }, [run, ms, alternate, delay, rest, linear, v]);
  return v;
}

/**
 * The mockup's spinner (`.spn`): a 25 % ring and a quarter arc, one turn a second, in `color`. Still when animations are
 * off. Decorative: the control around it says "busy".
 */
export function Spin({ size, color, stroke }: { size: number; color: string; stroke?: number }) {
  const still = useReduceMotion();
  const turn = useLoop(!still, 1000, { linear: true });
  // The mockup scales a 50 grid: 2 px at 42 dp is 2.98 in the grid.
  const w = ((stroke ?? (size >= 36 ? 2 : 2.5)) * 50) / size;
  return (
    <Animated.View style={{ width: size, height: size, transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
      <Svg width={size} height={size} viewBox="0 0 50 50" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" focusable={false}>
        <Circle cx={25} cy={25} r={21} fill="none" stroke={color} strokeWidth={w} opacity={0.25} />
        <Path d="M25 4a21 21 0 0 1 21 21" fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" />
      </Svg>
    </Animated.View>
  );
}

const EQ = [
  { h: 7, delay: 0 },
  { h: 12, delay: 200 },
  { h: 5, delay: 350 },
] as const;

/** Three dancing bars under a playing voice (mockup `.eq`: 3 × 3 dp, 12 high, 0.7 s each way). Still when animations are off. */
export function Eq({ color }: { color: string }) {
  const still = useReduceMotion();
  return (
    <View style={styles.eq} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {EQ.map((b, i) => (
        <EqBar key={i} h={b.h} delay={b.delay} color={color} run={!still} />
      ))}
    </View>
  );
}

function EqBar({ h, delay, color, run }: { h: number; delay: number; color: string; run: boolean }) {
  const v = useLoop(run, 700, { alternate: true, delay });
  return <Animated.View style={[styles.bar, { height: h, backgroundColor: color, transform: [{ scaleY: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.4] }) }] }]} />;
}

const styles = StyleSheet.create({
  eq: { height: 12, flexDirection: 'row', alignItems: 'center', gap: 3 },
  bar: { width: 3, borderRadius: 2 },
});
