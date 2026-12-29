import { View } from 'react-native';

import { t } from '@/i18n';
import { EmptyState, TabHeader } from '@/ui';

/** My clips (tab 2, product.md S-11). STARTER frame stand-in: the library list comes with the mockup (lane U2). */
export function ClipsScreen() {
  return (
    <View style={{ flex: 1 }}>
      <TabHeader title={t('home:clips.title')} />
      <EmptyState icon="library" title={t('home:clips.title')} body={t('home:comingSoon')} />
    </View>
  );
}
