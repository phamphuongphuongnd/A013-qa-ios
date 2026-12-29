/**
 * S-10 Importing (product.md S-10, §3.5, §3.6): a picked file / video → mono WAV → an original → Studio. Probe first
 * (type, sound track), then free space ((length × bit rate) + 20 MB), then "longer than 10 minutes?" (use the first 10),
 * then the import with its progress. Cancel (or Android Back) stops it. Errors: a one-button dialog, OK → back to Record.
 */
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cancelImport, freeBytes, importMedia, probeMedia, type ImportProbe } from '@/engine/audioIO';
import { MAX_RECORDING_MS } from '@/engine/types';
import { addOriginal, newRecordingPath } from '@/data/clips';
import { t } from '@/i18n';
import { routes } from '@/routes';
import { firstContentShown } from '@/theme';
import { Button, ConfirmDialog, Txt, useBackStep } from '@/ui';
import { StatusDisc, type WbIconName } from '@/ui/wb';

import { useLook } from './look';
import { IconDisc } from './parts';
import { forgetPicked, pickedName } from './pickers';
import { errorCode, importClipName, importDisplayName, importNeedsBytes, importProblem, type ImportProblem } from './rules';

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const PROBLEM_TEXT = {
  unsupported: 'record:s10.unsupported',
  noAudio: 'record:s10.noAudio',
  corrupt: 'record:s10.corrupt',
  tooShort: 'record:s10.tooShort',
  noSpace: 'record:s10.noSpace',
} as const satisfies Record<ImportProblem, string>;

/** The disc over each error's title (mockup S-10 frames). */
const PROBLEM_ICON: Record<ImportProblem, { icon: WbIconName; tone: 'error' | 'warning' }> = {
  unsupported: { icon: 'fileX', tone: 'error' },
  noAudio: { icon: 'volumeX', tone: 'error' },
  corrupt: { icon: 'triangleAlert', tone: 'error' },
  tooShort: { icon: 'scissors', tone: 'error' },
  noSpace: { icon: 'hardDrive', tone: 'warning' },
};

export function ImportingScreen() {
  const l = useLook();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ uri?: string; kind?: string }>();
  const uri = first(params.uri) ?? '';
  const kind = first(params.kind) === 'video' ? 'video' : 'file';
  const [probe, setProbe] = useState<ImportProbe | null>(null);
  const [percent, setPercent] = useState(0);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<ImportProblem | null>(null);
  const left = useRef(false);
  const started = useRef(false);

  const leave = () => {
    if (left.current) return;
    left.current = true;
    forgetPicked(uri);
    router.back();
  };
  const fail = (p: ImportProblem | 'cancelled') => {
    if (left.current) return;
    if (p === 'cancelled') leave();
    else setProblem(p);
  };

  const run = async (pr: ImportProbe) => {
    if (started.current || left.current) return;
    started.current = true;
    const out = newRecordingPath();
    try {
      const r = await importMedia(uri, out, MAX_RECORDING_MS, (f) => {
        const p = Math.max(0, Math.min(100, Math.floor(f * 100)));
        if (!left.current) setPercent((prev) => (prev === p ? prev : p));
      });
      if (left.current) return;
      const clip = await addOriginal({ file: out, durationMs: r.durationMs, origin: kind, name: importClipName(pickedName(uri), pr.name) });
      if (left.current) return;
      left.current = true;
      forgetPicked(uri);
      router.replace(routes.studio(clip.id));
    } catch (e) {
      fail(importProblem(errorCode(e)));
    }
  };

  useEffect(() => {
    if (!uri) {
      leave();
      return;
    }
    let alive = true;
    void (async () => {
      let pr: ImportProbe;
      try {
        pr = await probeMedia(uri);
      } catch (e) {
        if (alive) fail(importProblem(errorCode(e)));
        return;
      }
      if (!alive || left.current) return;
      setProbe(pr);
      const free = await freeBytes().catch(() => Number.POSITIVE_INFINITY);
      if (!alive || left.current) return;
      if (free < importNeedsBytes(pr.durationMs)) return fail('noSpace');
      if (pr.durationMs > MAX_RECORDING_MS) return setAsking(true);
      await run(pr);
    })();
    return () => {
      alive = false;
    };
    // One import per screen; the URI does not change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancel = () => {
    if (left.current) return;
    cancelImport();
    leave();
  };
  useBackStep(focused, () => {
    cancel();
    return true;
  });

  const name = importDisplayName(pickedName(uri), probe?.name, uri);
  return (
    <View style={[styles.root, { backgroundColor: l.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]} onLayout={firstContentShown} testID="importing-screen">
      <View style={styles.middle}>
        <IconDisc icon={kind === 'video' ? 'film' : 'fileAudio'} size={96} iconSize={40} bg={l.surface2} fg={l.ink} />
        {/* No real name (Photo Picker's "<uuid>.mp4"): the line is left out, not a machine id. */}
        {name ? (
          <Txt variant="titleSm" align="center" style={styles.name} testID="importing-name">
            {name}
          </Txt>
        ) : null}
        <Txt align="center" style={[{ color: l.ink2 }, !name && styles.name]}>
          {t('record:s10.ready')}
        </Txt>
      </View>
      <View
        style={styles.progress}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t('record:s10.progressA11y', { value: percent })}
        accessibilityValue={{ min: 0, max: 100, now: percent }}
        testID="importing-progress"
      >
        <View style={[styles.track, { backgroundColor: l.surface2 }]}>
          <View style={[styles.fill, { width: `${percent}%`, backgroundColor: l.accent }]} />
        </View>
        <Txt variant="bodyStrong" align="center" style={styles.percent}>
          {t('record:s10.percent', { value: percent })}
        </Txt>
      </View>
      <View style={styles.foot}>
        <Button block variant="tonal" label={t('record:s10.cancel')} onPress={cancel} testID="importing-cancel" />
      </View>
      <ConfirmDialog
        visible={asking}
        title={t('record:s10.longTitle')}
        body={t('record:s10.longBody')}
        cancelLabel={t('record:cancel')}
        confirmLabel={t('record:s10.useFirst')}
        onCancel={() => {
          setAsking(false);
          leave();
        }}
        onConfirm={() => {
          setAsking(false);
          if (probe) void run(probe);
        }}
      />
      <ConfirmDialog
        visible={problem !== null}
        single
        icon={problem ? <StatusDisc icon={PROBLEM_ICON[problem].icon} tone={PROBLEM_ICON[problem].tone} /> : undefined}
        title={problem ? t(PROBLEM_TEXT[problem]) : ''} confirmLabel={t('record:ok')} onCancel={leave} onConfirm={leave} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 4 },
  name: { marginTop: 20 },
  progress: { paddingHorizontal: 32, paddingBottom: 48, width: '100%', maxWidth: 600, alignSelf: 'center' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  percent: { marginTop: 12, fontVariant: ['tabular-nums'] },
  foot: { paddingHorizontal: 16, paddingVertical: 12, width: '100%', maxWidth: 600, alignSelf: 'center' },
});
