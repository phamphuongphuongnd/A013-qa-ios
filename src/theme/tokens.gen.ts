/** GENERATED from design/design-system/tokens.json by assets/build/tokens.mjs — do not edit. */
export const palettes = {
  light: {
    bg: '#FBF8F3',
    surface: '#FFFFFF',
    surface2: '#F1ECE3',
    line: '#E4DDD1',
    ink: '#1D1916',
    ink2: '#645C53',
    ink3: '#C9BFB1',
    accent: '#FF5A3C',
    onAccent: '#21120D',
    accentText: '#B5311A',
    accentSoft: '#FFE3DB',
    inverse: '#1D1916',
    onInverse: '#FBF8F3',
    warning: '#8A5300',
    warningSoft: '#FDEBC8',
    error: '#B3173A',
    onError: '#FFFFFF',
    errorSoft: '#FBE2E6',
    character: '#B85C08',
    characterSoft: '#FDE9D3',
    machine: '#0B7A94',
    machineSoft: '#D8F0F5',
    places: '#4E7526',
    placesSoft: '#E6F0D9',
    devices: '#857000',
    devicesSoft: '#F6EEC6',
    weird: '#B02F86',
    weirdSoft: '#FBE1F1',
    scrim: 'rgba(24, 18, 14, 0.5)',
  },
  dark: {
    bg: '#121217',
    surface: '#1D1D24',
    surface2: '#2A2A33',
    line: '#34343F',
    ink: '#F5F2EC',
    ink2: '#B0ACB4',
    ink3: '#54535F',
    accent: '#FF5A3C',
    onAccent: '#21120D',
    accentText: '#FF9A82',
    accentSoft: '#45211A',
    inverse: '#F5F2EC',
    onInverse: '#17171C',
    warning: '#F5BE5B',
    warningSoft: '#3C2E12',
    error: '#FF6B81',
    onError: '#2B0710',
    errorSoft: '#451722',
    character: '#FFAD5C',
    characterSoft: '#3D2A16',
    machine: '#5FD0EA',
    machineSoft: '#14353E',
    places: '#A5D177',
    placesSoft: '#26351A',
    devices: '#E2C94A',
    devicesSoft: '#37310F',
    weird: '#FF8FD2',
    weirdSoft: '#41203A',
    scrim: 'rgba(0, 0, 0, 0.62)',
  },
} as const;

export const type = {
  timer: { fontFamily: 'Gabarito-SemiBold', fontSize: 76, lineHeight: 80, letterSpacing: -0.76 },
  display: { fontFamily: 'Gabarito-Bold', fontSize: 30, lineHeight: 36, letterSpacing: -0.3 },
  title: { fontFamily: 'Gabarito-Bold', fontSize: 22, lineHeight: 28 },
  headline: { fontFamily: 'Gabarito-SemiBold', fontSize: 18, lineHeight: 24 },
  body: { fontFamily: 'Figtree-Medium', fontSize: 15, lineHeight: 22 },
  strong: { fontFamily: 'Figtree-SemiBold', fontSize: 15, lineHeight: 20 },
  label: { fontFamily: 'Figtree-SemiBold', fontSize: 13, lineHeight: 16 },
  caption: { fontFamily: 'Figtree-Medium', fontSize: 13, lineHeight: 18 },
  tab: { fontFamily: 'Figtree-SemiBold', fontSize: 12, lineHeight: 16 },
} as const;

export const space = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
} as const;

export const radius = {
  sm: 12,
  md: 16,
  lg: 28,
  full: 999,
} as const;

export const size = {
  tap: 48,
  buttonH: 52,
  play: 56,
  record: 96,
  tileH: 96,
} as const;

export const shadows = {
  light: {
    float: '0 8px 28px rgba(40, 28, 18, 0.16)',
  },
  dark: {
    float: '0 8px 28px rgba(0, 0, 0, 0.5)',
  },
} as const;
