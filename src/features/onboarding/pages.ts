/**
 * STARTER — the onboarding CONTENT: the part an app replaces (README "Onboarding: thay nội dung"). The pager, Skip, Back,
 * dots, the "seen" flag and the layouts for large text / short screens / tablets live in OnboardingScreen.tsx and stay.
 */
import { t } from '@/i18n';
import type { IconName } from '@/ui';

import type { OnboardingArtId } from './art';

/**
 * The block's switch. false = no onboarding at all: the first-open gate counts as passed (navigation/useOnboarded), the
 * app opens straight on Home, also after "Delete all data".
 */
export const ONBOARDING_ON = true;

export interface OnboardingPage {
  /** Stable id: testIDs (`onboarding-page-<key>`) and React keys. */
  key: string;
  /** Drawn in a soft disc above the title (decorative: hidden from screen readers — the text says it all). */
  icon: IconName;
  /** Functions, so a language change shows at once (keys in src/i18n/en/onboarding.json → pages). */
  title: () => string;
  body: () => string;
  /** The page's own picture (./art.tsx) in place of the icon disc: fills the space above the title. */
  art?: OnboardingArtId;
  /** A dotted list in place of the body (S-01 page 3, "Good to know"). */
  lines?: () => readonly string[];
  /** Optional text button under the body (A001 "See what it detects"; a page that opens a screen or asks for something). */
  action?: { label: () => string; onPress: () => void };
}

/** At least one page; the last one ends with "Let’s go" (product.md S-01; the honest page says what the app can't do). */
export const ONBOARDING_PAGES: readonly OnboardingPage[] = [
  { key: 'voices', icon: 'sparkle', art: 'voices', title: () => t('onboarding:pages.voices.title'), body: () => t('onboarding:pages.voices.body') },
  { key: 'share', icon: 'share', art: 'share', title: () => t('onboarding:pages.share.title'), body: () => t('onboarding:pages.share.body') },
  {
    key: 'honest',
    icon: 'shield',
    art: 'honest',
    title: () => t('onboarding:pages.honest.title'),
    body: () => t('onboarding:pages.honest.body'),
    lines: () => [t('onboarding:pages.honest.line1'), t('onboarding:pages.honest.line2'), t('onboarding:pages.honest.line3')],
  },
];
