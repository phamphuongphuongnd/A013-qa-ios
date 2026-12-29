import type { TextStyle } from 'react-native';

import type { EffectGroup } from '@/engine/types';

import * as gen from './tokens.gen';

/**
 * Design tokens of Warblebox (design/design-system/tokens.json → tokens.gen.ts via assets/build/tokens.mjs); this file only
 * types them and keeps the starter kit's older names as aliases. Screens read colours through `useTheme()`, never a literal.
 */
export type Scheme = 'light' | 'dark';

type GenKey = keyof typeof gen.palettes.light;

/**
 * Older names of the starter kit, mapped onto the Warblebox tokens so screens written against the starter still draw in
 * the new look. New code uses the design names (left column of design/DOI-CHIEU.md: `accent`, `ink2`, `surface2`…).
 */
const LEGACY = {
  /** @deprecated use `surface2` */ surfaceSunken: 'surface2',
  /** @deprecated use `ink2` (a control border needs 3 : 1; ink3 is only 1.6 : 1) */ lineStrong: 'ink2',
  /** @deprecated use `ink2` */ inkMuted: 'ink2',
  /** @deprecated use `ink2` (ink3 is never text) */ inkSubtle: 'ink2',
  /** @deprecated use `accent` */ primary: 'accent',
  /** @deprecated use `onAccent` */ onPrimary: 'onAccent',
  /** @deprecated use `accentText` */ primaryInk: 'accentText',
  /** @deprecated use `accentSoft` */ primarySoft: 'accentSoft',
  /** @deprecated use `inverse` (selected chip, switch, play button) */ secondary: 'inverse',
  /** @deprecated use `ink` */ secondaryInk: 'ink',
  /** @deprecated use `surface2` */ secondarySoft: 'surface2',
  /** @deprecated use `accentText` */ accentInk: 'accentText',
  /** @deprecated use `error` */ danger: 'error',
  /** @deprecated use `onError` */ onDanger: 'onError',
  /** @deprecated use `error` */ dangerInk: 'error',
  /** @deprecated use `errorSoft` */ dangerSoft: 'errorSoft',
  /** Focus ring: `ink`, 2 px, 2 px away (design-system README). */ focus: 'ink',
} as const satisfies Record<string, GenKey>;

export type ColorKey = GenKey | keyof typeof LEGACY;
/** One theme's colours: `colors.bg` (screen), `colors.surface` (cards, sheets), `colors.accent` (the one main button)… */
export type Palette = Record<ColorKey, string>;

const withLegacy = (p: Record<GenKey, string>): Palette => ({ ...p, ...(Object.fromEntries(Object.entries(LEGACY).map(([k, v]) => [k, p[v]])) as Record<keyof typeof LEGACY, string>) });
export const palettes: Record<Scheme, Palette> = { light: withLegacy(gen.palettes.light), dark: withLegacy(gen.palettes.dark) };

/** Colours that never change with the theme (a control laid over a picture or a video preview). */
export const fixed = {
  glass: 'rgba(0,0,0,0.4)',
  glassStrong: 'rgba(10,9,18,0.72)',
  onGlass: '#FFFFFF',
  /** Ink on a white control over a picture. */
  glassInk: gen.palettes.light.ink,
} as const;

/** Ground of a red button with its `onError` label (≥ 4.5 : 1 in both themes). */
export const dangerGround = (scheme: Scheme): string => gen.palettes[scheme].error;

// ---------------------------------------------------------------- voice groups

/** The five voice-group colours: only for voice icons, the 2 dp border and the `-soft` ground of a selected tile (never text or buttons). */
export interface GroupColors {
  /** Icon, border of the selected tile, bars of the playing tile. */
  fg: string;
  /** Ground of the selected tile. */
  soft: string;
}
const GROUP_KEYS = {
  character: ['character', 'characterSoft'],
  machine: ['machine', 'machineSoft'],
  places: ['places', 'placesSoft'],
  devices: ['devices', 'devicesSoft'],
  weird: ['weird', 'weirdSoft'],
} as const satisfies Record<EffectGroup, readonly [GenKey, GenKey]>;
export const groupColors = (colors: Palette, group: EffectGroup): GroupColors => ({ fg: colors[GROUP_KEYS[group][0]], soft: colors[GROUP_KEYS[group][1]] });

// ---------------------------------------------------------------- type

/**
 * Static font files in assets/fonts (copied from @expo-google-fonts by assets/build/fonts.py). A file is its own family on
 * both platforms — `fontFamily: 'Figtree-SemiBold'`, never `fontWeight` (Android ignores weights of a custom family).
 * Gabarito: t-timer, t-display, t-title, t-headline. Figtree: everything else (450 of the mockup → Medium).
 */
export const FONT_FAMILY = {
  display: 'Gabarito-Bold',
  displaySemi: 'Gabarito-SemiBold',
  500: 'Figtree-Medium',
  600: 'Figtree-SemiBold',
} as const;
export type FontWeight = 500 | 600;

type TypeStyle = TextStyle & { fontFamily: string; fontSize: number; lineHeight: number };
/** Numbers always tabular (design-system README: clock and durations never jump). */
const tnum = (s: Omit<TypeStyle, 'fontVariant'>): TypeStyle => ({ ...s, fontVariant: ['tabular-nums'] });
const design = Object.fromEntries(Object.entries(gen.type).map(([k, v]) => [k, tnum(v)])) as Record<keyof typeof gen.type, TypeStyle>;

/** The design's type scale + the starter's older names (aliases). */
export const type = {
  ...design,
  /** @deprecated use `title` */ titleLg: design.title,
  /** @deprecated use `headline` */ titleSm: design.headline,
  /** @deprecated use `body` */ bodyLg: design.body,
  /** @deprecated use `strong` */ bodyStrong: design.strong,
  /** @deprecated use `tab` (the smallest size of the app) */ micro: design.tab,
};
export type TypeKey = keyof typeof type;

/** One-off text style in the body family: `font(600, 13, 16)`. Numbers tabular like the scale. */
export const font = (weight: FontWeight, fontSize: number, lineHeight: number): TypeStyle => tnum({ fontFamily: FONT_FAMILY[weight], fontSize, lineHeight });

// ---------------------------------------------------------------- space, radius, size, shadow

/** space[1|2|3|4|5|6|8] — 4 · 8 · 12 · 16 (screen edge) · 20 (sheet, dialog) · 24 · 32. */
export const space = gen.space;
/** radius.sm 12 (fields, menus) · md 16 (tiles, cards, toasts) · lg 28 (sheets, dialogs) · full 999 (buttons, chips). */
export const radius = {
  ...gen.radius,
  /** @deprecated use `md` */ card: gen.radius.md,
  /** @deprecated use `lg` */ sheet: gen.radius.lg,
  /** @deprecated use `full` */ pill: gen.radius.full,
} as const;
/**
 * size.tap 48 · buttonH 52 · play 56 · record 96 · tileH 96 (tokens.json); appBar 56 · tabBar 64 · icon 24 (measured on the
 * mockup's frames: `.top`, `.tabs`, `.i`).
 */
export const size = { ...gen.size, appBar: 56, tabBar: 64, icon: 24, /** @deprecated use `tap` */ tapMin: gen.size.tap } as const;

/** CSS strings for React Native's `boxShadow`. Only floating layers (sheet, dialog, menu, toast) have one; cards never. */
export interface Shadows {
  float: string;
  /** @deprecated use `float` */ sheet: string;
  /** @deprecated use `float` */ panel: string;
  /** @deprecated cards are flat: no shadow (kept so older screens compile) */ card: string;
}
const NO_SHADOW = '0 0 0 0 rgba(0,0,0,0)';
export const shadows: Record<Scheme, Shadows> = {
  light: { ...gen.shadows.light, sheet: gen.shadows.light.float, panel: gen.shadows.light.float, card: NO_SHADOW },
  dark: { ...gen.shadows.dark, sheet: gen.shadows.dark.float, panel: gen.shadows.dark.float, card: NO_SHADOW },
};
