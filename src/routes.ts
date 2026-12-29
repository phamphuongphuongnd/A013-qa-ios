import type { Href } from 'expo-router';

/**
 * Every link between screens goes through these builders — never a hand-written path in a screen. Query values arrive
 * as strings (`useLocalSearchParams`); parse with `parseId`. Two tabs (Record, My clips) + the stack above them
 * (product.md §4); app/ files follow this table.
 */
export type Id = number | string;

type Query = Record<string, string | number | boolean | undefined>;

export function withQuery(path: string, query?: Query): Href {
  const parts = Object.entries(query ?? {})
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return (parts.length ? `${path}?${parts.join('&')}` : path) as Href;
}

export const routes = {
  // ── Tabs ──────────────────────────────────────────────────────────────
  /** Record — tab 1, also the app's home `/` (S-03). */
  home: () => '/' as Href,
  /** My clips — tab 2 (S-11). */
  clips: () => '/clips' as Href,

  // ── Stack ─────────────────────────────────────────────────────────────
  /** First open. */
  onboarding: () => '/onboarding' as Href,

  /** S-04 Recording (full screen over the tabs). Owner of the screen: lane U1. */
  recording: () => '/recording' as Href,
  /** S-10 Importing a picked file / video. `uri` = picker result, `kind` = file | video. Lane U1. */
  importing: (uri: string, kind: 'file' | 'video') => withQuery('/importing', { uri, kind }),
  /** S-05 Studio for an ORIGINAL (a voice opens Studio with its source + settings). `silent` (Recording, a take that
   * never passed the level threshold) → `?silent=1`, Studio shows the "couldn't hear anything" strip. Lane U2. */
  studio: (originalId: Id, fromVoiceId?: Id, silent?: boolean) =>
    withQuery(`/studio/${originalId}`, { from: fromVoiceId, silent: silent ? 1 : undefined }),
  /** S-07 Clip detail. Lane U3. */
  clip: (id: Id) => `/clip/${id}` as Href,
  /** S-08 Make video for a clip. Lane U3. */
  video: (id: Id) => `/video/${id}` as Href,

  // ── Settings (⚙ on Record, S-12) and its sub-pages ───────────────────
  settings: () => '/settings' as Href,
  about: () => '/settings/about' as Href,
  deleteAll: () => '/settings/delete-all' as Href,
  /** S-13 "Open-source licenses". Lane U3. */
  licenses: () => '/settings/licenses' as Href,

  // ── Development builds only ───────────────────────────────────────────
  /** Every route above with sample params (dev / QA). */
  devRoutes: () => '/dev' as Href,
} as const;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Route param → row id. Returns null for missing or malformed values. */
export function parseId(value: string | string[] | undefined): number | null {
  const v = first(value);
  if (!v || !/^\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
