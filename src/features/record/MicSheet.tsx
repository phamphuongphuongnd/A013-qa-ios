/**
 * S-02 Microphone — the explanation BEFORE the system question (shown the first time the record button is tapped,
 * never at launch), and its "access is off" form when the system will not ask again (product.md S-02, §6).
 * Buttons close the sheet first; what they do runs after it slid away (`onClosed(action)`), so no screen or system
 * picker opens under a sheet still on its way out (iOS "presentation in progress").
 */
import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Button, Sheet, Txt, type SheetHandle } from '@/ui';

import { IconDisc, MicArt } from './parts';
import { useLook } from './look';

export type MicSheetKind = 'ask' | 'off';
export type MicSheetAction = 'allow' | 'settings' | 'file' | null;

export function MicSheet({ kind, onClosed }: { kind: MicSheetKind | null; onClosed: (action: MicSheetAction) => void }) {
  const l = useLook();
  const ref = useRef<SheetHandle>(null);
  const action = useRef<MicSheetAction>(null);
  const close = (a: MicSheetAction) => {
    action.current = a;
    ref.current?.close();
  };
  const closed = () => {
    const a = action.current;
    action.current = null;
    onClosed(a);
  };
  return (
    <Sheet
      visible={kind !== null}
      ref={ref}
      onClose={closed}
      testID={kind === 'off' ? 'mic-off-sheet' : 'mic-sheet'}
      footer={
        kind === 'off' ? (
          <>
            <Button block label={t('record:s02.openSettings')} onPress={() => close('settings')} testID="mic-open-settings" />
            <Button block variant="secondary" wbIcon="folderOpen" label={t('record:s02.openFile')} onPress={() => close('file')} testID="mic-open-file" />
          </>
        ) : (
          <>
            <Button block label={t('record:s02.allow')} onPress={() => close('allow')} testID="mic-allow" />
            <Button block variant="text" label={t('record:s02.notNow')} onPress={() => close(null)} testID="mic-not-now" />
          </>
        )
      }
    >
      {kind === 'off' ? (
        <View style={styles.off}>
          <IconDisc icon="micOff" bg={l.surface2} fg={l.ink} />
          <Txt variant="title" accessibilityRole="header">
            {t('record:s02.offTitle')}
          </Txt>
          <Txt style={{ color: l.ink2 }}>{t('record:s02.offBody')}</Txt>
        </View>
      ) : (
        <View style={styles.ask}>
          <MicArt />
          <Txt variant="title" align="center" accessibilityRole="header">
            {t('record:s02.title')}
          </Txt>
          <Txt align="center" style={{ color: l.ink2 }}>
            {t('record:s02.body')}
          </Txt>
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  ask: { alignItems: 'center', gap: 8, paddingTop: 8 },
  off: { gap: 8, paddingTop: 4 },
});
