/**
 * S-04 Recording (product.md S-04, §3.2, §3.3). Starts at once (no 3-2-1); Pause / Resume; Stop saves and opens Studio
 * (no name asked; under 0.5 s nothing is kept). From 9:00 the clock turns to the warning colour and "1:00 left" counts
 * down; at 10:00 the engine stops by itself. Cancel (or Android Back) pauses first, then asks "Discard this recording?".
 * Interruptions keep what was recorded: another app / a changed microphone → paused with a band; mic revoked, storage
 * under 20 MB, app left → the engine stops and saves, and this screen opens Studio with the matching message.
 */
import { router, useIsFocused } from 'expo-router';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  cancelRecording,
  onAutoStop,
  onElapsed,
  onInterrupted,
  onLevel,
  pauseRecording,
  resumeRecording,
  startRecording,
  stopRecording,
  type InterruptReason,
  type RecordingResult,
} from '@/engine/audioIO';
import { MIN_CLIP_MS } from '@/engine/types';
import { addOriginal, newRecordingPath } from '@/data/clips';
import { t } from '@/i18n';
import { font, firstContentShown } from '@/theme';
import { Button, ConfirmDialog, showToast, Txt, useBackStep } from '@/ui';
import { Band, LiveWave, RecordButton, StatusDisc, useReduceMotion, WbIcon } from '@/ui/wb';

import { useLevelBuffer } from './art';
import { deleteRelFile, studioHref } from './files';
import { useLook } from './look';
import { clock, errorCode, inLastMinute, levelToBar, QuietWatch, timeLeft } from './rules';

type Phase = 'starting' | 'recording' | 'paused' | 'saving';
const KEEP_AWAKE_TAG = 'warblebox-recording';
/** The live wave redraws at most this often (levels arrive ~30/s; drawing each is wasted work). */
const WAVE_FRAME_MS = 66;

// Only a known "away" state waits ('unknown' / unset at start counts as in front).
const away = (st: string | null | undefined) => st === 'background' || st === 'inactive';
/** How long an 'active' state is doubted after the engine stopped because the app left (JS hears 'background' later). */
const LEFT_SETTLE_MS = 1500;

/** Runs `fn` now if the app is in front, else the moment it comes back (a stop while the app was away, §3.2). */
function whenActive(fn: () => void): () => void {
  if (!away(AppState.currentState)) {
    fn();
    return () => {};
  }
  const sub = AppState.addEventListener('change', (s) => {
    if (away(s)) return;
    sub.remove();
    fn();
  });
  return () => sub.remove();
}

/**
 * The engine stopped because the app left (§3.2: Studio + the toast when the person comes back). Its event can reach JS
 * before AppState says 'background', so 'active' then is not believed: `fn` runs on the first 'active' after an away
 * state, or after LEFT_SETTLE_MS if no away state ever came (B-100: the toast was shown in the background and missed).
 */
function whenBack(fn: () => void): () => void {
  let seenAway = away(AppState.currentState);
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    over = true;
    clearTimeout(timer);
    sub.remove();
  };
  const sub = AppState.addEventListener('change', (s) => {
    if (over) return;
    if (away(s)) {
      seenAway = true;
      clearTimeout(timer);
    } else if (seenAway) {
      end();
      fn();
    }
  });
  if (!seenAway)
    timer = setTimeout(() => {
      if (over || seenAway || away(AppState.currentState)) return;
      end();
      fn();
    }, LEFT_SETTLE_MS);
  return end;
}

/** Shows what a stop leads to: now (a tap on Stop) or once the app is in front again (whenActive / whenBack). */
type Show = (fn: () => void) => () => void;
const now: Show = (fn) => {
  fn();
  return () => {};
};

export function RecordingScreen() {
  const l = useLook();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const [phase, setPhase] = useState<Phase>('starting');
  const [elapsed, setElapsed] = useState(0);
  const [band, setBand] = useState<InterruptReason | null>(null);
  const [quiet, setQuiet] = useState(false);
  const [asking, setAsking] = useState(false);
  const [full, setFull] = useState<{ id: number; silent: boolean } | null>(null);
  const [noSpace, setNoSpace] = useState(false);
  const [levels, setLevels] = useState<number[]>([]);
  const [waveH, setWaveH] = useState(0);
  const buffer = useLevelBuffer();
  const quietWatch = useRef(new QuietWatch());
  const phaseRef = useRef<Phase>('starting');
  /** Paused by Cancel itself: "Keep recording" goes on recording. */
  const autoPaused = useRef(false);
  /** Stopped, saved or discarded: nothing else may happen. */
  const done = useRef(false);
  const alive = useRef(true);
  const unwait = useRef<() => void>(() => {});

  const go = (p: Phase) => {
    phaseRef.current = p;
    if (alive.current) setPhase(p);
  };

  /**
   * The engine's file → an original → Studio (+ the stop's message). Under 0.5 s: nothing kept, back to Record. The clip is
   * kept at once; only what the person sees waits for `show` (B-009: kept after coming back, the stopped screen stayed ~2 s).
   */
  const finish = async (r: RecordingResult, show: Show = now) => {
    if (r.durationMs < MIN_CLIP_MS) {
      deleteRelFile(r.file);
      unwait.current = show(() => {
        showToast({ message: t('record:s04.tooShort'), tone: 'info' });
        router.back();
      });
      return;
    }
    const clip = await addOriginal({ file: r.file, durationMs: r.durationMs, origin: 'mic' });
    if (r.stoppedBy === 'no_space') {
      // "Storage almost full" first; OK opens Studio (DOI-CHIEU b-2: saved, not paused).
      unwait.current = show(() => {
        if (alive.current) setFull({ id: clip.id, silent: r.silent });
      });
      return;
    }
    const message =
      r.stoppedBy === 'limit' ? t('record:s04.limit') : r.stoppedBy === 'mic_revoked' ? t('record:s04.micOff') : r.stoppedBy === 'background' ? t('record:s04.leftApp') : null;
    unwait.current = show(() => {
      router.replace(studioHref(clip.id, r.silent));
      if (message) showToast({ message, tone: 'info' });
    });
  };

  useEffect(() => {
    alive.current = true;
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    const subs = [
      onElapsed((ms) => {
        // One render per new second: the clock shows whole seconds.
        setElapsed((prev) => (Math.floor(prev / 1000) === Math.floor(ms / 1000) ? prev : ms));
      }),
      onLevel((lv) => {
        if (phaseRef.current !== 'recording') return;
        buffer.push(levelToBar(lv));
        const q = quietWatch.current.level(lv, Date.now());
        setQuiet((prev) => (prev === q ? prev : q));
      }),
      onInterrupted((reason) => {
        if (done.current) return;
        quietWatch.current.reset();
        setQuiet(false);
        setBand(reason);
        go('paused');
      }),
      onAutoStop((r) => {
        if (done.current) return;
        done.current = true;
        go('saving');
        setAsking(false);
        void finish(r, r.stoppedBy === 'background' ? whenBack : whenActive).catch(() => {
          unwait.current = whenActive(() => router.back());
        });
      }),
    ];
    startRecording(newRecordingPath()).then(
      () => {
        if (!done.current) go('recording');
      },
      (e: unknown) => {
        done.current = true;
        const code = errorCode(e);
        if (code === 'no_space') {
          if (alive.current) setNoSpace(true);
          return;
        }
        if (code === 'mic_busy') showToast({ message: t('record:s03.micBusy'), tone: 'error' });
        router.back();
      },
    );
    return () => {
      alive.current = false;
      subs.forEach((u) => u());
      unwait.current();
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
      // Left some other way (a link, the system) while still recording: nothing half-done stays behind.
      if (!done.current) void cancelRecording().catch(() => {});
    };
    // The engine session is this screen's whole life: started once, ended on unmount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The live wave, at a steady frame rate while recording.
  useEffect(() => {
    if (phase !== 'recording') return;
    const id = setInterval(() => setLevels(buffer.snapshot()), WAVE_FRAME_MS);
    return () => clearInterval(id);
  }, [phase, buffer]);

  const pause = async () => {
    if (phaseRef.current !== 'recording') return;
    go('paused');
    quietWatch.current.reset();
    setQuiet(false);
    await pauseRecording().catch(() => {});
  };
  const resume = async () => {
    if (phaseRef.current !== 'paused' || done.current) return;
    setBand(null);
    autoPaused.current = false;
    quietWatch.current.reset();
    go('recording');
    await resumeRecording().catch(() => {});
  };
  const stop = async () => {
    if (done.current || phaseRef.current === 'starting') return;
    done.current = true;
    setAsking(false);
    go('saving');
    try {
      await finish(await stopRecording());
    } catch {
      router.back();
    }
  };
  const cancel = async () => {
    if (done.current) return;
    if (phaseRef.current === 'starting') {
      done.current = true;
      await cancelRecording().catch(() => {});
      router.back();
      return;
    }
    if (phaseRef.current === 'recording') {
      autoPaused.current = true;
      await pause();
    }
    setAsking(true);
  };
  const keep = () => {
    setAsking(false);
    if (autoPaused.current) void resume();
  };
  const discard = async () => {
    if (done.current) return;
    done.current = true;
    setAsking(false);
    await cancelRecording().catch(() => {});
    router.back();
  };

  useBackStep(focused, () => {
    void cancel();
    return true;
  });

  const paused = phase === 'paused';
  const last = inLastMinute(elapsed);
  const clockColor = last ? l.warning : l.ink;
  const pauseLabel = paused ? t('record:s04.resume') : t('record:s04.pause');
  const bandText = band === 'route_changed' ? t('record:s04.bandChanged') : t('record:s04.bandOtherApp');

  return (
    <View style={[styles.root, { backgroundColor: l.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]} onLayout={firstContentShown} testID="recording-screen">
      {/* Scrolls only when the content is taller than the screen (320 dp + 200 % text + the interruption band: B-103). */}
      <ScrollView style={styles.flex} contentContainerStyle={styles.scroll} bounces={false} showsVerticalScrollIndicator={false}>
        <View style={styles.top}>
          <Button variant="text" tone="ink" label={t('record:s04.cancel')} onPress={() => void cancel()} maxScale={1.5} testID="recording-cancel" style={styles.cancel} />
        </View>
        <View style={[styles.head, { paddingTop: band ? 8 : 32 }]}>
          {band ? null : (
            <View style={styles.status} testID={paused ? 'status-paused' : 'status-recording'}>
              {paused ? <WbIcon name="pause" size={16} color={l.ink2} solid /> : <BlinkDot color={l.accent} on={phase === 'recording'} />}
              <Txt variant="bodyStrong" style={{ color: paused ? l.ink2 : l.ink }}>
                {paused ? t('record:s04.paused') : t('record:s04.recording')}
              </Txt>
            </View>
          )}
          <Txt
            accessibilityLabel={t('record:s04.timerA11y', { time: clock(elapsed) })}
            variant="timer"
            maxFontSizeMultiplier={1.3}
            style={[styles.timer, { color: clockColor }]}
            testID={last ? 'timer-warning' : 'timer'}
          >
            {clock(elapsed)}
          </Txt>
        </View>
        {band ? (
          <View style={styles.bandWrap}>
            <Band text={bandText} testID={`band-${band}`}>
              <Button variant="text" size="sm" label={t('record:s04.resume')} onPress={() => void resume()} testID="band-resume" />
              <Button variant="text" size="sm" tone="ink" label={t('record:s04.stop')} onPress={() => void stop()} testID="band-stop" />
            </Band>
          </View>
        ) : null}
        <View style={styles.waveBox} onLayout={(e) => setWaveH(Math.min(300, Math.floor(e.nativeEvent.layout.height)))}>
          {waveH > 0 ? <LiveWave levels={levels} height={waveH} paused={paused || phase === 'saving'} /> : null}
        </View>
        <View style={styles.quiet} testID={quiet && phase === 'recording' ? 'quiet-hint' : 'quiet-none'}>
          {quiet && phase === 'recording' ? (
            <>
              <WbIcon name="micOff" size={20} color={l.warning} />
              <Txt variant="bodyStrong" style={{ color: l.warning, flexShrink: 1 }} accessibilityLiveRegion="polite">
                {t('record:s04.quiet')}
              </Txt>
            </>
          ) : null}
        </View>
        <View style={styles.controls}>
          <View style={styles.side}>
            <Pressable
              onPress={() => void (paused ? resume() : pause())}
              disabled={phase === 'starting' || phase === 'saving'}
              accessibilityRole="button"
              accessibilityLabel={pauseLabel}
              accessibilityState={{ disabled: phase === 'starting' || phase === 'saving' }}
              style={[styles.pauseBtn, { backgroundColor: l.surface2 }]}
              testID={paused ? 'resume-button' : 'pause-button'}
            >
              <WbIcon name={paused ? 'mic' : 'pause'} size={24} color={l.ink} solid={!paused} />
            </Pressable>
            <Txt variant="caption" style={[styles.sideLabel, font(600, 13, 16)]} maxFontSizeMultiplier={1.5} importantForAccessibility="no" accessibilityElementsHidden>
              {pauseLabel}
            </Txt>
          </View>
          <RecordButton
            mode="stop"
            onPress={() => void stop()}
            disabled={phase === 'starting' || phase === 'saving'}
            accessibilityLabel={t('record:s04.stopA11y')}
            testID="stop-button"
          />
          <View style={styles.side} />
        </View>
        <Txt variant="caption" align="center" style={[styles.limit, last ? [font(600, 13, 18), { color: l.warning }] : { color: l.ink2 }]} testID={last ? 'time-left' : 'up-to'}>
          {last ? t('record:s04.left', { time: timeLeft(elapsed) }) : t('record:s04.upTo')}
        </Txt>
      </ScrollView>
      <ConfirmDialog
        visible={asking}
        title={t('record:s04.discardTitle')}
        cancelLabel={t('record:s04.keep')}
        confirmLabel={t('record:s04.discard')}
        destructive
        onCancel={keep}
        onConfirm={() => void discard()}
      />
      <ConfirmDialog
        visible={full !== null}
        single
        icon={<StatusDisc icon="hardDrive" tone="warning" />}
        title={t('record:s04.fullTitle')}
        body={t('record:s04.fullBody')}
        confirmLabel={t('record:ok')}
        onCancel={() => {}}
        onConfirm={() => {
          const f = full;
          setFull(null);
          if (f) router.replace(studioHref(f.id, f.silent));
        }}
      />
      <ConfirmDialog
        visible={noSpace}
        single
        icon={<StatusDisc icon="hardDrive" tone="warning" />}
        title={t('record:s03.noSpaceTitle')}
        body={t('record:s03.noSpaceBody')}
        confirmLabel={t('record:ok')}
        onCancel={() => {}}
        onConfirm={() => {
          setNoSpace(false);
          router.back();
        }}
      />
    </View>
  );
}

/** The red dot next to "Recording": blinks once a second (still when animations are off). */
function BlinkDot({ color, on }: { color: string; on: boolean }) {
  const reduce = useReduceMotion();
  const [v] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!on || reduce) {
      v.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 0.25, duration: 0, delay: 500, useNativeDriver: true }),
        Animated.timing(v, { toValue: 1, duration: 0, delay: 500, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [on, reduce, v]);
  return <Animated.View style={[styles.dot, { backgroundColor: color, opacity: v }]} />;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  scroll: { flexGrow: 1 },
  top: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
  cancel: { alignSelf: 'center' },
  head: { alignItems: 'center', paddingHorizontal: 16 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 22 },
  timer: { marginTop: 8, fontVariant: ['tabular-nums'] },
  bandWrap: { paddingTop: 12, paddingHorizontal: 16 },
  waveBox: { flex: 1, minHeight: 80, justifyContent: 'center' },
  quiet: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  controls: { flexDirection: 'row', alignItems: 'flex-start', paddingTop: 16, paddingBottom: 8 },
  side: { flex: 1, alignItems: 'center' },
  sideLabel: { marginTop: 8, textAlign: 'center' },
  pauseBtn: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  limit: { paddingTop: 8, paddingBottom: 20, paddingHorizontal: 16 },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
