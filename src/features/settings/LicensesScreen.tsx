/**
 * S-13 "Open-source licenses": the sound engine's libraries, then the app's; a row opens its license text (MIT: the
 * copyright line + the MIT text).
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { useTheme } from '@/theme';
import { GroupLabel, ListGroup, ListRow, Txt } from '@/ui';

import { APP_LICENSES, ENGINE_LICENSES, MIT_TEXT, OTHER_TEXT, type License } from './licenses';
import { PageScroll } from './page';

function Row({ item, open, onToggle }: { item: License; open: boolean; onToggle: () => void }) {
  const { colors } = useTheme();
  return (
    <View>
      <ListRow title={item.name} value={item.license} onPress={onToggle} testID={`license-${item.name}`} />
      {open ? (
        <View style={[styles.text, { backgroundColor: colors.surfaceSunken }]} testID={`license-text-${item.name}`}>
          {item.copyright ? <Txt variant="caption">{item.copyright}</Txt> : null}
          <Txt variant="caption" color="inkMuted">
            {item.license === 'MIT' ? MIT_TEXT : (OTHER_TEXT[item.license] ?? '')}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}

export function LicensesScreen() {
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (name: string) => setOpen((o) => (o === name ? null : name));
  return (
    <PageScroll testID="licenses">
      <Txt color="inkMuted" style={styles.lead}>
        {t('settings:licenses.lead')}
      </Txt>
      <GroupLabel>{t('settings:licenses.dsp')}</GroupLabel>
      <ListGroup>
        {ENGINE_LICENSES.map((l) => (
          <Row key={l.name} item={l} open={open === l.name} onToggle={() => toggle(l.name)} />
        ))}
      </ListGroup>
      <GroupLabel>{t('settings:licenses.app')}</GroupLabel>
      <ListGroup>
        {APP_LICENSES.map((l) => (
          <Row key={l.name} item={l} open={open === l.name} onToggle={() => toggle(l.name)} />
        ))}
      </ListGroup>
    </PageScroll>
  );
}

const styles = StyleSheet.create({
  lead: { paddingTop: 8, paddingBottom: 4 },
  text: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
});
