/**
 * S-03 "Recent": the 3 newest clips (voice icon · name · length · small ▶), "See all" → My clips; with no clip yet the
 * "Try saying…" bubble instead. A row opens S-07; ▶ plays it here (one at a time, stops when the screen goes; pauses when
 * the app goes to the background — B-600).
 * Own row, not the kit's ClipRow: Recent has the voice icon on the left and ▶ on the right (mockup S-03), My clips the reverse.
 */
import { router, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { onPlayEnd, onPlayInterrupted, onPlayProgress, play, stop } from '@/engine/audioIO';
import { useRecentClips, type Clip } from '@/data/clips';
import { t } from '@/i18n';
import { once, push } from '@/navigation/push';
import { routes } from '@/routes';
import { Button, Txt } from '@/ui';

import { VoiceIcon, WbIcon, type WbIconName } from '@/ui/wb';
import { useLook, type Look } from './look';
import { clock } from './rules';

export function Recent() {
  const clips = useRecentClips(3);
  const l = useLook();
  const focused = useIsFocused();
  const [playing, setPlaying] = useState<number | null>(null);
  const playingRef = useRef<number | null>(null);
  /** Where the engine paused itself (headphones / Bluetooth gone — B-700): ▶ on that clip goes on from there. */
  const resumeAt = useRef<{ id: number; ms: number } | null>(null);
  const lastMs = useRef(0);
  const show = useCallback((id: number | null) => {
    playingRef.current = id;
    setPlaying(id);
  }, []);

  useEffect(() => {
    const offs = [
      onPlayEnd(() => {
        resumeAt.current = null;
        show(null);
      }),
      onPlayProgress((ms) => void (lastMs.current = ms)),
      onPlayInterrupted(() => {
        const id = playingRef.current;
        if (id === null) return;
        resumeAt.current = { id, ms: lastMs.current };
        show(null);
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [show]);
  // Leaving the screen (Studio, Recording, another tab) stops the sound; the row shows ▶ again (derived, no state write).
  const [wasFocused, setWasFocused] = useState(focused);
  if (wasFocused !== focused) {
    setWasFocused(focused);
    if (!focused && playing !== null) setPlaying(null);
  }
  useEffect(() => {
    if (focused) return;
    stop();
    playingRef.current = null;
    resumeAt.current = null;
  }, [focused]);
  useEffect(() => () => stop(), []);
  // App to the background → pause (product brief "Ra nền → dừng phát", TC-234 / TC-323, B-600): the sound stops, ▶ on
  // that clip goes on from where it was, like a pause by the engine (B-700).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      const id = playingRef.current;
      if (next !== 'background' || id === null) return;
      stop();
      resumeAt.current = { id, ms: lastMs.current };
      show(null);
    });
    return () => sub.remove();
  }, [show]);

  const toggle = (c: Clip) => {
    if (playing === c.id) {
      stop();
      resumeAt.current = null;
      show(null);
      return;
    }
    const from = resumeAt.current?.id === c.id ? resumeAt.current.ms : 0;
    resumeAt.current = null;
    lastMs.current = from;
    show(c.id);
    play(c.file, from).catch(() => {
      if (playingRef.current === c.id) show(null);
    });
  };

  if (clips.length === 0) return <TrySaying l={l} />;
  return (
    <View style={styles.recent} testID="recent">
      <View style={styles.head}>
        <Txt variant="titleSm" accessibilityRole="header" style={styles.grow}>
          {t('record:s03.recent')}
        </Txt>
        <Button variant="text" size="sm" label={t('record:s03.seeAll')} onPress={() => once(() => router.navigate(routes.clips()))} testID="see-all" />
      </View>
      <View style={[styles.card, { backgroundColor: l.surface }]}>
        {clips.map((c, i) => (
          <Row key={c.id} clip={c} l={l} first={i === 0} playing={playing === c.id} onPlay={() => toggle(c)} />
        ))}
      </View>
    </View>
  );
}

/** A voice: its first voice's icon in the group colour; an original: mic / file / film in ink-2. */
function ClipIcon({ clip, l }: { clip: Clip; l: Look }) {
  const effect = clip.settings?.layers[0]?.effect;
  if (clip.kind === 'voice' && effect) return <VoiceIcon id={effect} size={32} />;
  const icon: WbIconName = clip.origin === 'video' ? 'film' : clip.origin === 'file' ? 'fileAudio' : 'mic';
  return (
    <View style={styles.ico}>
      <WbIcon name={icon} size={20} color={l.ink2} />
    </View>
  );
}

function Row({ clip, l, first, playing, onPlay }: { clip: Clip; l: Look; first: boolean; playing: boolean; onPlay: () => void }) {
  // The whole row opens the clip; ▶ is its own button inside it. The texts sit straight in the row (as the kit's
  // ListRow): wrapped in another pressable, Android measured a long name at 200 % one line short and cut it with "…".
  return (
    <Pressable
      onPress={() => push(routes.clip(clip.id))}
      accessibilityRole="button"
      accessibilityLabel={`${clip.name}, ${clock(clip.durationMs)}`}
      style={({ pressed }) => [styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: l.line }, pressed && { backgroundColor: l.surface2 }]}
      testID={`recent-open-${clip.id}`}
    >
      <ClipIcon clip={clip} l={l} />
      <View style={styles.text} testID={`recent-${clip.id}`}>
        <Txt variant="bodyStrong">{clip.name}</Txt>
        <Txt variant="caption" style={{ color: l.ink2, fontVariant: ['tabular-nums'] }}>
          {clock(clip.durationMs)}
        </Txt>
      </View>
      <Pressable
        onPress={onPlay}
        accessibilityRole="button"
        accessibilityLabel={playing ? t('record:s03.pauseA11y', { name: clip.name }) : t('record:s03.playA11y', { name: clip.name })}
        style={styles.playHit}
        testID={`recent-play-${clip.id}`}
      >
        <View style={[styles.playDisc, { backgroundColor: playing ? l.inverse : l.surface2 }]}>
          <WbIcon name={playing ? 'pause' : 'play'} size={16} color={playing ? l.onInverse : l.ink} solid />
        </View>
      </Pressable>
    </Pressable>
  );
}

function TrySaying({ l }: { l: Look }) {
  return (
    <View style={styles.tryWrap} testID="try-saying">
      <View style={[styles.bubble, { backgroundColor: l.surface }]}>
        <Txt align="center" style={[styles.tryText, { color: l.ink2 }]}>
          {t('record:s03.trySaying')}
        </Txt>
      </View>
      <Svg width={26} height={20} viewBox="0 0 26 20" style={styles.tail}>
        <Path d="M4 0h22C20 9 12 16 1 19 5 13 6 7 4 0z" fill={l.surface} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  recent: { paddingHorizontal: 16, paddingBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 48, marginRight: -12 },
  grow: { flex: 1, minWidth: 0 },
  card: { borderRadius: 16, overflow: 'hidden' },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', paddingLeft: 10, gap: 10 },
  ico: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0, minHeight: 56, justifyContent: 'center', paddingVertical: 6 },
  playHit: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  playDisc: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  tryWrap: { paddingHorizontal: 40, paddingBottom: 48 },
  bubble: { borderRadius: 28, paddingVertical: 18, paddingHorizontal: 24 },
  tryText: { fontStyle: 'italic', fontSize: 16, lineHeight: 24 },
  tail: { position: 'absolute', left: 74, bottom: 48 - 15 },
});
