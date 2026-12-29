/**
 * The colours the Record screens (S-01…S-04, S-10) use, by their mockup role (design/DOI-CHIEU.md "Token chính"), read
 * from the theme (design/design-system/tokens.json via src/theme). One small object so the screens' styles stay short.
 */
import type { EffectGroup } from '@/engine/types';
import { groupColors, useTheme, type Palette, type Scheme } from '@/theme';

export interface Look {
  scheme: Scheme;
  /** The one accent: record / stop buttons, primary button, live wave. */
  accent: string;
  /** Text and icons ON the accent (never white). */
  onAccent: string;
  accentText: string;
  accentSoft: string;
  bg: string;
  surface: string;
  surface2: string;
  line: string;
  ink: string;
  ink2: string;
  /** Wave that is not playing, tracks, page dots — never text. */
  ink3: string;
  inverse: string;
  onInverse: string;
  /** Warning TEXT (timer from 9:00, "1:00 left", "We can't hear you"). */
  warning: string;
  warningSoft: string;
  error: string;
  errorSoft: string;
  group: Record<EffectGroup, { color: string; soft: string }>;
}

const GROUPS: readonly EffectGroup[] = ['character', 'machine', 'places', 'devices', 'weird'];

export function lookFor(scheme: Scheme, c: Palette): Look {
  const group = Object.fromEntries(GROUPS.map((g) => [g, { color: groupColors(c, g).fg, soft: groupColors(c, g).soft }])) as Look['group'];
  return {
    scheme,
    accent: c.accent,
    onAccent: c.onAccent,
    accentText: c.accentText,
    accentSoft: c.accentSoft,
    bg: c.bg,
    surface: c.surface,
    surface2: c.surface2,
    line: c.line,
    ink: c.ink,
    ink2: c.ink2,
    ink3: c.ink3,
    inverse: c.inverse,
    onInverse: c.onInverse,
    warning: c.warning,
    warningSoft: c.warningSoft,
    error: c.error,
    errorSoft: c.errorSoft,
    group,
  };
}

export function useLook(): Look {
  const { scheme, colors } = useTheme();
  return lookFor(scheme, colors);
}
