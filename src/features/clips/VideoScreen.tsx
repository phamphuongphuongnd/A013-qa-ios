/**
 * S-08 Make video (mockup `video`): "‹" · "Sound-wave video" · 9:16 preview (▶ plays the clip with the wave) · Style:
 * Bars / Line / Circle / Blob · Colors: 6 palettes · "Show title" · "Show voice name" · "Show “Made with Warblebox”" ·
 * "Create video". Creating: faint preview + ring "62%" · "Creating video… 62%" · "Cancel" (asks "Stop creating this
 * video?"); the engine pauses in the background, back in front the screen says "Paused while you were away" and goes on.
 * Done: preview · "Share video" · "Edit style" · toast "Video saved in this clip". Error: "Couldn't create the video. Try
 * again." · "Try again". Too little room: "Not enough storage" (product.md §3.5).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { clipPeaks, setClipVideo, useClip, type Clip } from '@/data/clips';
import * as audioIO from '@/engine/audioIO';
import type { EngineError } from '@/engine/types';
import * as video from '@/engine/video';
import { t } from '@/i18n';
import { parseId, routes } from '@/routes';
import { atLeastScale, fixed, useTheme } from '@/theme';
import { AppBar, Button, ConfirmDialog, Icon, ListGroup, ListRow, MessageScreen, ProgressRing, showToast, Txt, useBackStep } from '@/ui';

import { shareFile } from './actions';
import { voiceParts } from './format';
import { PALETTE_LABEL, STYLE_LABEL } from './labels';
import * as player from './player';
import { PALETTE_COLORS, StyleIcon, VideoArt } from './VideoArt';

type Phase = 'pick' | 'work' | 'done' | 'error';

/**
 * Room a video needs before it starts: ≈ length × bit rate + 20 MB (product.md §3.5). 2.56 Mbit/s is an upper bound:
 * the engine targets 1.5 Mbit/s H.264 + 128 kbit/s AAC and checks again itself (Space.kt).
 */
export function videoBytesNeeded(durationMs: number): number {
  return Math.ceil((durationMs / 1000) * 320_000) + 20 * 1024 * 1024;
}

/** How long "Paused while you were away" stays once the video goes on again (2.5 s from 'active' was never seen, B-008). */
export const AWAY_NOTE_MS = 4000;
/** …counted once the video has gone this much further after the return… */
export const AWAY_NOTE_STEP = 0.02;
/** …and at most this long after the return when it does not. */
export const AWAY_NOTE_MAX_MS = 15_000;

export function VideoScreen() {
  const params = useLocalSearchParams<{ id: string; edit?: string }>();
  const clip = useClip(parseId(params.id) ?? -1);
  if (!clip) return <MessageScreen title={t('clips:s07.missing')} body={t('clips:s07.missingBody')} actionLabel={t('clips:s07.toLibrary')} onAction={() => router.navigate(routes.clips())} />;
  return <VideoBody clip={clip} edit={params.edit === '1'} />;
}

function usePeaks(id: number, file: string): number[] {
  const [peaks, setPeaks] = useState<number[]>([]);
  useEffect(() => {
    let live = true;
    clipPeaks({ id, file }, 120)
      .then((v) => live && setPeaks(v))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, file]);
  return peaks;
}

function VideoBody({ clip, edit }: { clip: Clip; edit: boolean }) {
  const { colors, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth, fontScale } = useWindowDimensions();
  const peaks = usePeaks(clip.id, clip.file);
  const saved = clip.video;
  const [phase, setPhase] = useState<Phase>(saved && !edit ? 'done' : 'pick');
  const [style, setStyle] = useState<video.VideoStyle>(saved?.style ?? 'circle');
  const [palette, setPalette] = useState<video.VideoPalette>(saved?.palette ?? 'neon');
  const [showTitle, setShowTitle] = useState(saved?.showTitle ?? true);
  const [showVoice, setShowVoice] = useState(saved?.showVoice ?? true);
  const [watermark, setWatermark] = useState(saved?.watermark ?? true);
  const [progress, setProgress] = useState(0);
  const [away, setAway] = useState(false);
  const [asking, setAsking] = useState(false);
  const [noSpace, setNoSpace] = useState(false);
  const running = useRef(false);
  const stopped = useRef(false);
  const playing = player.usePlayingId() === clip.id;
  const position = player.useProgress(clip.id);

  const label = voiceParts(clip.settings).join(' + ') || null;
  const artProps = {
    style,
    palette,
    peaks,
    title: showTitle ? clip.name : null,
    voiceLabel: showVoice ? label : null,
    watermark,
    watermarkText: t('clips:s08.watermark'),
  };

  // Back from the background while creating: the engine paused and goes on by itself; the screen says so for a moment.
  // Either signal counts: AppState, or the engine's own pause / resume. The AWAY_NOTE_MS count starts once the video has
  // gone on by AWAY_NOTE_STEP, not at 'active': a busy phone redraws the app seconds later (and progress sent before the
  // pause arrives late), so the note was gone before anyone saw it (B-008); AWAY_NOTE_MAX_MS caps it.
  useEffect(() => {
    let left = false;
    let armed = false;
    let last = 0;
    let armedAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hideIn = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        armed = false;
        setAway(false);
      }, ms);
    };
    const leave = () => {
      if (running.current) left = true;
    };
    const back = () => {
      if (!running.current || !left) return;
      left = false;
      armed = true;
      armedAt = last;
      setAway(true);
      hideIn(AWAY_NOTE_MAX_MS);
    };
    const sub = AppState.addEventListener('change', (s) => (s === 'background' ? leave() : s === 'active' ? back() : undefined));
    const unpaused = video.onVideoPausedChange((paused) => (paused ? leave() : back()));
    const unprogress = video.onVideoProgress((f) => {
      last = Math.max(0, Math.min(1, f));
      setProgress(last);
      if (armed && last >= armedAt + AWAY_NOTE_STEP) {
        armed = false;
        hideIn(AWAY_NOTE_MS);
      }
    });
    return () => {
      sub.remove();
      unpaused();
      unprogress();
      clearTimeout(timer);
    };
  }, []);
  // Leaving mid-way stops the render (the engine deletes the partial file).
  useEffect(
    () => () => {
      player.stopIf([clip.id]);
      if (running.current) video.cancelVideo();
    },
    [clip.id],
  );

  const create = async () => {
    if (running.current) return;
    player.stopIf([clip.id]);
    try {
      if ((await audioIO.freeBytes()) < videoBytesNeeded(clip.durationMs)) return setNoSpace(true);
    } catch {
      // Unknown: try, the engine answers 'no_space' itself.
    }
    running.current = true;
    stopped.current = false;
    setProgress(0);
    setAway(false);
    setPhase('work');
    const out = `videos/${clip.id}.mp4`;
    try {
      await video.createVideo({ audio: clip.file, out, ...artProps, title: artProps.title, voiceLabel: artProps.voiceLabel });
      running.current = false;
      await setClipVideo(clip.id, { file: out, style, palette, showTitle, showVoice, watermark });
      setAsking(false);
      setPhase('done');
      showToast({ message: t('clips:toast.videoSaved') });
    } catch (e) {
      running.current = false;
      setAsking(false);
      const code = (e as EngineError).code;
      if (code === 'cancelled' || stopped.current) return setPhase('pick');
      if (code === 'no_space') {
        setPhase('pick');
        return setNoSpace(true);
      }
      setPhase('error');
    }
  };
  const stop = () => {
    stopped.current = true;
    setAsking(false);
    video.cancelVideo();
  };
  const back = () => (phase === 'work' ? setAsking(true) : router.back());
  useBackStep(phase === 'work', () => (setAsking(true), true));

  const togglePreview = () => player.toggle(clip.id, clip.file, clip.durationMs).catch(() => showToast({ message: t('clips:toast.failed'), tone: 'error' }));
  const previewProgress = position ?? (phase === 'done' ? 0 : 0.38);

  const stacked = winWidth < 360 || atLeastScale(fontScale, 1.3);
  const pickWidth = stacked ? Math.min(220, winWidth - 120) : 163;
  const bigWidth = Math.min(234, winWidth - 96);
  const percent = Math.round(progress * 100);

  const playButton = (
    <Pressable onPress={() => void togglePreview()} accessibilityRole="button" accessibilityLabel={t(playing ? 'clips:s08.pause' : 'clips:s08.play')} style={[styles.previewPlay, { backgroundColor: fixed.glass }]} testID="video-preview-play">
      <Icon name={playing ? 'pause' : 'play'} size={24} color={fixed.onGlass} />
    </Pressable>
  );
  const frame = (w: number, ghost: boolean, withPlay: boolean) => (
    <View style={[styles.frame, { width: w, borderRadius: radius.card }]} accessible accessibilityRole="image" accessibilityLabel={t('clips:s08.preview')} testID="video-preview">
      <VideoArt {...artProps} width={w} progress={ghost ? 0 : previewProgress} ghost={ghost} />
      {withPlay ? playButton : null}
    </View>
  );

  let body;
  let foot;
  if (phase === 'pick') {
    body = (
      <>
        <View style={[styles.pick, stacked && styles.pickStacked]}>
          {frame(pickWidth, false, true)}
          <View style={stacked ? styles.controlsStacked : styles.controls}>
            <Txt variant="label" color="inkMuted" style={styles.label}>
              {t('clips:s08.style')}
            </Txt>
            <View style={styles.styles}>
              {video.VIDEO_STYLES.map((s) => {
                const on = s === style;
                return (
                  <Pressable
                    key={s}
                    onPress={() => setStyle(s)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on, checked: on }}
                    accessibilityLabel={STYLE_LABEL[s]()}
                    style={[styles.styleButton, { borderRadius: radius.md, backgroundColor: on ? colors.ink : colors.surface, borderColor: on ? colors.ink : colors.line }]}
                    testID={`video-style-${s}`}
                  >
                    <StyleIcon style={s} color={on ? colors.bg : colors.ink} size={34} />
                    <Txt variant="label" color={on ? 'bg' : 'ink'}>
                      {STYLE_LABEL[s]()}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.colorsHead}>
              <Txt variant="label" color="inkMuted">
                {t('clips:s08.colors')}
              </Txt>
              <Txt variant="label">{PALETTE_LABEL[palette]()}</Txt>
            </View>
            <View style={styles.palettes}>
              {video.VIDEO_PALETTES.map((p) => {
                const on = p === palette;
                const [bg, fg] = PALETTE_COLORS[p];
                return (
                  <Pressable
                    key={p}
                    onPress={() => setPalette(p)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on, checked: on }}
                    accessibilityLabel={PALETTE_LABEL[p]()}
                    style={styles.paletteCell}
                    testID={`video-palette-${p}`}
                  >
                    <View style={[styles.paletteRing, { borderColor: on ? colors.ink : 'transparent' }]}>
                      <View style={[styles.paletteDot, { backgroundColor: bg }]}>
                        <View style={[styles.paletteInner, { backgroundColor: fg }]} />
                      </View>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
        <ListGroup style={styles.switches}>
          <ListRow title={t('clips:s08.showTitle')} switchValue={showTitle} onSwitch={setShowTitle} testID="video-show-title" />
          {label ? <ListRow title={t('clips:s08.showVoice')} switchValue={showVoice} onSwitch={setShowVoice} testID="video-show-voice" /> : null}
          <ListRow title={t('clips:s08.showWatermark')} switchValue={watermark} onSwitch={setWatermark} testID="video-show-watermark" />
        </ListGroup>
      </>
    );
    foot = <Button label={t('clips:s08.create')} block onPress={() => void create()} testID="video-create" />;
  } else if (phase === 'work') {
    body = (
      <View style={styles.work}>
        {frame(bigWidth, true, false)}
        <View style={[StyleSheet.absoluteFill, styles.workOver]} pointerEvents="none">
          <ProgressRing value={progress} size={112} thickness={7} color={colors.primary} track="rgba(255,255,255,0.22)" label={`${percent}%`} />
          <Txt variant="titleSm" align="center" style={[styles.workText, { color: fixed.onGlass }]} accessibilityLiveRegion="polite" testID="video-status">
            {away ? t('clips:s08.away') : t('clips:s08.creating', { percent })}
          </Txt>
        </View>
      </View>
    );
    foot = <Button label={t('clips:s08.cancel')} variant="secondary" block onPress={() => setAsking(true)} testID="video-cancel" />;
  } else if (phase === 'done') {
    body = <View style={styles.done}>{frame(bigWidth, false, true)}</View>;
    foot = (
      <>
        <Button label={t('clips:s08.shareVideo')} icon="share" block onPress={() => void shareFile(clip.video?.file ?? `videos/${clip.id}.mp4`, 'video', clip.name)} testID="video-share" />
        <Button label={t('clips:s08.editStyle')} variant="text" block onPress={() => setPhase('pick')} style={styles.gap} testID="video-edit" />
      </>
    );
  } else {
    body = (
      <View style={styles.error} testID="video-error">
        <View style={[styles.badge, { backgroundColor: colors.dangerSoft }]}>
          <Icon name="video" size={28} color={colors.dangerInk} />
        </View>
        <Txt variant="title" align="center" accessibilityRole="header" accessibilityLiveRegion="polite">
          {t('clips:s08.error')}
        </Txt>
      </View>
    );
    foot = <Button label={t('clips:s08.tryAgain')} block onPress={() => void create()} testID="video-retry" />;
  }

  return (
    <View style={[styles.flex, { backgroundColor: colors.bg }]} testID={`video-${phase}`}>
      <AppBar title={t('clips:s08.title')} onBack={back} />
      <ScrollView style={styles.flex} contentContainerStyle={[styles.scroll, { paddingLeft: insets.left, paddingRight: insets.right }]}>
        {body}
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: insets.bottom + 12, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]}>{foot}</View>

      <ConfirmDialog visible={asking} title={t('clips:s08.stopTitle')} cancelLabel={t('clips:s08.keepGoing')} confirmLabel={t('clips:s08.stop')} destructive onCancel={() => setAsking(false)} onConfirm={stop} />
      <ConfirmDialog visible={noSpace} single title={t('clips:s08.noSpace')} body={t('clips:s08.noSpaceBody')} confirmLabel={t('clips:s08.ok')} onCancel={() => setNoSpace(false)} onConfirm={() => setNoSpace(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 1, paddingBottom: 12 },
  pick: { flexDirection: 'row', gap: 16, paddingHorizontal: 16, paddingTop: 4 },
  pickStacked: { flexDirection: 'column', alignItems: 'center' },
  controls: { flex: 1, minWidth: 0 },
  controlsStacked: { alignSelf: 'stretch' },
  label: { marginBottom: 8 },
  styles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  styleButton: { flexGrow: 1, flexBasis: '45%', minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 2, borderWidth: 1, paddingVertical: 6 },
  colorsHead: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 14, marginBottom: 2 },
  palettes: { flexDirection: 'row', flexWrap: 'wrap' },
  paletteCell: { width: '33.33%', minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  paletteRing: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  paletteDot: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  paletteInner: { width: 14, height: 14, borderRadius: 7 },
  switches: { marginHorizontal: 16, marginTop: 20 },
  frame: { overflow: 'hidden', alignSelf: 'center' },
  previewPlay: { position: 'absolute', alignSelf: 'center', top: '42.5%', width: 48, height: 48, marginTop: -24, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  work: { paddingTop: 24 },
  workOver: { alignItems: 'center', justifyContent: 'center', paddingTop: 24, paddingHorizontal: 80, gap: 40 },
  workText: { maxWidth: 220 },
  done: { paddingTop: 12 },
  error: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 40, paddingBottom: 60 },
  badge: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  foot: { paddingTop: 12 },
  gap: { marginTop: 4 },
});
