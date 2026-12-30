/**
 * The tab bar (phone) or rail (from 600 dp) of app/(tabs)/_layout.tsx. Hidden while My clips selects rows (DOI-CHIEU a-4,
 * B-201): the selection's own bar takes the bottom, and a tap on a tab mid-selection would leave it half-done.
 */
import { useLibrarySelecting } from '@/features/clips/selecting';
import { TabBar, TabRail } from '@/ui';

export function TabsBar({ rail, active, onSelect }: { rail: boolean; active: string; onSelect: (name: string) => void }) {
  const selecting = useLibrarySelecting();
  if (selecting) return null;
  return rail ? <TabRail active={active} onSelect={onSelect} /> : <TabBar active={active} onSelect={onSelect} />;
}
