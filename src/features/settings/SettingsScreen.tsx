/**
 * S-12 Settings (pushed from the ⚙ on Record, mockup `settings`): Appearance (System / Light / Dark) · Storage "214 MB
 * used" · "Delete all clips" (red, asks with DELETE, product.md §3.9) · "About Warblebox" · "Version 1.0.0".
 * The frame's App lock and "Show tips again" are not used by Warblebox (app.json withAppLock disabled).
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useClips, useStorageSummary } from '@/data/clips';
import { useSettings } from '@/db/app';
import { THEME_MODES, type ThemeMode } from '@/db/repos/settings';
import { t } from '@/i18n';
import { push } from '@/navigation/push';
import { routes } from '@/routes';
import { setThemeMode } from '@/theme/preference';
import { Card, IconText, ListGroup, ListRow, Segmented, showToast, Txt } from '@/ui';

import { formatBytes } from '../clips/format';
import { DeleteAllDialog } from './DeleteAllDialog';
import { PageScroll } from './page';
import { appVersion } from './version';

const MODE: Record<ThemeMode, () => string> = {
  system: () => t('settings:s12.themeSystem'),
  light: () => t('settings:s12.themeLight'),
  dark: () => t('settings:s12.themeDark'),
};

/** `askDeleteAll`: the delete-all route (routes.deleteAll) opens Settings with the question already up. */
export function SettingsScreen({ askDeleteAll = false }: { askDeleteAll?: boolean }) {
  const s = useSettings();
  const summary = useStorageSummary();
  const clips = useClips();
  const [asking, setAsking] = useState(askDeleteAll);

  const pickTheme = (mode: ThemeMode) => {
    try {
      setThemeMode(mode);
    } catch {
      showToast({ message: t('settings:s19.failed'), tone: 'error' });
    }
  };

  return (
    <View style={styles.flex}>
      <PageScroll testID="settings" style={styles.page}>
        <Card style={styles.card}>
          <IconText icon="palette" variant="bodyStrong">
            {t('settings:s12.appearance')}
          </IconText>
          <Segmented
            options={THEME_MODES.map((m) => ({ value: m, label: MODE[m]() }))}
            value={s.themeMode}
            onChange={pickTheme}
            accessibilityLabel={t('settings:s12.appearance')}
            style={styles.segmented}
          />
        </Card>
        <ListGroup style={styles.group}>
          <ListRow icon="storage" title={t('settings:s12.storage')} subtitle={t('settings:s12.used', { size: formatBytes(summary.bytes) })} testID="row-storage" />
          <ListRow icon="trash" title={t('settings:s12.deleteAll')} danger onPress={() => setAsking(true)} testID="row-delete-all" />
        </ListGroup>
        <ListGroup style={styles.group}>
          <ListRow icon="info" title={t('settings:s12.about')} chevron onPress={() => push(routes.about())} testID="row-about" />
        </ListGroup>
        <View style={styles.flex} />
        <Txt variant="caption" color="inkMuted" align="center" style={styles.version} testID="settings-version">
          {t('settings:s12.version', { version: appVersion().version })}
        </Txt>
      </PageScroll>

      <DeleteAllDialog
        visible={asking}
        clips={clips}
        onClose={() => setAsking(false)}
        onDeleted={() => {
          setAsking(false);
          showToast({ message: t('settings:deleteAll.done') });
          // Mockup: the emptied library ("No clips yet").
          router.dismissTo(routes.clips());
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { flexGrow: 1, paddingTop: 8 },
  card: { gap: 12 },
  segmented: { alignSelf: 'stretch' },
  group: { marginTop: 16 },
  version: { paddingTop: 24 },
});
