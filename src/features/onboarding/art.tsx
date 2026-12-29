/**
 * The three S-01 pictures, ported from design/warblebox-mockup.html (`art(n)`, same coordinates): 1 a speech bubble
 * sending five coloured waves to five voices, 2 a phone sending a sound bubble to three chats, 3 the bubble with a
 * "REC" tape and a crossed-out phone (the honest page). Decorative: hidden from screen readers; it scales to its box.
 * Picture 1's five voice icons are the kit's `VoiceIcon`, laid over the drawing at the mockup's places.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path, Rect, Text as SvgText } from 'react-native-svg';

import type { EffectGroup, EffectId } from '@/engine/types';
import { BUBBLE, BUBBLE_WAVE, sine, speech } from '@/features/record/art';
import { useLook, type Look } from '@/features/record/look';
import { type as typeScale } from '@/theme';
import { VoiceIcon } from '@/ui/wb';

export type OnboardingArtId = 'voices' | 'share' | 'honest';

function Bubble({ x, y, s, fill, line }: { x: number; y: number; s: number; fill: string; line: string }) {
  return (
    <G transform={`translate(${x} ${y}) scale(${s})`}>
      <Path d={BUBBLE} fill={fill} />
      <Path d={BUBBLE_WAVE} fill="none" stroke={line} strokeWidth={4.6} strokeLinecap="round" strokeLinejoin="round" />
    </G>
  );
}

const VOICES: readonly [EffectId, EffectGroup, number, number, number][] = [
  ['chipmunk', 'character', 46, 6, 9],
  ['giant', 'character', 113, 11, 44],
  ['robot', 'machine', 180, 7, 16],
  ['cave', 'places', 247, 10, 30],
  ['underwater', 'weird', 314, 8, 22],
];

function Voices({ l }: { l: Look }) {
  return (
    <>
      {VOICES.map(([, group, y, a, p], k) => {
        const yy = (f: number) => 180 + (y - 180) * (f < 0.5 ? 2 * f * f : 1 - 2 * (1 - f) * (1 - f));
        const g = l.group[group];
        return (
          <G key={k}>
            <Path d={sine(112, 268, yy, a, p, (f) => Math.min(1, f * 2.5) * Math.min(1, (1 - f) * 6))} fill="none" stroke={g.color} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />
            <Circle cx={298} cy={y} r={29} fill={g.soft} />
          </G>
        );
      })}
      <Bubble x={14} y={116} s={2.05} fill={l.accent} line={l.onAccent} />
    </>
  );
}

function Chat({ x, y, w, seed, l }: { x: number; y: number; w: number; seed: number; l: Look }) {
  const m = Math.floor((w - 36) / 6);
  const a = speech(m, seed);
  return (
    <G>
      <Path d={`M${x + 20} ${y}h${w - 40}a20 20 0 0 1 20 20v16a20 20 0 0 1-20 20h${-(w - 46)}l-18 10 4-14a20 20 0 0 1-6-16v-16a20 20 0 0 1 20-20z`} fill={l.surface2} />
      {a.map((v, k) => (
        <Rect key={k} x={x + 20 + k * 6} y={y + 28 - v * 14} width={3.5} height={Math.max(3.5, v * 28)} rx={1.7} fill={l.ink} />
      ))}
    </G>
  );
}

function Share({ l }: { l: Look }) {
  return (
    <>
      <Rect x={36} y={62} width={136} height={252} rx={24} fill={l.inverse} />
      <Rect x={43} y={69} width={122} height={238} rx={18} fill={l.surface} />
      <Rect x={88} y={296} width={32} height={3.5} rx={1.75} fill={l.ink3} />
      <Bubble x={52} y={120} s={1.62} fill={l.accent} line={l.onAccent} />
      <Circle cx={104} cy={258} r={20} fill={l.inverse} />
      <Path d="M99 249.500l13 8.500-13 8.500z" fill={l.onInverse} stroke={l.onInverse} strokeWidth={2} strokeLinejoin="round" />
      <Chat x={196} y={70} w={132} seed={4} l={l} />
      <Chat x={212} y={154} w={116} seed={7} l={l} />
      <Chat x={196} y={238} w={132} seed={9} l={l} />
    </>
  );
}

/** Lucide "phone-off" (24 grid). */
const PHONE_OFF = [
  'M10.1 13.9a14 14 0 0 0 3.732 2.668 1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2 18 18 0 0 1-12.728-5.272',
  'M22 2 2 22',
  'M4.76 13.582A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 .244.473',
];

function Honest({ l }: { l: Look }) {
  return (
    <>
      <Bubble x={72} y={14} s={3.3} fill={l.accent} line={l.onAccent} />
      <G transform="rotate(-9 128 58)">
        <Rect x={82} y={38} width={92} height={38} rx={4} fill={l.inverse} />
        <Circle cx={102} cy={57} r={6} fill={l.accent} />
        <SvgText x={116} y={64} fontFamily={typeScale.display.fontFamily} fontSize={20} fontWeight="700" letterSpacing={1} fill={l.onInverse}>
          REC
        </SvgText>
      </G>
      <Circle cx={262} cy={186} r={37} fill={l.bg} />
      <Circle cx={262} cy={186} r={31} fill={l.surface2} />
      <G transform="translate(246 170) scale(1.333)" fill="none" stroke={l.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        {PHONE_OFF.map((d) => (
          <Path key={d} d={d} />
        ))}
      </G>
    </>
  );
}

/** Where the drawing lands in its box (viewBox "meet": scaled to fit, centred). */
export function fitArt(w: number, h: number, vw: number, vh: number) {
  const s = Math.min(w / vw, h / vh);
  return { s, x: (w - vw * s) / 2, y: (h - vh * s) / 2 };
}

export function OnboardingArt({ id }: { id: OnboardingArtId }) {
  const l = useLook();
  const vh = id === 'honest' ? 260 : 360;
  const [box, setBox] = useState({ w: 0, h: 0 });
  const fit = fitArt(box.w, box.h, 360, vh);
  return (
    <View
      style={styles.box}
      onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={`onboarding-art-${id}`}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 360 ${vh}`}>
        {id === 'voices' ? <Voices l={l} /> : id === 'share' ? <Share l={l} /> : <Honest l={l} />}
      </Svg>
      {id === 'voices' && box.w > 0
        ? VOICES.map(([effect, , y]) => (
            // Mockup: the 32-grid icon at (279, y − 19), scaled 1.18 → 37.8 units across.
            <View key={effect} style={[styles.voice, { left: fit.x + 279 * fit.s, top: fit.y + (y - 19) * fit.s }]}>
              <VoiceIcon id={effect} size={37.8 * fit.s} />
            </View>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, alignSelf: 'stretch' },
  voice: { position: 'absolute' },
});
