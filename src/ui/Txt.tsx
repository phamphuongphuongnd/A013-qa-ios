import { StyleSheet, Text, useWindowDimensions, type TextProps, type TextStyle } from 'react-native';

import { MAX_FONT_SCALE, roomyLineHeight, useTheme, type ColorKey, type TypeKey } from '@/theme';

export interface TxtProps extends TextProps {
  /** Type style of the design system (default body). */
  variant?: TypeKey;
  /** Theme colour token (default ink). Over the camera: `style={{ color: fixed.onGlass }}`. */
  color?: ColorKey;
  align?: TextStyle['textAlign'];
}

/** Text in the design's type scale. Grows with the phone's text size up to 200 % (product.md §5.0) — never past it. */
export function Txt({ variant = 'body', color = 'ink', align, style, maxFontSizeMultiplier = MAX_FONT_SCALE, ...rest }: TxtProps) {
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
  const own = StyleSheet.flatten([t.type[variant], { color: t.colors[color] }, align ? { textAlign: align } : null, style]) as TextStyle;
  const lineHeight = own.fontSize && own.lineHeight ? roomyLineHeight(own.fontSize, own.lineHeight, fontScale, maxFontSizeMultiplier ?? MAX_FONT_SCALE) : own.lineHeight;
  return <Text {...rest} maxFontSizeMultiplier={maxFontSizeMultiplier} style={[own, { lineHeight }]} />;
}

/** The smallest a FitLine shrinks to (of its own size). */
export const FIT_LINE_MIN_SCALE = 0.5;

/**
 * A short title on ONE line that shrinks to fit instead of breaking inside a word (B-501 "Chipmun/k", B-504
 * "1 se/lect/ed" at 320 dp + text 200 %).
 */
export function FitLine(props: TxtProps) {
  return <Txt {...props} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={FIT_LINE_MIN_SCALE} />;
}
