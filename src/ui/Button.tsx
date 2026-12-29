import { createContext, useContext, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View, type AccessibilityProps, type StyleProp, type ViewStyle } from 'react-native';

import { dangerGround, cellBasis, font, useTheme, withAlpha, type Theme } from '@/theme';

import { Icon, type IconName } from './icons/Icon';
import { WbIcon, type WbIconName } from './wb/icons';
import { TOUCH_MIN } from './touch';
import { Txt } from './Txt';
import { SlackText, useSlackPad } from './wrapSlack';

/**
 * primary (accent, ONE per screen) · secondary / tonal / lavender (all `surface2` ground, ink label — the mockup's `.btn.s`)
 * · danger (error, right side of a dialog) · text (accent-text) · white and glass (over a picture / video preview).
 */
export type ButtonVariant = 'primary' | 'secondary' | 'tonal' | 'lavender' | 'danger' | 'text' | 'white' | 'glass';
/** Colour of a `text` button: default accent-text · ink (the mockup's `.txt.ink`: "Stop" in a band, "Cancel" in a top bar) · muted ink2 · danger. */
export type TextTone = 'default' | 'ink' | 'muted' | 'danger';

/** Inside `<ButtonRow>` every Button fills its cell. */
const FillContext = createContext(false);

export interface ButtonProps extends Pick<AccessibilityProps, 'accessibilityLabel' | 'accessibilityHint'> {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  /** Colour of a `text` button. */
  tone?: TextTone;
  /** md = 52 high, sm = 40 high drawn inside the 48 touch frame. */
  size?: 'md' | 'sm';
  icon?: IconName;
  /** After the label ("Featured" + `down`): symbols are icons, never characters in the text. */
  iconRight?: IconName;
  /** A Lucide icon of the mockup (`@/ui/wb` WbIcon: `folderOpen`, `clapperboard`, `share2`…) before the label; wins over `icon`. */
  wbIcon?: WbIconName;
  /** The same after the label; wins over `iconRight`. */
  wbIconRight?: WbIconName;
  /** Full width. */
  block?: boolean;
  /**
   * The mockup's "off" button: surface2 ground, ink2 label. Never for a form's Save: let it be tapped and say what is
   * missing (`useFormErrors`). With `onDisabledPress` it still reacts — product.md §5.0: a dimmed button says why in a toast.
   */
  disabled?: boolean;
  /** Called when a `disabled` button is tapped (show the reason in a toast). */
  onDisabledPress?: () => void;
  loading?: boolean;
  /** Cap on the label's growth, for buttons in a fixed bar. */
  maxScale?: number;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

function look(t: Theme, variant: ButtonVariant, tone: TextTone): { bg: string; fg: string; border?: string } {
  const c = t.colors;
  switch (variant) {
    case 'primary':
      return { bg: c.primary, fg: c.onPrimary };
    case 'secondary':
    case 'tonal':
    case 'lavender':
      return { bg: c.surface2, fg: c.ink };
    case 'danger':
      return { bg: dangerGround(t.scheme), fg: c.onError };
    case 'text':
      return { bg: 'transparent', fg: tone === 'danger' ? c.error : tone === 'muted' ? c.ink2 : tone === 'ink' ? c.ink : c.accentText };
    case 'white':
      return { bg: t.fixed.onGlass, fg: t.fixed.glassInk };
    case 'glass':
      return { bg: t.fixed.glass, fg: t.fixed.onGlass };
  }
}

/** Focus ring (keyboard / switch access): 2 px `focus`, 2 px outside the control. Drawn only while focused. */
export function FocusOutline({ radius, inset = 0 }: { radius: number; inset?: number }) {
  const { colors } = useTheme();
  const o = inset - 4;
  return <View pointerEvents="none" style={[styles.ring, { top: o, left: o, right: o, bottom: o, borderRadius: radius + 4, borderColor: colors.focus }]} />;
}

/** Button (design system › Controls). The label wraps instead of being cut; the pill keeps its round ends when it does. */
export function Button({
  label,
  onPress,
  variant = 'primary',
  tone = 'default',
  size = 'md',
  icon,
  iconRight,
  wbIcon,
  wbIconRight,
  block,
  disabled,
  onDisabledPress,
  loading,
  maxScale,
  accessibilityLabel,
  accessibilityHint,
  testID,
  style,
}: ButtonProps) {
  const t = useTheme();
  const fill = useContext(FillContext);
  const [focused, setFocused] = useState(false);
  const sm = size === 'sm';
  const height = sm ? 40 : 52;
  const fontSize = sm ? 13 : 15;
  const pad = useSlackPad(label, fontSize);
  // The icon is pulled `pad / 2` into the label's slack so it sits as close as on the mockup. At big text the label
  // fills (and wraps across) its whole box, slack included: then no pull, the plain 8 dp gap (A011 dc8130d).
  const big = useWindowDimensions().fontScale > 1.3;
  const pull = big ? 0 : pad / 2;
  // The label box is `pad` wider than its text (A001 B-80); the sides give it back. At big text that slack is filled by the
  // label, so an icon side keeps ≥ 12 dp from the edge (A011 B-30: icon at 6 dp, 200 % on 320 dp).
  const side = Math.max(6, (variant === 'text' ? 12 : sm ? 16 : 20) - pad / 2);
  const iconSide = big ? Math.max(12, side) : side;
  const v: { bg: string; fg: string; border?: string } = disabled && variant !== 'text' ? { bg: t.colors.surface2, fg: t.colors.ink2 } : look(t, variant, tone);
  const off = !!(disabled || loading);
  const tapOff = !!loading || (!!disabled && !onDisabledPress);
  return (
    <Pressable
      testID={testID}
      onPress={disabled ? onDisabledPress : onPress}
      disabled={tapOff}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off, busy: !!loading }}
      style={[styles.frame, block || fill ? styles.block : styles.inline, fill && styles.grow, disabled && variant === 'text' && styles.dim, style]}
    >
      {({ pressed }) => (
        <View
          style={[
            styles.btn,
            fill && styles.grow,
            {
              minHeight: height,
              borderRadius: height / 2,
              paddingLeft: icon || wbIcon ? iconSide : side,
              paddingRight: iconRight || wbIconRight ? iconSide : side,
              backgroundColor: v.bg,
              borderWidth: v.border ? 1.5 : 0,
              borderColor: v.border,
            },
          ]}
        >
          {icon || wbIcon ? (
            <View style={[{ marginRight: -pull }, loading && styles.hidden]}>
              {wbIcon ? <WbIcon name={wbIcon} size={20} color={v.fg} /> : <Icon name={icon!} size={20} color={loading ? 'transparent' : v.fg} />}
            </View>
          ) : null}
          <SlackText pad={pad} maxFontSizeMultiplier={maxScale} style={[font(600, fontSize, sm ? 16 : 20), { color: v.fg, textAlign: 'center' }, loading && styles.hidden]}>
            {label}
          </SlackText>
          {iconRight || wbIconRight ? (
            <View style={[{ marginLeft: -pull }, loading && styles.hidden]}>
              {wbIconRight ? <WbIcon name={wbIconRight} size={20} color={v.fg} /> : <Icon name={iconRight!} size={20} color={loading ? 'transparent' : v.fg} />}
            </View>
          ) : null}
          {loading ? (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]}>
              <ActivityIndicator size={22} color={v.fg} />
            </View>
          ) : null}
          {pressed ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: height / 2, backgroundColor: withAlpha(t.colors.ink, 0.08) }]} /> : null}
          {focused ? <FocusOutline radius={height / 2} inset={v.border ? -1.5 : 0} /> : null}
        </View>
      )}
    </Pressable>
  );
}

/**
 * Buttons side by side, equal widths; they go under each other when the text is too big for the row. `minCell` = the
 * width a button wants at 100 % text.
 */
export function ButtonRow({ children, minCell = 120, style }: { children: ReactNode; minCell?: number; style?: StyleProp<ViewStyle> }) {
  const basis = cellBasis(useWindowDimensions().fontScale, minCell);
  return (
    <View style={[styles.row, style]}>
      <FillContext value={true}>
        {(Array.isArray(children) ? children : [children]).map((c, i) =>
          c ? (
            <View key={i} style={[styles.cell, { flexBasis: basis }]}>
              {c}
            </View>
          ) : null,
        )}
      </FillContext>
    </View>
  );
}

/** Round 48 dp icon button (back, ♡, ⋯, ⚙, ✕). Always needs an accessibilityLabel. */
export function IconButton({
  icon,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  tone = 'plain',
  color,
  iconSize = 24,
  selected,
  disabled,
  ref,
  testID,
  style,
}: {
  icon: IconName;
  onPress?: () => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
  /** plain = no ground · tonal = sunken disc · glass = black 40 %, white icon (over the camera or a photo). */
  tone?: 'plain' | 'tonal' | 'glass';
  /** Icon colour when it is not the tone's own. */
  color?: string;
  iconSize?: number;
  /** For a toggle (♡): read as "selected". */
  selected?: boolean;
  disabled?: boolean;
  ref?: Ref<ComponentRef<typeof View>>;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, fixed } = useTheme();
  const [focused, setFocused] = useState(false);
  const bg = tone === 'glass' ? fixed.glass : tone === 'tonal' ? colors.surface2 : 'transparent';
  return (
    <Pressable
      ref={ref}
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, ...(selected != null ? { selected } : null) }}
      style={({ pressed }) => [styles.icon, { backgroundColor: pressed && tone === 'plain' ? withAlpha(colors.ink, 0.08) : bg, opacity: disabled ? 0.4 : pressed && tone !== 'plain' ? 0.75 : 1 }, style]}
    >
      <Icon name={icon} size={iconSize} color={color ?? (tone === 'glass' ? fixed.onGlass : colors.ink)} />
      {focused ? <FocusOutline radius={TOUCH_MIN / 2} /> : null}
    </Pressable>
  );
}

/** Small text link inside a card or section header ("See path"), 48 high. */
export function LinkText({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable testID={testID} onPress={onPress} accessibilityRole="link" accessibilityLabel={label} style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}>
      <Txt color="accentText" variant="strong">
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Not color 'transparent': Android draws that label black (seen on API 37).
  hidden: { opacity: 0 },
  frame: { minHeight: TOUCH_MIN, justifyContent: 'center' },
  block: { alignSelf: 'stretch' },
  inline: { alignSelf: 'flex-start' },
  grow: { flexGrow: 1 },
  dim: { opacity: 0.4 },
  center: { alignItems: 'center', justifyContent: 'center' },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 8 },
  ring: { position: 'absolute', borderWidth: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { flexGrow: 1, flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  icon: { width: TOUCH_MIN, height: TOUCH_MIN, borderRadius: TOUCH_MIN / 2, alignItems: 'center', justifyContent: 'center' },
  link: { minHeight: TOUCH_MIN, justifyContent: 'center', paddingHorizontal: 4 },
});
