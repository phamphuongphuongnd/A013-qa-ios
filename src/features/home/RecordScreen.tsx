import { View } from 'react-native';

import { t } from '@/i18n';
import { push } from '@/navigation/push';
import { routes } from '@/routes';
import { EmptyState, IconButton, TabHeader } from '@/ui';

/**
 * Record (tab 1, product.md S-03). STARTER frame stand-in: the real screen (big record button, timer, live wave) comes with
 * the mockup (lane U1). Settings opens from the ⚙ in its header (product.md: no Settings tab).
 */
export function RecordScreen() {
  return (
    <View style={{ flex: 1 }}>
      <TabHeader
        title={t('home:record.title')}
        right={<IconButton icon="gear" accessibilityLabel={t('home:openSettings')} onPress={() => push(routes.settings())} testID="open-settings" />}
      />
      <EmptyState icon="sparkle" title={t('home:record.title')} body={t('home:comingSoon')} />
    </View>
  );
}
