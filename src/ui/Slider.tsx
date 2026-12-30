import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View, type AccessibilityActionEvent, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme';

import { TOUCH_MIN } from './touch';
import { Txt } from './Txt';

/** Position along the track (0 … length) → value on the step grid, inside min … max. Pure. */
export function valueAt(pos: number, length: number, min: number, max: number, step: number): number {
  if (length <= 0) return min;
  const raw = min + (Math.min(length, Math.max(0, pos)) / length) * (max - min);
  const snapped = min + Math.round((raw - min) / step) * step;
  return Math.min(max, Math.max(min, +snapped.toFixed(6)));
}

export interface SliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Every change while dragging. */
  onChange: (v: number) => void;
  /** Once, when the finger lifts (save, re-run the line filter). */
  onCommit?: (v: number) => void;
  accessibilityLabel: string;
  /** Spoken and shown value ("55 %"). */
  format?: (v: number) => string;
  /** One swipe up / down with a screen reader (default: a tenth of the range, at least `step`). */
  a11yStep?: number;
  testID?: string;
}

/** Swipes closer together than this are said as one, the last value. */
const SAY_AFTER_MS = 250;

/** The touch and accessibility half of both sliders. `vertical`: max at the top. */
function useTrack({ value, min, max, step = 1, onChange, onCommit, accessibilityLabel, format, a11yStep }: SliderProps, vertical: boolean) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const frame = useRef({ start: 0, length: 0 });
  const last = useRef(value);
  const [drag, setDrag] = useState<number | null>(null);
  // Set by a screen reader and not said yet; the screen may still have to render it.
  const asked = useRef<number | null>(null);
  const say = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(say.current), []);

  const read = (e: GestureResponderEvent) => {
    const { start, length } = frame.current;
    const pos = vertical ? start + length - e.nativeEvent.pageY : e.nativeEvent.pageX - start;
    const v = valueAt(pos, length, min, max, step);
    if (v !== last.current) {
      last.current = v;
      onChange(v);
    }
    setDrag(v);
  };
  const end = () => {
    setDrag(null);
    onCommit?.(last.current);
  };
  const bump = a11yStep ?? Math.max(step, (max - min) / 10);
  const shown = drag ?? value;
  const words = (v: number) => format?.(v) ?? String(v);
  return {
    ref,
    shown,
    dragging: drag !== null,
    ratio: max > min ? (Math.min(max, Math.max(min, shown)) - min) / (max - min) : 0,
    props: {
      accessible: true,
      accessibilityRole: 'adjustable' as const,
      accessibilityLabel,
      // TalkBack hears a new value from React Native 200 ms after the swipe, ready or not: on a screen that is slow to render (S-06)
      // it says the one before. Any `text` turns that off, and the value is said below. On Android `text` only (B-503): React
      // Native reads it as "<label>, <text>" ("Volume, 100%"); `now` would be read raw first ("1. Volume") and an empty text
      // as ", .". VoiceOver reads `text`.
      accessibilityValue: Platform.OS === 'android' ? { text: words(shown) } : { min, max, now: shown, text: words(shown) },
      accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
      onAccessibilityAction: (e: AccessibilityActionEvent) => {
        const v = Math.min(max, Math.max(min, (asked.current ?? value) + (e.nativeEvent.actionName === 'increment' ? bump : -bump)));
        asked.current = v;
        clearTimeout(say.current);
        say.current = setTimeout(() => {
          asked.current = null;
          if (Platform.OS === 'android') AccessibilityInfo.announceForAccessibility(words(v));
        }, SAY_AFTER_MS);
        onChange(v);
        onCommit?.(v);
      },
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderTerminationRequest: () => false,
      onResponderGrant: (e: GestureResponderEvent) => {
        last.current = value;
        // Where the track is now: the page may have scrolled or the window resized since the last touch.
        ref.current?.measureInWindow((x, y, w, h) => {
          frame.current = vertical ? { start: y, length: h } : { start: x, length: w };
          read(e);
        });
      },
      onResponderMove: read,
      onResponderRelease: end,
      onResponderTerminate: end,
    },
  };
}

/**
 * Horizontal slider (mockup `.trk`): 4 dp `ink3` track, `ink` fill, 24 dp `ink` thumb ringed 4 dp in the ground it sits on
 * (`ground`, default surface: sheets). `origin` (Pitch 0): a tick there and the fill runs from it to the thumb. 48 dp touch.
 * `inset` = room at each end for the thumb (0: the thumb hangs over the ends, as in the mockup's labelled slider).
 */
export function Slider({ style, testID, origin, ground, inset = 12, ...p }: SliderProps & { style?: StyleProp<ViewStyle>; origin?: number; ground?: string; inset?: number }) {
  const { colors } = useTheme();
  const { ref, ratio, props } = useTrack(p, false);
  const at = (v: number) => (p.max > p.min ? (Math.min(p.max, Math.max(p.min, v)) - p.min) / (p.max - p.min) : 0);
  const from = origin == null ? 0 : at(origin);
  const lo = Math.min(from, ratio);
  const hi = Math.max(from, ratio);
  const pct = (r: number) => `${r * 100}%` as const;
  return (
    <View {...props} testID={testID} style={[styles.h, { paddingHorizontal: inset }, style]}>
      <View ref={ref} collapsable={false} style={[styles.hTrack, { backgroundColor: colors.ink3 }]}>
        {origin != null ? <View style={[styles.tick, { left: pct(from), backgroundColor: colors.ink3 }]} /> : null}
        <View style={[styles.fill, { left: pct(lo), width: pct(hi - lo), backgroundColor: colors.ink }]} />
        <View style={[styles.thumb, { left: pct(ratio), backgroundColor: colors.ink, boxShadow: `0 0 0 4px ${ground ?? colors.surface}` }]} />
      </View>
    </View>
  );
}

/**
 * Slider with its name and value on a line above (mockup `.sl`, product.md S-05 Adjust: "Pitch  +3", "Echo  40%"). At big
 * text the line wraps (name and value stay readable). `format` gives the shown and spoken value.
 */
export function LabeledSlider({ label, style, ...p }: SliderProps & { label: string; origin?: number; ground?: string; style?: StyleProp<ViewStyle> }) {
  const shown = p.format?.(p.value) ?? String(p.value);
  return (
    <View style={style}>
      <View style={styles.head} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Txt variant="strong" style={styles.name}>
          {label}
        </Txt>
        <Txt variant="strong">{shown}</Txt>
      </View>
      <Slider {...p} inset={0} />
    </View>
  );
}

const styles = StyleSheet.create({
  h: { minHeight: TOUCH_MIN, justifyContent: 'center' },
  hTrack: { height: 4, borderRadius: 2 },
  fill: { position: 'absolute', top: 0, height: 4, borderRadius: 2 },
  tick: { position: 'absolute', top: -4, width: 2, height: 12, marginLeft: -1 },
  thumb: { position: 'absolute', top: -10, width: 24, height: 24, borderRadius: 12, marginLeft: -12 },
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 },
  name: { flexShrink: 1 },
});
