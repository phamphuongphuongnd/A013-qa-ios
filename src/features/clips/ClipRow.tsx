/**
 * A library row (S-11, mockup `lrow`): round ▶ (plays right here; ❚❚ while playing, thin progress bar under the row) ·
 * name · "Robot + Cave · 0:08 · Dec 28" + film icon when it has a video · "⋯". Selecting: the ▶ becomes a check circle
 * and a tap toggles. TODO(K): swap for the kit's `ClipRow` (src/ui/wb) once lane K is merged.
 */
import { memo } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import type { Clip } from '@/data/clips';
import { t } from '@/i18n';
import { atLeastScale, useTheme } from '@/theme';
import { Icon, IconButton, Menu, Txt, type MenuItem } from '@/ui';

import { useProgress } from './player';

export type RowAction = 'rename' | 'share' | 'voice' | 'delete';

export interface ClipRowProps {
  clip: Clip;
  subtitle: string;
  playing: boolean;
  selecting: boolean;
  selected: boolean;
  onOpen: (clip: Clip) => void;
  onPlay: (clip: Clip) => void;
  onLongPress: (clip: Clip) => void;
  onAction: (clip: Clip, action: RowAction) => void;
}

/** Only the loaded clip's row draws (and re-renders for) the progress. */
function RowProgress({ id }: { id: number }) {
  const { colors } = useTheme();
  const p = useProgress(id);
  if (p == null) return null;
  return <View testID={`row-progress-${id}`} style={[styles.progress, { width: `${Math.max(2, p * 100)}%`, backgroundColor: colors.primary }]} />;
}

export const ClipRow = memo(function ClipRow({ clip, subtitle, playing, selecting, selected, onOpen, onPlay, onLongPress, onAction }: ClipRowProps) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const big = atLeastScale(fontScale, 1.6);
  const items: MenuItem[] = [
    { key: 'rename', label: t('clips:menu.rename'), icon: 'pen', onPress: () => onAction(clip, 'rename') },
    { key: 'share', label: t('clips:menu.share'), icon: 'share', onPress: () => onAction(clip, 'share') },
    { key: 'voice', label: t('clips:menu.changeVoice'), icon: 'sparkle', onPress: () => onAction(clip, 'voice') },
    { key: 'delete', label: t('clips:menu.delete'), icon: 'trash', danger: true, onPress: () => onAction(clip, 'delete') },
  ];
  const lit = playing || selected;
  return (
    <View style={[styles.row, { backgroundColor: lit ? colors.surfaceSunken : colors.surface }]}>
      {selecting ? (
        <View style={styles.lead} accessible={false}>
          <View style={[styles.check, selected ? { backgroundColor: colors.ink } : { borderWidth: 2, borderColor: colors.inkMuted }]}>{selected ? <Icon name="check" size={18} color={colors.bg} /> : null}</View>
        </View>
      ) : (
        <Pressable
          testID={`row-play-${clip.id}`}
          onPress={() => onPlay(clip)}
          accessibilityRole="button"
          accessibilityLabel={t(playing ? 'clips:row.pause' : 'clips:row.play', { name: clip.name })}
          style={styles.lead}
        >
          <View style={[styles.disc, { backgroundColor: playing ? colors.ink : colors.surfaceSunken }]}>
            <Icon name={playing ? 'pause' : 'play'} size={18} color={playing ? colors.bg : colors.ink} />
          </View>
        </Pressable>
      )}
      <Pressable
        testID={`row-${clip.id}`}
        onPress={() => onOpen(clip)}
        onLongPress={() => onLongPress(clip)}
        delayLongPress={350}
        // Screen readers: "double tap and hold" selects too.
        accessibilityActions={[{ name: 'longpress' }]}
        onAccessibilityAction={(e) => e.nativeEvent.actionName === 'longpress' && onLongPress(clip)}
        accessibilityRole={selecting ? 'checkbox' : 'button'}
        accessibilityState={selecting ? { checked: selected } : undefined}
        accessibilityLabel={`${clip.name}, ${subtitle}${clip.video ? `, ${t('clips:row.hasVideo')}` : ''}`}
        style={styles.body}
      >
        <Txt variant="bodyStrong" numberOfLines={2}>
          {clip.name}
        </Txt>
        <View style={[styles.sub, big && styles.subStacked]}>
          <Txt variant="caption" color="inkMuted" numberOfLines={big ? 2 : 1} style={styles.shrink}>
            {subtitle}
          </Txt>
          {clip.video ? <Icon name="video" size={16} color={colors.inkMuted} /> : null}
        </View>
      </Pressable>
      {selecting ? (
        <View style={styles.tail} />
      ) : (
        <Menu align="right" items={items} trigger={(open) => <IconButton icon="more" accessibilityLabel={t('clips:row.more')} onPress={open} testID={`row-more-${clip.id}`} />} />
      )}
      <RowProgress id={clip.id} />
    </View>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', paddingLeft: 4, paddingRight: 4, overflow: 'hidden' },
  lead: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  disc: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  check: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, minHeight: 64, justifyContent: 'center', paddingVertical: 10, paddingLeft: 6, gap: 2 },
  sub: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  subStacked: { alignItems: 'flex-start' },
  shrink: { flexShrink: 1, minWidth: 0 },
  tail: { width: 12 },
  progress: { position: 'absolute', left: 0, bottom: 0, height: 3, borderTopRightRadius: 2, borderBottomRightRadius: 2 },
});
