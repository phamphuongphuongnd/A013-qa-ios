/**
 * S-09 Set as ringtone (Android only, product.md §3.8): "Use as…" · Ringtone / Notification sound / Alarm sound · "Saved
 * to your phone's sounds. You choose it in Settings." · clip > 30 s: the warning band, and a tap asks "Ringtones play the
 * first 30 seconds" ("Cancel" | "Save anyway") over the clip screen (mockup `ring-confirm`). Done: "Saved to your phone's
 * ringtones" · "Open sound settings" · "Done". Error: "Couldn't save the sound. Try again." · "Try again".
 */
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Clip } from '@/data/clips';
import * as audioIO from '@/engine/audioIO';
import { t } from '@/i18n';
import { useTheme } from '@/theme';
import { Button, ConfirmDialog, Icon, Sheet, Spinner, Txt, type IconName, type SheetHandle } from '@/ui';

import { modalGone } from '../settings/afterModal';
import { SOUND_LABEL } from './labels';

/** Ringtones play the first 30 seconds (product.md §3.8). */
export const RINGTONE_MAX_MS = 30_000;

const KINDS: readonly { kind: audioIO.SoundKind; icon: IconName }[] = [
  { kind: 'ringtone', icon: 'phone' },
  { kind: 'notification', icon: 'info' },
  { kind: 'alarm', icon: 'timer' },
];

type Phase = 'pick' | 'confirm' | 'saving' | 'done' | 'error';

/** The M4A that goes to the phone: a voice is one already; an original (WAV) is encoded first. */
async function writeSound(clip: Clip, kind: audioIO.SoundKind): Promise<void> {
  let m4a = clip.file;
  if (!clip.file.endsWith('.m4a')) {
    m4a = `tmp/ringtone-${clip.id}.m4a`;
    await audioIO.encodeM4a(clip.file, m4a);
  }
  await audioIO.saveAsSound(m4a, kind, clip.name);
}

export function RingtoneSheet({ clip, onClose }: { clip: Clip | null; onClose: () => void }) {
  return clip ? <Flow key={clip.id} clip={clip} onClose={onClose} /> : null;
}

function Flow({ clip, onClose }: { clip: Clip; onClose: () => void }) {
  const { colors } = useTheme();
  const [phase, setPhase] = useState<Phase>('pick');
  const kind = useRef<audioIO.SoundKind>('ringtone');
  const busy = useRef(false);
  const sheet = useRef<SheetHandle>(null);
  const close = () => sheet.current?.close();
  const long = clip.durationMs > RINGTONE_MAX_MS;

  const save = async () => {
    if (busy.current) return;
    busy.current = true;
    setPhase('saving');
    try {
      await writeSound(clip, kind.current);
      setPhase('done');
    } catch {
      setPhase('error');
    } finally {
      busy.current = false;
    }
  };
  const choose = (k: audioIO.SoundKind) => {
    kind.current = k;
    if (!long) return void save();
    // The question is drawn over the clip screen: the sheet goes first (iOS presents one at a time).
    setPhase('confirm');
  };

  const sheetUp = phase !== 'confirm';
  let content;
  if (phase === 'pick') {
    content = (
      <View testID="ring-pick">
        {long ? (
          <View style={[styles.band, { backgroundColor: colors.dangerSoft }]} testID="ring-long">
            <Icon name="alert" size={20} color={colors.dangerInk} />
            <Txt variant="bodyStrong" style={styles.flex}>
              {t('clips:s09.long')}
            </Txt>
          </View>
        ) : null}
        <View style={styles.rows}>
          {KINDS.map(({ kind: k, icon }) => (
            <Pressable key={k} onPress={() => choose(k)} accessibilityRole="button" style={styles.row} testID={`ring-${k}`}>
              <Icon name={icon} size={24} color={colors.ink} />
              <Txt variant="bodyStrong" style={styles.flex}>
                {SOUND_LABEL[k]()}
              </Txt>
              <Icon name="right" size={20} color={colors.inkMuted} />
            </Pressable>
          ))}
        </View>
        <Txt variant="caption" color="inkMuted" style={styles.hint}>
          {t('clips:s09.hint')}
        </Txt>
      </View>
    );
  } else if (phase === 'saving') {
    content = (
      <View style={styles.result} testID="ring-saving">
        <Spinner />
      </View>
    );
  } else if (phase === 'done') {
    content = (
      <View testID="ring-done">
        <View style={styles.result}>
          <View style={[styles.badge, { backgroundColor: colors.accentSoft }]}>
            <Icon name="check" size={28} color={colors.accentInk} />
          </View>
          <Txt variant="title" align="center" accessibilityRole="header" accessibilityLiveRegion="polite">
            {t('clips:s09.done')}
          </Txt>
        </View>
        <Button
          label={t('clips:s09.openSettings')}
          block
          onPress={() => {
            audioIO.openSoundSettings();
            close();
          }}
          testID="ring-open-settings"
        />
        <Button label={t('clips:s09.close')} variant="text" block onPress={close} style={styles.gap} testID="ring-close" />
      </View>
    );
  } else {
    content = (
      <View testID="ring-error">
        <View style={styles.result}>
          <View style={[styles.badge, { backgroundColor: colors.dangerSoft }]}>
            <Icon name="alert" size={28} color={colors.dangerInk} />
          </View>
          <Txt variant="title" align="center" accessibilityRole="header" accessibilityLiveRegion="polite">
            {t('clips:s09.error')}
          </Txt>
        </View>
        <Button label={t('clips:s09.tryAgain')} block onPress={() => void save()} testID="ring-retry" />
      </View>
    );
  }

  return (
    <>
      <Sheet ref={sheet} visible={sheetUp} onClose={onClose} title={phase === 'pick' ? t('clips:s09.title') : undefined} testID="ring-sheet">
        {content}
      </Sheet>
      <ConfirmDialog
        visible={phase === 'confirm'}
        title={t('clips:s09.long')}
        confirmLabel={t('clips:s09.saveAnyway')}
        cancelLabel={t('clips:s09.cancel')}
        onCancel={onClose}
        onConfirm={() => void modalGone().then(save)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  band: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, marginTop: 6 },
  rows: { marginHorizontal: -20, marginTop: 8 },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20 },
  hint: { paddingTop: 8, paddingBottom: 8 },
  result: { alignItems: 'center', gap: 14, paddingTop: 12, paddingBottom: 24 },
  badge: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  gap: { marginTop: 4 },
});
