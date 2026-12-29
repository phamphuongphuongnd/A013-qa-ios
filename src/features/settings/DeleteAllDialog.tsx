/**
 * "Delete all clips?" (S-12, product.md §3.9, mockup `delAll`): what goes · "Ringtones you saved stay on your phone" · type
 * DELETE · "Cancel" | "Delete all". Until the word is there the button is a plain outline one that answers a tap with what
 * is missing — never a dimmed red label (STARTER B-12). Deletes every clip (voices, videos and files with them) once.
 */
import { useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { deleteClips, type Clip } from '@/data/clips';
import { t } from '@/i18n';
import { useTheme } from '@/theme';
import { Button, DialogLayer, TextField, Txt, useFocusOnOpen, type TextInputRef } from '@/ui';
import { dialogStacked } from '@/ui/Overlays';
import { overlayShown } from '@/ui/overlayEvents';
import { OverlayTop } from '@/ui/overlayTop';

import * as player from '../clips/player';

/** The word must be typed as shown; spaces around it are forgiven. */
export const deleteWordTyped = (typed: string) => typed.trim() === t('settings:deleteAll.word');

export function DeleteAllDialog({ visible, clips, onClose, onDeleted }: { visible: boolean; clips: readonly Clip[]; onClose: () => void; onDeleted: () => void }) {
  return visible ? <Open clips={clips} onClose={onClose} onDeleted={onDeleted} /> : null;
}

function Open({ clips, onClose, onDeleted }: { clips: readonly Clip[]; onClose: () => void; onDeleted: () => void }) {
  const { colors, radius, shadows } = useTheme();
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const once = useRef(false);
  const input = useRef<TextInputRef | null>(null);
  useFocusOnOpen(input, true);
  const ok = deleteWordTyped(typed);
  const stacked = dialogStacked(fontScale, width);

  const run = async () => {
    if (!ok) return setError(t('settings:deleteAll.missing'));
    if (once.current) return;
    once.current = true;
    setBusy(true);
    player.stop();
    try {
      await deleteClips(clips.map((c) => c.id));
      onDeleted();
    } catch {
      once.current = false;
      setBusy(false);
      setError(t('settings:deleteAll.failed'));
    }
  };

  const cancel = busy ? undefined : onClose;
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={cancel} onShow={overlayShown}>
      <OverlayTop />
      <DialogLayer onCancel={cancel}>
        <View accessibilityViewIsModal style={[styles.card, { maxHeight: height - insets.top - insets.bottom - 32, backgroundColor: colors.surface, borderRadius: radius.lg, boxShadow: shadows.sheet }]} testID="delete-all">
          <ScrollView style={styles.shrink} contentContainerStyle={styles.text} bounces={false} keyboardShouldPersistTaps="handled">
          <Txt variant="title" accessibilityRole="header">
            {t('settings:deleteAll.title')}
          </Txt>
          <Txt color="inkMuted">{t('settings:deleteAll.body')}</Txt>
          <Txt variant="caption" color="inkMuted">
            {t('settings:deleteAll.kept')}
          </Txt>
          <TextField
            ref={input}
            label={t('settings:deleteAll.label')}
            value={typed}
            onChangeText={(v) => {
              setTyped(v);
              setError(null);
            }}
            error={error}
            placeholder={t('settings:deleteAll.word')}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            disabled={busy}
            returnKeyType="done"
            onSubmitEditing={() => void run()}
            style={styles.field}
            testID="delete-confirm"
          />
          </ScrollView>
          <View style={[styles.acts, stacked && styles.actsStacked]}>
            <Button variant="text" label={t('settings:deleteAll.cancel')} onPress={onClose} disabled={busy} block={stacked} testID="delete-cancel" />
            <Button variant={ok ? 'danger' : 'secondary'} label={t('settings:deleteAll.confirm')} onPress={() => void run()} loading={busy} block={stacked} testID="delete-everything" />
          </View>
        </View>
      </DialogLayer>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%', maxWidth: 420, padding: 22 },
  shrink: { flexShrink: 1 },
  text: { gap: 8 },
  field: { marginTop: 8 },
  acts: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 10 },
  actsStacked: { flexDirection: 'column' },
});
