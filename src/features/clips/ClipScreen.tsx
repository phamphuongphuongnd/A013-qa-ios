/**
 * S-07 Clip (mockup `clip`): "‹" · name (tap = rename) · "⋯" (Rename, Delete) · "Original" (mic / file / film) or "Voice" +
 * its voice chips · "Dec 28, 3:42 PM · 0:08 · 128 KB" · big player · "Share" · Change voice · Make video (or "Video ready"
 * + "Share video" / "Remake") · Android "Set as ringtone" / iOS "Save to Files" · an original's "Voices from this
 * recording (3)". Delete asks first (product.md §3.1 / §3.9).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { deleteClips, useClip, useVoicesOf, type Clip } from '@/data/clips';
import * as audioIO from '@/engine/audioIO';
import { t } from '@/i18n';
import { push } from '@/navigation/push';
import { parseId, routes, withQuery } from '@/routes';
import { useTheme } from '@/theme';
import { Button, ConfirmDialog, IconButton, ListGroup, ListRow, Menu, MessageScreen, showToast, Tag, Txt, type IconName } from '@/ui';
import { IS_IOS } from '@/ui/platform';

import { afterMenu } from '../settings/afterModal';
import { deleteTitle, shareClip, shareFile, studioRoute } from './actions';
import { BigPlayer } from './BigPlayer';
import { clipMeta, formatDay, formatDuration, voiceParts } from './format';
import * as player from './player';
import { RenameDialog } from './RenameDialog';
import { RingtoneSheet } from './RingtoneSheet';

/** TODO(K): a microphone icon for recorded originals once the kit has the app's icons. */
const ORIGIN_ICON: Record<Clip['origin'], IconName | undefined> = { mic: undefined, file: 'note', video: 'video' };

export function ClipScreen() {
  const id = parseId(useLocalSearchParams<{ id: string }>().id);
  const clip = useClip(id ?? -1);
  const [gone, setGone] = useState(false);
  if (gone) return null;
  if (!clip) return <MessageScreen title={t('clips:s07.missing')} body={t('clips:s07.missingBody')} actionLabel={t('clips:s07.toLibrary')} onAction={() => router.navigate(routes.clips())} />;
  return <ClipBody clip={clip} onDeleted={() => setGone(true)} />;
}

function ClipBody({ clip, onDeleted }: { clip: Clip; onDeleted: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const voices = useVoicesOf(clip.id);
  const [asking, setAsking] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [ringtone, setRingtone] = useState(false);
  // Android 9 and older cannot add to the phone's sounds without the storage permission: no row there (B-005).
  const [canRingtone] = useState(() => audioIO.canSaveAsSound());
  const deleting = useRef(false);
  const isVoice = clip.kind === 'voice';

  const remove = async () => {
    if (deleting.current) return;
    deleting.current = true;
    player.stopIf([clip.id, ...voices.map((v) => v.id)]);
    try {
      await deleteClips([clip.id]);
      setAsking(false);
      onDeleted();
      if (router.canGoBack()) router.back();
      else router.navigate(routes.clips());
      showToast({ message: t('clips:toast.deleted') });
    } catch {
      deleting.current = false;
      setAsking(false);
      showToast({ message: t('clips:toast.failed'), tone: 'error' });
    }
  };

  const saveToFiles = async () => {
    try {
      await audioIO.saveToFiles(clip.file, clip.name);
    } catch {
      showToast({ message: t('clips:toast.failed'), tone: 'error' });
    }
  };

  const menu = [
    { key: 'rename', label: t('clips:menu.rename'), icon: 'pen' as const, onPress: () => afterMenu(() => setRenaming(true)) },
    { key: 'delete', label: t('clips:menu.delete'), icon: 'trash' as const, danger: true, onPress: () => afterMenu(() => setAsking(true)) },
  ];

  return (
    <View style={[styles.flex, { backgroundColor: colors.bg }]} testID="clip">
      <View style={[styles.bar, { paddingTop: insets.top, paddingLeft: insets.left + 4, paddingRight: insets.right + 4 }]}>
        <IconButton icon="back" accessibilityLabel={t('clips:s07.back')} onPress={() => router.back()} testID="nav-back" />
        <Pressable onPress={() => setRenaming(true)} accessibilityRole="button" accessibilityLabel={clip.name} accessibilityHint={t('clips:s07.renameHint')} style={styles.title} testID="clip-title">
          <Txt variant="titleSm" accessibilityRole="header" numberOfLines={2} maxFontSizeMultiplier={1.6}>
            {clip.name}
          </Txt>
        </Pressable>
        <Menu align="right" items={menu} trigger={(open) => <IconButton icon="more" accessibilityLabel={t('clips:s07.more')} onPress={open} testID="clip-more" />} />
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24, paddingLeft: insets.left, paddingRight: insets.right }}>
        <View style={styles.head}>
          <View style={styles.tags}>
            {isVoice ? (
              <>
                <Tag label={t('clips:kind.voice')} />
                {voiceParts(clip.settings).map((p) => (
                  // TODO(K): voice / background icons in the chips (VoiceIcon, AmbienceIcon).
                  <Tag key={p} label={p} />
                ))}
              </>
            ) : (
              <Tag label={t('clips:kind.original')} icon={ORIGIN_ICON[clip.origin]} />
            )}
          </View>
          <Txt variant="caption" color="inkMuted" style={styles.meta} testID="clip-meta">
            {clipMeta(clip)}
          </Txt>
        </View>

        <BigPlayer clip={clip} height={isVoice ? 150 : 104} />

        <View style={styles.share}>
          <Button label={t('clips:s07.share')} icon="share" block onPress={() => void shareClip(clip)} testID="clip-share" />
        </View>

        <ListGroup style={styles.actions}>
          <ListRow icon="sparkle" title={t('clips:s07.changeVoice')} chevron onPress={() => push(studioRoute(clip))} testID="clip-change-voice" />
          {clip.video ? (
            <ListRow
              icon="video"
              title={t('clips:s07.videoReady')}
              onPress={() => push(routes.video(clip.id))}
              testID="clip-video-ready"
              right={
                <View style={styles.videoActs}>
                  <Button label={t('clips:s07.shareVideo')} variant="text" size="sm" onPress={() => void shareFile(clip.video!.file, 'video', clip.name)} testID="clip-share-video" />
                  <Button label={t('clips:s07.remake')} variant="text" tone="muted" size="sm" onPress={() => push(withQuery(String(routes.video(clip.id)), { edit: 1 }))} testID="clip-remake" />
                </View>
              }
            />
          ) : (
            <ListRow icon="video" title={t('clips:s07.makeVideo')} chevron onPress={() => push(routes.video(clip.id))} testID="clip-make-video" />
          )}
          {IS_IOS ? (
            <ListRow icon="download" title={t('clips:s07.saveToFiles')} chevron onPress={() => void saveToFiles()} testID="clip-save-files" />
          ) : canRingtone ? (
            <ListRow icon="phone" title={t('clips:s07.ringtone')} chevron onPress={() => setRingtone(true)} testID="clip-ringtone" />
          ) : null}
        </ListGroup>

        {!isVoice && voices.length ? (
          <>
            <Txt variant="titleSm" accessibilityRole="header" style={styles.voicesHead}>
              {t('clips:s07.voicesOf', { count: voices.length })}
            </Txt>
            <ListGroup style={styles.voices}>
              {voices.map((v) => (
                <ListRow
                  key={v.id}
                  title={v.name}
                  subtitle={t('clips:s07.voiceSub', { duration: formatDuration(v.durationMs), date: formatDay(v.createdAt) })}
                  chevron
                  onPress={() => push(routes.clip(v.id))}
                  testID={`clip-voice-${v.id}`}
                />
              ))}
            </ListGroup>
          </>
        ) : null}
      </ScrollView>

      <ConfirmDialog
        visible={asking}
        title={deleteTitle([clip], () => voices.length)}
        body={t('clips:delete.body')}
        confirmLabel={t('clips:delete.confirm')}
        cancelLabel={t('clips:delete.cancel')}
        destructive
        onCancel={() => setAsking(false)}
        onConfirm={() => void remove()}
      />
      <RenameDialog clip={renaming ? clip : null} onClose={() => setRenaming(false)} />
      <RingtoneSheet clip={ringtone ? clip : null} onClose={() => setRingtone(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bar: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: { flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center', paddingHorizontal: 4 },
  head: { paddingHorizontal: 16, paddingBottom: 16 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  meta: { marginTop: 10 },
  share: { paddingHorizontal: 16, paddingTop: 16 },
  actions: { marginHorizontal: 16, marginTop: 16 },
  videoActs: { flexDirection: 'row', alignItems: 'center' },
  voicesHead: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 10 },
  voices: { marginHorizontal: 16 },
});
