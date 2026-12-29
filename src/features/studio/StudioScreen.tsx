/**
 * S-05 Studio (product.md §3.4, §5 S-05 / S-06; mockup "S-05 Studio · …"): top bar (‹ · name, tap = rename · ⋯ Rename /
 * Delete / Record again), player bar, the row of what is in use, group filter, 25 voices; bottom bar Adjust · Layer ·
 * Background + Share + Save. One tap on a voice = hear it (no "Apply", §9.3). Unsaved settings stay per original
 * (`setStudioDraft`), a voice opened with "Change voice" (`from`) brings its settings.
 */
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  deleteClips,
  enterStudio,
  getStudioDraft,
  leaveStudio,
  renameClip,
  saveVoice,
  setStudioDraft,
  toggleFavorite,
  useClip,
  useFavoriteEffects,
  useVoicesOf,
  type Clip,
} from '@/data/clips';
import { AMBIENCES, EFFECTS, GROUP_NAMES, effectInfo } from '@/domain/effects';
import * as dsp from '@/engine/dsp';
import { EFFECT_GROUPS, type EffectGroup, type EffectId, type VoiceSettings } from '@/engine/types';
import { t } from '@/i18n';
import { routes } from '@/routes';
import { atLeastScale, useTheme } from '@/theme';
import { Button, Chip, ConfirmDialog, IconButton, Menu, MessageScreen, showToast, Txt, useToastOffset } from '@/ui';
import { AmbienceChip, Band, EffectTile, GroupTabs, PlayerBar, VoiceChip, WbIcon, voiceColumns, type WbIconName } from '@/ui/wb';

import { demoEngine, type DemoKind } from './demoEngine';
import {
  chooseLayer2,
  chooseOriginal,
  chooseVoice,
  defaultVoiceName,
  draftOf,
  EMPTY_SETTINGS,
  hasChanges,
  removeLayer2,
  resetParams,
  setAmbience,
  setAmbienceLevel,
  setParams,
  voice1,
  voice2,
} from './settings';
import { shareVoiceFile } from './share';
import { AdjustSheet, BackgroundSheet, LayerSheet, NameSheet, Rows } from './sheets';
import { usePreview, type PreviewEngine, type PreviewKey } from './usePreview';

/** Peaks under this everywhere = nobody spoke (the "couldn't hear anything" strip). */
export const SILENT_PEAK = 0.02;
const PEAK_BUCKETS = 96;
/**
 * Bottom bar and filter labels grow to ×1.4 at most (product.md §5.2: at 200 % the bar keeps icon + short label and
 * covers nothing; "Share" broke as "Shar-e" at 320 dp otherwise).
 */
const BAR_TEXT_MAX = 1.4;
/** From this width the Studio splits in two (tablet landscape, product.md §5.2). */
const SPLIT_WIDTH = 840;

type Filter = 'all' | 'favorites' | EffectGroup;
type SheetName = 'adjust' | 'layer' | 'background' | 'save' | 'rename';

export interface StudioScreenProps {
  originalId: number | null;
  fromVoiceId?: number | null;
  /** The recording that opened the Studio heard nothing (`?silent=1` from Recording, product.md S-05). */
  silent?: boolean;
  /** Development builds: simulated engine (src/features/studio/demoEngine.ts). */
  demo?: DemoKind | null;
}

export function StudioScreen({ originalId, fromVoiceId, silent, demo }: StudioScreenProps) {
  const asked = useClip(originalId ?? 0);
  const source = useClip(asked?.kind === 'voice' ? (asked.sourceId ?? 0) : 0);
  const fromParam = useClip(fromVoiceId ?? 0);
  // Kept while the screen goes away after "Delete", so the pop animation shows the Studio, not an error page.
  const [kept, setKept] = useState<Clip | null>(null);
  const original = (asked?.kind === 'original' ? asked : source) ?? kept;
  const from = asked?.kind === 'voice' ? asked : fromParam;
  const fromVoice = from?.sourceId === original?.id ? from : null;
  if (!original) {
    return (
      <MessageScreen title={t('studio:gone.title')} body={t('studio:gone.body')} actionLabel={t('studio:gone.home')} onAction={() => router.replace(routes.home())} />
    );
  }
  return (
    <Studio
      // A new "Change voice" on the same original (the router reuses the screen, only the params change) starts over.
      key={`${original.id}-${fromVoice?.id ?? ''}`}
      original={original}
      fromVoice={fromVoice}
      silentTake={!!silent}
      demo={__DEV__ ? (demo ?? null) : null}
      onLeaving={() => setKept(original)}
    />
  );
}

function Studio({
  original,
  fromVoice,
  silentTake,
  demo,
  onLeaving,
}: {
  original: Clip;
  fromVoice: Clip | null;
  silentTake: boolean;
  demo: DemoKind | null;
  onLeaving: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const big = atLeastScale(fontScale, 1.6);
  // Tablet landscape: split screen; the grid's columns follow its own room.
  const split = width >= SPLIT_WIDTH;
  const paneWidth = Math.round(Math.min(440, Math.max(340, width * 0.36)));
  const cols = voiceColumns(split ? width - paneWidth - 32 : width, fontScale);

  const engine = useMemo<PreviewEngine>(() => (demo ? demoEngine(dsp, demo, original.durationMs) : dsp), [demo, original.durationMs]);
  const [start] = useState(() => {
    const draft = getStudioDraft(original.id);
    const settings = fromVoice?.settings ?? draft ?? EMPTY_SETTINGS;
    return { settings, fresh: !fromVoice?.settings && !draft };
  });
  const [settings, setSettings] = useState<VoiceSettings>(start.settings);
  const [hint, setHint] = useState(start.fresh);
  const [failed, setFailed] = useState<EffectId | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [adjustTab, setAdjustTab] = useState<0 | 1>(0);
  const [dialog, setDialog] = useState<'delete' | 'noSpace' | null>(null);
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);
  const busyRef = useRef(false);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [barHeight, setBarHeight] = useState(0);
  useToastOffset(barHeight ? barHeight + 12 : 0);
  const favorites = useFavoriteEffects();
  const voices = useVoicesOf(original.id);

  const preview = usePreview(engine, original.file, original.durationMs, (key: PreviewKey) => {
    if (key === 'original') return showToast({ message: t('studio:toast.playFailed'), tone: 'error', icon: 'alert' });
    setFailed(key);
    showToast({ message: t('studio:toast.applyFailed', { voice: effectInfo(key).name }), tone: 'error', icon: 'alert' });
  });

  /** Settings changed by a choice: remembered for this original (product.md §3.4: no "discard changes?"). */
  const update = (next: VoiceSettings) => {
    setSettings(next);
    setStudioDraft(original.id, draftOf(next));
  };
  const play = (next: VoiceSettings, fromSourceMs = 0) => {
    setFailed(null);
    preview.start(next, fromSourceMs);
  };

  // Render cache housekeeping (product.md §3.5): idle > 1 h or > 200 MB is cleared on the way in, an hour after leaving.
  useEffect(() => {
    enterStudio();
    return () => leaveStudio();
  }, []);

  // First open after a recording: the original plays once, with the hint over the grid.
  const autoPlayed = useRef(false);
  useEffect(() => {
    if (autoPlayed.current || !start.fresh) return;
    autoPlayed.current = true;
    preview.start(EMPTY_SETTINGS, 0);
  }, [preview, start.fresh]);

  useEffect(() => {
    let live = true;
    engine.peaks(original.file, PEAK_BUCKETS).then(
      (p) => live && setPeaks(p),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [engine, original.file]);
  const silent = silentTake || (!!peaks && peaks.length > 0 && Math.max(...peaks) < SILENT_PEAK);

  const first = voice1(settings);
  const second = voice2(settings);
  const locked = busy != null;
  const pickFirst = () => showToast({ message: t('studio:toast.pickVoice'), tone: 'info' });

  // ── Choices ────────────────────────────────────────────────────────────────
  const pickVoice = (effect: EffectId) => {
    if (busyRef.current) return;
    setHint(false);
    const next = first?.effect === effect ? settings : chooseVoice(settings, effect);
    if (next !== settings) update(next);
    play(next);
  };
  const pickOriginal = () => {
    if (busyRef.current) return;
    const next = chooseOriginal(settings);
    update(next);
    play(next);
  };
  const onParams = (index: 0 | 1, params: VoiceSettings['layers'][number]['params'], commit: boolean) => {
    const next = setParams(settings, index, params);
    if (!commit) return setSettings(next);
    const at = preview.sourcePosition(settings);
    update(next);
    play(next, at);
  };
  const onReset = (index: 0 | 1) => {
    const at = preview.sourcePosition(settings);
    const next = resetParams(settings, index);
    update(next);
    play(next, at);
  };
  const pickLayer = (effect: EffectId) => {
    const r = chooseLayer2(settings, effect);
    if (!r.ok) return r.reason === 'reverse_twice' ? showToast({ message: t('studio:toast.reverseOn'), tone: 'info' }) : pickFirst();
    update(r.settings);
    play(r.settings);
    setSheet(null);
  };
  const dropLayer = () => {
    const next = removeLayer2(settings);
    update(next);
    play(next);
    setSheet(null);
  };
  const pickAmbience = (id: (typeof AMBIENCES)[number]['id']) => {
    const next = setAmbience(settings, id);
    update(next);
    play(next);
  };
  const onLevel = (level: number, commit: boolean) => {
    const next = setAmbienceLevel(settings, level);
    if (!commit) return setSettings(next);
    const at = preview.sourcePosition(settings);
    update(next);
    if (next.ambience !== 'none') play(next, at);
  };
  const openAdjust = (tab: 0 | 1) => {
    if (!first) return pickFirst();
    setAdjustTab(tab);
    setSheet('adjust');
  };
  const openLayer = () => (first ? setSheet('layer') : pickFirst());

  // ── Save / Share ───────────────────────────────────────────────────────────
  const lock = (kind: 'save' | 'share') => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(kind);
    preview.stop();
    return true;
  };
  const unlock = () => {
    busyRef.current = false;
    setBusy(null);
  };
  const failSave = (e: unknown) => {
    unlock();
    const code = (e as { code?: string } | null)?.code;
    if (code === 'no_space') setDialog('noSpace');
    else if (code !== 'cancelled') showToast({ message: t('studio:toast.saveFailed'), tone: 'error', icon: 'alert' });
  };
  const onSave = () => (hasChanges(settings) ? setSheet('save') : pickFirst());
  const save = async (name: string) => {
    setSheet(null);
    if (!lock('save')) return;
    try {
      const { clip, existed } = await saveVoice(original.id, settings, name);
      setStudioDraft(original.id, null);
      showToast({ message: t(existed ? 'studio:toast.alreadySaved' : 'studio:toast.saved'), icon: 'check' });
      router.replace(routes.clip(clip.id));
    } catch (e) {
      failSave(e);
    }
  };
  const share = async () => {
    if (!hasChanges(settings)) return pickFirst();
    if (!lock('share')) return;
    let saved: Awaited<ReturnType<typeof saveVoice>>;
    try {
      saved = await saveVoice(original.id, settings, defaultVoiceName(original.name, settings));
    } catch (e) {
      return failSave(e);
    }
    try {
      await shareVoiceFile(saved.clip.file, saved.clip.name);
      showToast({ message: t(saved.existed ? 'studio:toast.alreadySaved' : 'studio:toast.saved'), icon: 'check' });
    } catch {
      showToast({ message: t('studio:toast.shareFailed'), tone: 'error', icon: 'alert' });
    }
    unlock();
  };

  // ── Menu ───────────────────────────────────────────────────────────────────
  const goBack = () => (router.canGoBack() ? router.back() : router.replace(routes.home()));
  const recordAgain = () => {
    preview.stop();
    router.replace(routes.recording());
  };
  const rename = async (name: string) => {
    setSheet(null);
    try {
      await renameClip(original.id, name);
      showToast({ message: t('studio:toast.renamed'), icon: 'check' });
    } catch {
      showToast({ message: t('studio:toast.saveFailed'), tone: 'error', icon: 'alert' });
    }
  };
  const remove = async () => {
    setDialog(null);
    preview.stop();
    setStudioDraft(original.id, null);
    onLeaving();
    goBack();
    await deleteClips([original.id]);
    showToast({ message: t('studio:toast.deleted'), icon: 'check' });
  };

  // ── Grid ───────────────────────────────────────────────────────────────────
  const tile = (effect: EffectId, prefix = 'tile') => {
    const favorite = favorites.includes(effect);
    return (
      <View key={`${prefix}-${effect}`} style={styles.flex}>
        <Menu
          items={[
            {
              key: 'fav',
              label: t(favorite ? 'studio:favorites.remove' : 'studio:favorites.add'),
              icon: favorite ? 'star' : 'starf',
              onPress: () =>
                void toggleFavorite(effect).then((on) => showToast({ message: t(on ? 'studio:favorites.added' : 'studio:favorites.removed'), icon: 'starf' })),
            },
          ]}
          trigger={(open) => (
            <EffectTile
              effect={effectInfo(effect)}
              selected={first?.effect === effect}
              state={
                failed === effect
                  ? 'failed'
                  : preview.key === effect && preview.status === 'loading'
                    ? 'loading'
                    : preview.key === effect && preview.status === 'playing'
                      ? 'playing'
                      : 'idle'
              }
              favorite={favorite}
              onPress={() => pickVoice(effect)}
              onLongPress={locked ? undefined : open}
              testID={`${prefix}-${effect}`}
            />
          )}
        />
      </View>
    );
  };
  const groupHead = (label: string, star = false) => (
    <View style={styles.groupHead} accessibilityRole="header">
      {star ? <WbIcon name="star" size={16} color={colors.ink2} solid /> : null}
      <Txt variant="label" color="ink2">
        {label}
      </Txt>
    </View>
  );
  const grid = () => {
    if (filter === 'favorites') {
      return favorites.length ? (
        <Rows cols={cols} gap={8}>
          {favorites.map((e) => tile(e, 'fav'))}
        </Rows>
      ) : (
        <Txt color="ink2" style={styles.empty}>
          {t('studio:favoritesEmpty')}
        </Txt>
      );
    }
    if (filter !== 'all') {
      return (
        <Rows cols={cols} gap={8}>
          {EFFECTS.filter((e) => e.group === filter).map((e) => tile(e.id))}
        </Rows>
      );
    }
    return (
      <>
        {favorites.length ? (
          <View>
            {groupHead(t('studio:filter.favorites'), true)}
            <Rows cols={cols} gap={8}>
              {favorites.map((e) => tile(e, 'fav'))}
            </Rows>
          </View>
        ) : null}
        {EFFECT_GROUPS.map((g) => (
          <View key={g}>
            {groupHead(GROUP_NAMES[g])}
            <Rows cols={cols} gap={8}>
              {EFFECTS.filter((e) => e.group === g).map((e) => tile(e.id))}
            </Rows>
          </View>
        ))}
      </>
    );
  };

  const filters: { key: Filter; label: string; icon?: WbIconName }[] = [
    { key: 'all', label: t('studio:filter.all') },
    { key: 'favorites', label: t('studio:filter.favorites'), icon: 'star' },
    ...EFFECT_GROUPS.map((g) => ({ key: g, label: GROUP_NAMES[g] })),
  ];
  const ambience = AMBIENCES.find((a) => a.id === settings.ambience);

  // Player, strip, chips and filter. At big text they scroll away with the grid, which would else get one row (320 dp, 200 %).
  const header = (
    <>
      <View style={styles.player}>
        <PlayerBar
          peaks={peaks ?? []}
          duration={(preview.status === 'idle' ? preview.durationMs || original.durationMs : preview.durationMs) / 1000}
          position={preview.positionMs / 1000}
          playing={preview.status === 'playing'}
          busy={preview.status === 'loading'}
          built={preview.status === 'idle' ? undefined : preview.renderedMs / 1000}
          onToggle={() => preview.toggle(settings)}
          onSeek={(seconds) => preview.seek(Math.round(seconds * 1000), settings)}
          testID="player"
        />
      </View>

      {silent ? (
        <View style={styles.band}>
          <Band text={t('studio:silent')} testID="studio-silent">
            <Button label={t('studio:menu.recordAgain')} variant="text" size="sm" onPress={recordAgain} testID="silent-record-again" />
          </Band>
        </View>
      ) : null}

      {/* What is in use */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.noGrow} contentContainerStyle={styles.chips}>
        <Chip label={t('studio:chips.original')} selected={!first} onPress={pickOriginal} testID="chip-original" />
        {first ? (
          <VoiceChip id={first.effect} label={effectInfo(first.effect).name} selected={!second} onPress={() => openAdjust(0)} testID="chip-voice1" />
        ) : null}
        {second ? (
          <VoiceChip id={second.effect} label={effectInfo(second.effect).name} selected onPress={() => openAdjust(1)} testID="chip-voice2" />
        ) : (
          <Chip
            label={t('studio:chips.layer')}
            leading={<WbIcon name="plus" size={16} color={colors.ink} />}
            accessibilityLabel={t('studio:chips.addLayer')}
            onPress={openLayer}
            testID="chip-layer"
          />
        )}
        {ambience && ambience.id !== 'none' ? (
          <AmbienceChip id={ambience.id} label={ambience.name} onPress={() => setSheet('background')} testID="chip-background" />
        ) : null}
      </ScrollView>
    </>
  );
  const tabs = <GroupTabs tabs={filters} value={filter} onChange={setFilter} />;

  const gridScroll = (withHeader: boolean) => (
    <ScrollView style={styles.flex} pointerEvents={locked ? 'none' : 'auto'} testID="studio-grid">
      {withHeader ? header : null}
      {withHeader ? tabs : null}
      <View style={[styles.grid, locked && styles.dim]}>
        {hint ? (
          <Txt variant="strong" style={styles.hint} testID="studio-hint">
            {t('studio:hint')}
          </Txt>
        ) : null}
        {grid()}
      </View>
    </ScrollView>
  );
  const topBar = (
    <>
      {/* Top bar */}
      <View style={styles.top}>
        <IconButton icon="back" accessibilityLabel={t('studio:top.back')} onPress={goBack} testID="studio-back" />
        <Pressable
          onPress={() => setSheet('rename')}
          accessibilityRole="button"
          accessibilityLabel={original.name}
          accessibilityHint={t('studio:top.renameHint')}
          style={styles.name}
          testID="studio-name"
        >
          <Txt variant="headline" numberOfLines={2}>
            {original.name}
          </Txt>
        </Pressable>
        <Menu
          align="right"
          items={[
            { key: 'rename', label: t('studio:menu.rename'), icon: 'pen', onPress: () => setSheet('rename') },
            { key: 'delete', label: t('studio:menu.delete'), icon: 'trash', danger: true, onPress: () => setDialog('delete') },
            { key: 'again', label: t('studio:menu.recordAgain'), icon: 'restore', onPress: recordAgain },
          ]}
          trigger={(open) => <IconButton icon="more" accessibilityLabel={t('studio:top.more')} onPress={open} testID="studio-more" />}
        />
      </View>
    </>
  );
  const bottomBar = (
    <>
      {/* Bottom bar */}
      <View
        onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)}
        style={[styles.bar, { borderTopColor: colors.line, backgroundColor: colors.bg, paddingBottom: insets.bottom + 4 }]}
      >
        <View style={[styles.tools, big && styles.toolsBig]}>
          <Tool icon="slidersHorizontal" label={t('studio:bar.adjust')} stacked={big} onPress={() => openAdjust(0)} testID="bar-adjust" />
          <Tool icon="layers" label={t('studio:bar.layer')} stacked={big} onPress={openLayer} testID="bar-layer" />
          <Tool icon="waves" label={t('studio:bar.background')} stacked={big} onPress={() => setSheet('background')} testID="bar-background" />
        </View>
        <View style={styles.actions}>
          <Button
            label={t('studio:bar.share')}
            variant="secondary"
            icon="share"
            loading={busy === 'share'}
            onPress={share}
            maxScale={BAR_TEXT_MAX}
            style={styles.share}
            testID="studio-share"
          />
          <Button
            label={busy === 'save' ? t('studio:bar.saving') : t('studio:bar.save')}
            onPress={busy ? undefined : onSave}
            maxScale={BAR_TEXT_MAX}
            style={styles.save}
            testID="studio-save"
          />
        </View>
      </View>
    </>
  );

  return (
    <View style={[styles.flex, { backgroundColor: colors.bg, paddingTop: insets.top }]} testID="studio">
      {split ? (
        // Tablet landscape (product.md §5.2): player + chips + the bar on the left, the voices on the right.
        <View style={[styles.flex, styles.split]}>
          <View style={[styles.pane, { width: paneWidth, borderRightColor: colors.line }]}>
            {topBar}
            <ScrollView style={styles.flex}>{header}</ScrollView>
            {bottomBar}
          </View>
          <View style={styles.flex}>
            {tabs}
            {gridScroll(false)}
          </View>
        </View>
      ) : (
        <>
          {topBar}
          {big ? null : header}
          {big ? null : tabs}
          {gridScroll(big)}
          {bottomBar}
        </>
      )}

      <AdjustSheet
        visible={sheet === 'adjust'}
        settings={settings}
        tab={adjustTab}
        onTab={setAdjustTab}
        onParams={onParams}
        onReset={onReset}
        onClose={() => setSheet(null)}
      />
      <LayerSheet visible={sheet === 'layer'} settings={settings} onPick={pickLayer} onRemove={dropLayer} onClose={() => setSheet(null)} />
      <BackgroundSheet visible={sheet === 'background'} settings={settings} onPick={pickAmbience} onLevel={onLevel} onClose={() => setSheet(null)} />
      <NameSheet
        visible={sheet === 'save'}
        title={t('studio:name.saveTitle')}
        initial={defaultVoiceName(original.name, settings)}
        onSave={(name) => void save(name)}
        onClose={() => setSheet(null)}
        testID="sheet-save"
      />
      <NameSheet
        visible={sheet === 'rename'}
        title={t('studio:name.renameTitle')}
        initial={original.name}
        onSave={(name) => void rename(name)}
        onClose={() => setSheet(null)}
        testID="sheet-rename"
      />
      <ConfirmDialog
        visible={dialog === 'delete'}
        title={voices.length ? t('studio:delete.withVoices', { count: voices.length }) : t('studio:delete.one', { name: original.name })}
        body={t('studio:delete.body')}
        cancelLabel={t('studio:delete.cancel')}
        confirmLabel={t('studio:delete.confirm')}
        destructive
        onCancel={() => setDialog(null)}
        onConfirm={() => void remove()}
      />
      <ConfirmDialog
        visible={dialog === 'noSpace'}
        title={t('studio:noSpace.title')}
        body={t('studio:noSpace.body')}
        confirmLabel={t('studio:noSpace.ok')}
        single
        onCancel={() => setDialog(null)}
        onConfirm={() => setDialog(null)}
      />
    </View>
  );
}

/** Bottom-bar tool. `stacked` (big text): icon over a short label, three equal columns — one row, nothing hidden (§5.2). */
function Tool({ icon, label, stacked, onPress, testID }: { icon: WbIconName; label: string; stacked: boolean; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={[styles.tool, stacked && styles.toolStacked]} testID={testID}>
      <WbIcon name={icon} size={20} color={colors.ink} />
      <Txt variant="label" align="center" maxFontSizeMultiplier={stacked ? 1.2 : BAR_TEXT_MAX}>
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  split: { flexDirection: 'row' },
  pane: { borderRightWidth: 1 },
  noGrow: { flexGrow: 0, flexShrink: 0 },
  top: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
  name: { flex: 1, minHeight: 48, justifyContent: 'center', paddingHorizontal: 4 },
  player: { paddingTop: 4, paddingBottom: 8 },
  band: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 },
  chips: { paddingHorizontal: 16, gap: 8, alignItems: 'center', minHeight: 48 },
  grid: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16 },
  hint: { paddingTop: 4, paddingBottom: 8 },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 16, paddingBottom: 8 },
  empty: { paddingTop: 16 },
  dim: { opacity: 0.4 },
  bar: { borderTopWidth: 1, paddingHorizontal: 16, paddingTop: 4 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 12 },
  tool: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 4 },
  toolsBig: { flexWrap: 'nowrap', paddingHorizontal: 0 },
  toolStacked: { flex: 1, flexDirection: 'column', gap: 2, paddingVertical: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  share: { flexGrow: 1, flexBasis: 120 },
  save: { flexGrow: 1.6, flexBasis: 160 },
});
