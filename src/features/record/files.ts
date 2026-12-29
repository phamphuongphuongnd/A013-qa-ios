/**
 * Stand-ins for facade calls the Record screens need but the contracts do not have yet.
 * - Deleting the file of a recording that is not kept (< 0.5 s, product.md §3.2) at once (J's start-up orphan sweep
 *   would get it only at the next launch). TODO(J): a data-facade call (`discardFile(rel)` or similar) — screens must
 *   not touch files themselves.
 */
import type { Href } from 'expo-router';
import { File, Paths } from 'expo-file-system';

import { routes, type Id } from '@/routes';

/** Deletes a file under the document dir; a missing file or an error is ignored (nothing to keep either way). */
export function deleteRelFile(rel: string): void {
  try {
    const f = new File(Paths.document, rel);
    if (f.exists) f.delete();
  } catch {
    // Left behind at worst; the data lane's housekeeping can sweep orphans.
  }
}

/** Studio for a new original; `silent` → `?silent=1` (Studio shows the "couldn't hear anything" strip). */
export function studioHref(id: Id, silent: boolean): Href {
  return routes.studio(id, undefined, silent);
}
