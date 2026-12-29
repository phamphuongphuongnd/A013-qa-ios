import type { Href } from 'expo-router';

import { routes } from '@/routes';

/**
 * Where an unknown path goes (a typed link such as `warblebox://home`): never a blank page that Back closes. Known names
 * land on their tab; anything else on Home. STARTER: aliases of the app's own tabs.
 */
const ALIASES: Record<string, () => Href> = {
  record: routes.home,
  clips: routes.clips,
  settings: routes.settings,
};

export function notFoundTarget(pathname: string, onboarded: boolean): Href {
  if (!onboarded) return routes.onboarding();
  const first = pathname.replace(/^\/+/, '').split(/[/?#]/)[0]?.toLowerCase() ?? '';
  return (ALIASES[first] ?? routes.home)();
}
