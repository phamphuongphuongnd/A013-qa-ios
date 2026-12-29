import { useFonts } from 'expo-font';

import { FONT_FAMILY } from './tokens';

/**
 * The four static font files (assets/fonts, SIL OFL 1.1, copied from @expo-google-fonts by assets/build/fonts.py). They
 * are also embedded at build time by the expo-font config plugin (app.json), so on a release build `useFonts` resolves
 * at once; in development it loads them.
 */
export const FONT_ASSETS = {
  [FONT_FAMILY.display]: require('../../assets/fonts/Gabarito-Bold.ttf'),
  [FONT_FAMILY.displaySemi]: require('../../assets/fonts/Gabarito-SemiBold.ttf'),
  [FONT_FAMILY[500]]: require('../../assets/fonts/Figtree-Medium.ttf'),
  [FONT_FAMILY[600]]: require('../../assets/fonts/Figtree-SemiBold.ttf'),
} as const;

/**
 * True once the fonts can be drawn. A load error also counts as ready: the text falls back to the system font
 * rather than the app staying on the splash (never a blank start).
 */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts(FONT_ASSETS);
  if (error) console.warn('[fonts] load failed, using system font');
  return loaded || !!error;
}
