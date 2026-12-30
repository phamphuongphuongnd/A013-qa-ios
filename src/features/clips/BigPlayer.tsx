/**
 * The big player of S-07 (mockup `bigPlayer`): the clip's whole waveform (static, from clipPeaks), played part in the
 * accent colour, drag or tap to seek · "0:03" · ▶ / ❚❚ 56 dp · "0:08". Plays through the shared clip player (./player).
 * TODO(K): swap for the kit's `PlayerBar` (src/ui/wb) once lane K is merged.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { clipPeaks, type Clip } from '@/data/clips';
import { t } from '@/i18n';
import { useTheme } from '@/theme';
import { Icon, showToast, Txt } from '@/ui';

import { formatDuration } from './format';
import * as player from './player';

const BAR = 3;
const GAP = 2;
const STEP_MS = 5000;

/** Peaks for `width` dp of bars; [] until the engine answers (a flat line is drawn meanwhile). */
export function usePeaks(clip: Pick<Clip, 'id' | 'file'>, width: number): number[] {
  const { id, file } = clip;
  const [peaks, setPeaks] = useState<{ key: string; values: number[] }>({ key: '', values: [] });
  const n = Math.max(8, Math.floor((width + GAP) / (BAR + GAP)));
  const key = `${file}|${n}`;
  useEffect(() => {
    if (width <= 0) return;
    let live = true;
    clipPeaks({ id, file }, n)
      .then((values) => live && setPeaks({ key, values }))
      .catch(() => live && setPeaks({ key, values: [] }));
    return () => {
      live = false;
    };
  }, [id, file, n, key, width]);
  return peaks.key === key ? peaks.values : [];
}

export function Waveform({ peaks, width, height, progress, played, rest }: { peaks: number[]; width: number; height: number; progress: number; played: string; rest: string }) {
  const n = Math.max(8, Math.floor((width + GAP) / (BAR + GAP)));
  const bars = peaks.length ? peaks : Array.from({ length: n }, () => 0.04);
  return (
    <Svg width={width} height={height} accessible={false}>
      {bars.map((v, i) => {
        const h = Math.max(3, Math.min(1, v) * height);
        return <Rect key={i} x={i * (BAR + GAP)} y={(height - h) / 2} width={BAR} height={h} rx={BAR / 2} fill={(i + 0.5) / bars.length <= progress ? played : rest} />;
      })}
    </Svg>
  );
}

export function BigPlayer({ clip, height }: { clip: Clip; height: number }) {
  const { colors, radius } = useTheme();
  const st = player.usePlayer();
  const [width, setWidth] = useState(0);
  const peaks = usePeaks(clip, width);
  const mine = st.id === clip.id;
  const duration = mine && st.durationMs > 0 ? st.durationMs : clip.durationMs;
  const position = mine ? st.positionMs : 0;
  const playing = mine && st.playing;
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;

  // Leaving the clip stops it.
  useEffect(() => () => player.stopIf([clip.id]), [clip.id]);

  const seekTo = (ms: number) => player.seek(clip.id, Math.max(0, Math.min(duration, ms)));
  const seekAt = (e: GestureResponderEvent) => width > 0 && seekTo((e.nativeEvent.locationX / width) * duration);
  const toggle = () => player.toggle(clip.id, clip.file, clip.durationMs).catch(() => showToast({ message: t('clips:toast.failed'), tone: 'error' }));

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderRadius: radius.lg }]} testID="big-player">
      <View
        onLayout={(e: LayoutChangeEvent) => setWidth(Math.floor(e.nativeEvent.layout.width))}
        style={{ height }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={seekAt}
        onResponderMove={seekAt}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={t('clips:s07.seek')}
        accessibilityValue={{ text: t('clips:s07.time', { position: formatDuration(position), duration: formatDuration(duration) }) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => seekTo(position + (e.nativeEvent.actionName === 'increment' ? STEP_MS : -STEP_MS))}
        testID="big-wave"
      >
        {width > 0 ? <Waveform peaks={peaks} width={width} height={height} progress={progress} played={colors.primary} rest={colors.inkSubtle} /> : null}
      </View>
      <View style={styles.times}>
        <Txt variant="label" style={styles.time} testID="big-position">
          {formatDuration(position)}
        </Txt>
        <Pressable onPress={() => void toggle()} accessibilityRole="button" accessibilityLabel={t(playing ? 'clips:s07.pause' : 'clips:s07.play')} style={[styles.play, { backgroundColor: colors.primary }]} testID="big-play">
          <Icon name={playing ? 'pause' : 'play'} size={26} color={colors.onPrimary} />
        </Pressable>
        <Txt variant="label" color="inkMuted" align="right" style={styles.time}>
          {formatDuration(duration)}
        </Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, paddingTop: 20, paddingHorizontal: 16, paddingBottom: 16 },
  times: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 },
  time: { minWidth: 48 },
  play: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
});
