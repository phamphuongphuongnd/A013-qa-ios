import common from './en/common.json';
import home from './en/home.json';
import onboarding from './en/onboarding.json';
import settings from './en/settings.json';
import record from './en/record.json';
import studio from './en/studio.json';
import clips from './en/clips.json';

/**
 * One namespace per file so parallel sessions never edit the same JSON:
 * - common   — app name, tabs, shared actions, crash + database error screens. Add keys sparingly.
 * - home     — the two tabs (Record, My clips). STARTER: frame stand-ins until the mockup lands.
 * - onboarding — the onboarding block (src/features/onboarding): Skip / Next / Back + the pages' texts (the app's own).
 * - settings — Settings, Privacy & about, Delete all, licenses (lane U3).
 * - record   — S-02 mic sheet, S-03 Record, S-04 Recording, S-10 Importing (lane U1).
 * - studio   — S-05 Studio + sheets, S-06 Name sheet (lane U2).
 * - clips    — S-07 Clip, S-08 Video, S-09 Ringtone, S-11 My clips (lane U3).
 * Keys inside a namespace: `s<NN>.<key>` per screen (or a screen name), shared ones under a plain group.
 * A new language = a new folder next to `en/` with the same files, added below.
 */
export const resources = {
  en: { common, home, settings, onboarding, record, studio, clips },
} as const;

export const namespaces = ['common', 'home', 'settings', 'onboarding', 'record', 'studio', 'clips'] as const;
export type Namespace = (typeof namespaces)[number];
export const defaultNS = 'common' satisfies Namespace;
