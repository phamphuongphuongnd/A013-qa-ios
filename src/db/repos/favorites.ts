/** Starred voices (Studio "★ Favorites"), newest pin first. Unknown ids (a voice removed in an update) are skipped. */
import { EFFECT_IDS, type EffectId } from '@/engine/types';

import { rawRows, rawRun, rawValue } from '../raw';
import type { AppDb } from '../types';

export function listFavorites(db: AppDb): EffectId[] {
  const known = new Set<string>(EFFECT_IDS);
  return rawRows<{ effect_id: string }>(db, 'select "effect_id" from "favorites" order by "pinned_at" desc, rowid desc')
    .map((r) => r.effect_id)
    .filter((e): e is EffectId => known.has(e));
}

/** Returns whether it is a favorite now. */
export function toggleFavoriteRow(db: AppDb, effect: EffectId, now: number): boolean {
  const on = !rawValue(db, 'select 1 from "favorites" where "effect_id" = ?', [effect]);
  if (on) rawRun(db, 'insert into "favorites" ("effect_id", "pinned_at") values (?, ?)', [effect, now]);
  else rawRun(db, 'delete from "favorites" where "effect_id" = ?', [effect]);
  return on;
}
