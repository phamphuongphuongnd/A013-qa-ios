/** The empty speech bubble of S-11 "No clips yet" (mockup: logo bubble, dotted line). Decoration only. */
import Svg, { Path } from 'react-native-svg';

import { useTheme } from '@/theme';

const BUBBLE = 'M32 8C17.6 8 7 17.2 7 29.5c0 7 3.4 13 9 16.9L14.5 56.5l11.2-6.2c2 .4 4.1.6 6.3.6 14.4 0 25-9.2 25-21.4S46.4 8 32 8z';

export function EmptyArt({ size = 120 }: { size?: number }) {
  const { colors } = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none" accessible={false}>
      <Path d={BUBBLE} fill={colors.surfaceSunken} />
      <Path d="M18 29.5h28" stroke={colors.inkMuted} strokeWidth={3} strokeLinecap="round" strokeDasharray="0.1 7" />
    </Svg>
  );
}
