/** Small pieces of the Record screens: the icon disc, the S-02 sheet's still record-button picture, a reading column. */
import { type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { WbIcon, type WbIconName } from '@/ui/wb';

import { BreathingRings } from './art';
import { useLook } from './look';

/** Round disc with an icon (dialog / sheet / S-10 art). */
export function IconDisc({ icon, size = 56, iconSize = 24, bg, fg }: { icon: WbIconName; size?: number; iconSize?: number; bg: string; fg: string }) {
  return (
    <View style={[styles.disc, { width: size, height: size, borderRadius: size / 2, backgroundColor: bg }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WbIcon name={icon} size={iconSize} color={fg} />
    </View>
  );
}

/** Same button, smaller, drawn inside the S-02 sheet (not pressable). */
export function MicArt() {
  const l = useLook();
  return (
    <View style={styles.micArt}>
      <BreathingRings color={l.accent} size={160} small still />
      <View style={[styles.micBtn, { backgroundColor: l.accent }]}>
        <WbIcon name="mic" size={34} color={l.onAccent} />
      </View>
    </View>
  );
}

/** Centred column that keeps a reading width on tablets. */
export function Column({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { width } = useWindowDimensions();
  return <View style={[{ width: Math.min(width, 600), alignSelf: 'center' }, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  disc: { alignItems: 'center', justifyContent: 'center' },
  rec: { width: 240, height: 240, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  rb: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.85 },
  micArt: { width: 160, height: 160, alignItems: 'center', justifyContent: 'center', alignSelf: 'center', marginBottom: 8 },
  micBtn: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
});
