/**
 * Whether My clips (S-11) is selecting rows. DOI-CHIEU a-4: the bottom tab bar hides while selecting.
 * ClipsScreen sets it; app/(tabs)/_layout.tsx reads it (src/navigation/TabsBar.tsx draws no TabBar / TabRail then, B-201).
 */
import { useSyncExternalStore } from 'react';

let selecting = false;
const listeners = new Set<() => void>();

export function setLibrarySelecting(on: boolean): void {
  if (on === selecting) return;
  selecting = on;
  listeners.forEach((l) => l());
}

export function useLibrarySelecting(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => selecting,
  );
}
