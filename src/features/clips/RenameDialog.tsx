/**
 * "Rename" (S-07 title tap / "⋯", S-11 "⋯"): name field + "Cancel" / "Save". Save stays pressable and says what is
 * missing (mobile-bug-patterns "nút Lưu disabled im lặng"); a double tap renames once.
 */
import { useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import { renameClip, type Clip } from '@/data/clips';
import { t } from '@/i18n';
import { ConfirmDialog, showToast, TextField, useFocusOnOpen, type TextInputRef } from '@/ui';

/** Same limit as the Save-voice name (product.md S-06). */
export const NAME_MAX = 40;

export function RenameDialog({ clip, onClose }: { clip: Clip | null; onClose: () => void }) {
  return clip ? <OpenRename key={clip.id} clip={clip} onClose={onClose} /> : null;
}

function OpenRename({ clip, onClose }: { clip: Clip; onClose: () => void }) {
  const [name, setName] = useState(clip.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const once = useRef(false);
  const input = useRef<TextInputRef | null>(null);
  useFocusOnOpen(input, true);

  const save = async () => {
    const v = name.trim();
    if (!v) return setError(t('clips:rename.empty'));
    if (once.current) return;
    once.current = true;
    if (v === clip.name) return onClose();
    setBusy(true);
    try {
      await renameClip(clip.id, v);
      onClose();
      showToast({ message: t('clips:toast.renamed') });
    } catch {
      once.current = false;
      setBusy(false);
      showToast({ message: t('clips:toast.failed'), tone: 'error' });
    }
  };

  return (
    <ConfirmDialog visible title={t('clips:rename.title')} confirmLabel={t('clips:rename.save')} cancelLabel={t('clips:rename.cancel')} busy={busy} onCancel={onClose} onConfirm={() => void save()}>
      <TextField
        ref={input}
        label={t('clips:rename.label')}
        value={name}
        onChangeText={(v) => {
          setName(v);
          setError(null);
        }}
        error={error}
        maxLength={NAME_MAX}
        showCount
        selectTextOnFocus
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        style={styles.field}
        testID="rename-field"
      />
    </ConfirmDialog>
  );
}

const styles = StyleSheet.create({ field: { marginTop: 8 } });
