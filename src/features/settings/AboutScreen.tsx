/**
 * S-13 About (mockup `about`): app icon · "Warblebox: Voice Changer" · "Good to know" (the 3 lines of S-01 page 3) ·
 * the privacy sentence · "Open-source licenses" → list · "Version 1.0.0". No privacy-policy link (studio rule 18/12).
 */
import { Image, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { push } from '@/navigation/push';
import { routes } from '@/routes';
import { useTheme } from '@/theme';
import { Card, ListGroup, ListRow, Txt } from '@/ui';

import { PageScroll } from './page';
import { appVersion } from './version';

const ICON = require('../../../assets/images/icon.png');
const GOOD = ['settings:s13.good1', 'settings:s13.good2', 'settings:s13.good3'] as const;

export function AboutScreen() {
  const { colors, shadows } = useTheme();
  return (
    <PageScroll testID="about">
      <View style={styles.head}>
        <View style={[styles.icon, { boxShadow: shadows.card }]}>
          <Image source={ICON} style={styles.icon} accessible={false} />
        </View>
        <Txt variant="title" accessibilityRole="header" align="center" style={styles.name}>
          {t('settings:s13.name')}
        </Txt>
      </View>
      <Card style={styles.card}>
        <Txt variant="title" accessibilityRole="header">
          {t('settings:s13.good')}
        </Txt>
        {GOOD.map((k) => (
          <View key={k} style={styles.line}>
            <View style={[styles.dot, { backgroundColor: colors.primary }]} />
            <Txt variant="bodyStrong" style={styles.flex}>
              {t(k)}
            </Txt>
          </View>
        ))}
      </Card>
      <Txt style={styles.privacy}>{t('settings:s13.privacy')}</Txt>
      <ListGroup>
        <ListRow title={t('settings:s13.licenses')} chevron onPress={() => push(routes.licenses())} testID="row-licenses" />
      </ListGroup>
      <Txt variant="caption" color="inkMuted" align="center" style={styles.version}>
        {t('settings:s13.version', { version: appVersion().version })}
      </Txt>
    </PageScroll>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  head: { alignItems: 'center', paddingTop: 12, paddingBottom: 24, gap: 14 },
  icon: { width: 80, height: 80, borderRadius: 18 },
  name: { marginTop: 0 },
  card: { gap: 14, paddingVertical: 20 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 8 },
  privacy: { paddingTop: 20, paddingBottom: 16 },
  version: { paddingVertical: 16 },
});
