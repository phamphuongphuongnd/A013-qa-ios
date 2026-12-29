import { useLocalSearchParams } from 'expo-router';

import { DEMO_KINDS, type DemoKind } from '@/features/studio/demoEngine';
import { StudioScreen } from '@/features/studio/StudioScreen';
import { parseId } from '@/routes';

/**
 * S-05 Studio for an original: `/studio/<originalId>?from=<voiceId>` (routes.studio). `silent=1` (Recording, after a take
 * whose peak never passed the threshold) shows the "couldn't hear anything" strip. Dev builds: `&demo=play|slow|fail|silent`.
 */
export default function StudioRoute() {
  const { id, from, silent, demo } = useLocalSearchParams<{ id: string; from?: string; silent?: string; demo?: string }>();
  const kind = __DEV__ && DEMO_KINDS.includes(demo as DemoKind) ? (demo as DemoKind) : null;
  return <StudioScreen originalId={parseId(id)} fromVoiceId={parseId(from)} silent={silent === '1' || silent === 'true'} demo={kind} />;
}
