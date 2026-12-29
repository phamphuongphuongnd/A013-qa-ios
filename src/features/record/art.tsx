/**
 * Drawn shapes of the Record screens, ported from design/warblebox-mockup.html (same maths, same numbers): the logo
 * mark, the still rings of the S-02 sheet's small record button, the onboarding pictures' sine lines and speech bars.
 * Decorative — hidden from screen readers. The record button and live wave themselves are the kit's (`@/ui/wb`).
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useReduceMotion } from '@/ui/wb';

/** The speech bubble of the logo (64 grid). */
export const BUBBLE = 'M32 8C17.6 8 7 17.2 7 29.500c0 7 3.400 13 9 16.900L14.500 56.500l11.200-6.200c2 .4 4.100.6 6.300.6 14.400 0 25-9.200 25-21.400S46.400 8 32 8z';

/** A sine line from x0 to x1 (mockup `sine`): `y` fixed or per fraction, amplitude shaped by `env`. */
export function sine(x0: number, x1: number, y: number | ((f: number) => number), amp: number, per: number, env: (f: number) => number = () => 1, ph = 0): string {
  let p = '';
  const n = Math.ceil((x1 - x0) / 1.5);
  for (let t = 0; t <= n; t++) {
    const x = x0 + ((x1 - x0) * t) / n;
    const f = t / n;
    const yy = (typeof y === 'function' ? y(f) : y) + amp * env(f) * Math.sin(((x - x0) / per) * Math.PI * 2 + ph);
    p += `${t ? 'L' : 'M'}${x.toFixed(1)} ${yy.toFixed(1)}`;
  }
  return p;
}

/** A wobbly closed ring (mockup `warble`). */
export function warble(cx: number, cy: number, r0: number, a: number, k: number, ph = 0): string {
  let p = '';
  for (let t = 0; t <= 144; t++) {
    const q = (t / 144) * Math.PI * 2;
    const r = r0 + a * Math.sin(k * q + ph) * (0.6 + 0.4 * Math.sin(q + ph));
    p += `${t ? 'L' : 'M'}${(cx + r * Math.cos(q)).toFixed(1)} ${(cy + r * Math.sin(q)).toFixed(1)}`;
  }
  return `${p}z`;
}

/** The wave line inside the logo bubble. */
export const BUBBLE_WAVE = sine(16, 48, 29.5, 10.5, 12.8, (f) => Math.pow(Math.sin(Math.PI * f), 0.8) * (0.6 + 0.4 * f));

/** Deterministic speech-like bar heights (mockup `speech`): words of 5–13 bars, short gaps. */
export function speech(n: number, seed: number): number[] {
  let s = seed * 9301 + 49297;
  const r = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const o: number[] = [];
  while (o.length < n) {
    const w = 5 + Math.floor(r() * 9);
    const pk = 0.5 + r() * 0.5;
    for (let k = 0; k < w && o.length < n; k++) {
      const e = Math.sin(((k + 0.7) / (w + 0.4)) * Math.PI);
      o.push(Math.max(0.1, e * pk * (0.6 + r() * 0.4)));
    }
    const g = 1 + Math.floor(r() * 2);
    for (let k = 0; k < g && o.length < n; k++) o.push(0.07);
  }
  return o;
}

export function LogoMark({ size = 30, bubble, line }: { size?: number; bubble: string; line: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path fill={bubble} d={BUBBLE} />
      <Path stroke={line} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" d={BUBBLE_WAVE} />
    </Svg>
  );
}

const RINGS = [
  { d: warble(120, 120, 63, 2.5, 8), opacity: 0.9 },
  { d: warble(120, 120, 80, 4, 9, 1), opacity: 0.45 },
  { d: warble(120, 120, 98, 5.5, 11, 2), opacity: 0.18 },
];
const SMALL_RINGS = [
  { d: warble(120, 120, 50, 2.5, 9), opacity: 0.9 },
  { d: warble(120, 120, 68, 4.5, 11, 1), opacity: 0.4 },
];

/**
 * Rings that "breathe" (scale 1 → 1.045, 2 s, back and forth) round the record button. Still when `still` (screen not in
 * front) or when the phone asks for no animations (product.md §5.2).
 */
export function BreathingRings({ color, size = 240, small = false, still = false }: { color: string; size?: number; small?: boolean; still?: boolean }) {
  const reduce = useReduceMotion();
  const [v] = useState(() => new Animated.Value(0));
  const run = !still && !reduce;
  useEffect(() => {
    if (!run) {
      v.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 2000, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 2000, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [run, v]);
  const rings = small ? SMALL_RINGS : RINGS;
  // The small variant shows the 160 middle of the same 240 grid (mockup viewBox "40 40 160 160").
  const viewBox = small ? '40 40 160 160' : '0 0 240 240';
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {rings.map((r, i) => (
        <Animated.View key={i} style={[StyleSheet.absoluteFill, { transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.045 - i * 0.004] }) }] }]}>
          <Svg width={size} height={size} viewBox={viewBox} style={styles.over}>
            <Path d={r.d} fill="none" stroke={color} strokeWidth={2} opacity={r.opacity} />
          </Svg>
        </Animated.View>
      ))}
    </View>
  );
}

/** Keeps the last `max` levels without a render per level: `push` from the engine callback, `snapshot` on a timer. */
export function useLevelBuffer(max = 120) {
  const buf = useRef<number[]>([]);
  return {
    push(level: number) {
      const b = buf.current;
      b.push(level);
      if (b.length > max) b.splice(0, b.length - max);
    },
    snapshot: () => buf.current.slice(),
  };
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  over: { overflow: 'visible' },
});
