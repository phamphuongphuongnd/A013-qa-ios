/**
 * S-03 Record — tab 1, the app's home (product.md S-03, §3.2, §3.3, §3.6). Record button (first tap → S-02 sheet, never
 * at launch; denied for good → "access is off" sheet; < 60 MB free → "Not enough storage"), "Open a file", "Choose a
 * video", the 3 newest clips, ⚙ → Settings. On the first open after a kill mid-recording: "We recovered your last recording".
 */
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { freeBytes, getMicPermission, openAppSettings, requestMicPermission } from '@/engine/audioIO';
import { takeRecoveredRecording } from '@/data/clips';
import { modalGone } from '@/features/settings/afterModal';
import { t } from '@/i18n';
import { push } from '@/navigation/push';
import { routes } from '@/routes';
import { atLeastScale, firstContentShown } from '@/theme';
import { Button, ConfirmDialog, IconButton, showToast, Txt } from '@/ui';
import { RecordButton, StatusDisc } from '@/ui/wb';

import { LogoMark } from './art';
import { useLook } from './look';
import { MicSheet, type MicSheetAction, type MicSheetKind } from './MicSheet';
import { chooseVideo, openFile } from './pickers';
import { Recent } from './RecentClips';
import { canStartRecording, micStep } from './rules';

export function RecordScreen() {
  const l = useLook();
  const insets = useSafeAreaInsets();
  // The two picker buttons go under each other when large text would wrap them into tall boxes.
  const { fontScale } = useWindowDimensions();
  const stacked = atLeastScale(fontScale, 1.5);
  const [sheet, setSheet] = useState<MicSheetKind | null>(null);
  const [noSpace, setNoSpace] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    let alive = true;
    void takeRecoveredRecording().then((clip) => {
      if (alive && clip) showToast({ message: t('record:s03.recovered'), tone: 'success' });
    });
    return () => {
      alive = false;
    };
  }, []);

  /** Free space first (§3.3: under 60 MB nothing starts), then S-04. */
  const startRecording = async () => {
    const free = await freeBytes().catch(() => Number.POSITIVE_INFINITY);
    if (!canStartRecording(free)) {
      setNoSpace(true);
      return;
    }
    push(routes.recording());
  };

  const onRecord = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const step = micStep(await getMicPermission().catch(() => 'undetermined' as const));
      if (step === 'record') await startRecording();
      else setSheet(step === 'blocked' ? 'off' : 'ask');
    } finally {
      busy.current = false;
    }
  };

  const onSheetClosed = async (action: MicSheetAction) => {
    setSheet(null);
    if (action === 'settings') openAppSettings();
    // B-400: iOS drops a picker presented while the sheet's window is still going away (from S-03 itself it opened).
    else if (action === 'file') await modalGone().then(() => openFile());
    else if (action === 'allow') {
      const p = await requestMicPermission().catch(() => 'denied' as const);
      if (p === 'granted') await startRecording();
      // Denied: back on Record, files still open; the next tap explains again (or says it is off for good).
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: l.bg, paddingTop: insets.top }]} onLayout={firstContentShown} testID="record-screen">
      <View style={styles.top}>
        <View style={styles.brand}>
          <LogoMark size={30} bubble={l.accent} line={l.onAccent} />
          <Txt variant="title" accessibilityRole="header" maxFontSizeMultiplier={1.5}>
            {t('common:appName')}
          </Txt>
        </View>
        <IconButton icon="gear" accessibilityLabel={t('record:s03.settings')} onPress={() => push(routes.settings())} testID="open-settings" />
      </View>
      <ScrollView style={styles.flex} contentContainerStyle={styles.scroll} bounces={false}>
        <View style={styles.middle}>
          <View style={styles.recWrap}>
            <RecordButton onPress={() => void onRecord()} accessibilityLabel={t('record:s03.record')} testID="record-button" />
          </View>
          <View style={styles.caption}>
            <Txt variant="title" align="center">
              {t('record:s03.tapToRecord')}
            </Txt>
            <Txt variant="caption" align="center" style={{ color: l.ink2 }}>
              {t('record:s03.upTo')}
            </Txt>
          </View>
          <View style={[styles.pickers, stacked && styles.pickersStacked]} testID={stacked ? 'pickers-stacked' : 'pickers'}>
            <Button variant="secondary" block wbIcon="folderOpen" label={t('record:s03.openFile')} onPress={() => void openFile()} testID="open-file" style={stacked ? null : styles.half} />
            <Button variant="secondary" block wbIcon="clapperboard" label={t('record:s03.chooseVideo')} onPress={() => void chooseVideo()} testID="choose-video" style={stacked ? null : styles.half} />
          </View>
        </View>
        <Recent />
      </ScrollView>
      <MicSheet kind={sheet} onClosed={(a) => void onSheetClosed(a)} />
      <ConfirmDialog
        visible={noSpace}
        single
        icon={<StatusDisc icon="hardDrive" tone="warning" />}
        title={t('record:s03.noSpaceTitle')}
        body={t('record:s03.noSpaceBody')}
        confirmLabel={t('record:ok')}
        onConfirm={() => setNoSpace(false)}
        onCancel={() => setNoSpace(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  top: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4 },
  brand: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  scroll: { flexGrow: 1, width: '100%', maxWidth: 600, alignSelf: 'center' },
  middle: { flexGrow: 1, justifyContent: 'center', paddingBottom: 8 },
  recWrap: { marginTop: -20, marginBottom: -22 },
  caption: { gap: 2, paddingHorizontal: 16 },
  pickers: { flexDirection: 'row', gap: 8, paddingTop: 24, paddingHorizontal: 16 },
  pickersStacked: { flexDirection: 'column' },
  half: { flexGrow: 1, flexBasis: 0, minWidth: 0 },
});
