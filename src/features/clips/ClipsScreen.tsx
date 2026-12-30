/**
 * S-11 My clips (tab 2, mockup `lib`): "My clips" + sort menu · "Search clips" · All / Originals / Voices / With video ·
 * rows (FlashList: only the rows on screen are drawn, 100+ stay smooth — product.md §3.1) · "38 clips · 214 MB on this
 * phone". Long press → selecting ("3 selected" · "Select all" · delete). Empty and no-match states.
 */
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { deleteClips, useClips, useStorageSummary, type Clip, type ClipFilter, type ClipSort } from '@/data/clips';
import { t } from '@/i18n';
import { push } from '@/navigation/push';
import { useTopOnTabPress } from '@/navigation/useTopOnTabPress';
import { routes } from '@/routes';
import { isTabletWidth, useRelayoutEpoch, useTheme } from '@/theme';
import { Button, Chip, ChipRow, ConfirmDialog, FitLine, Icon, IconButton, Menu, SearchField, showToast, TabHeader, Txt, useBackStep, type MenuItem } from '@/ui';

import { afterMenu } from '../settings/afterModal';
import { deleteTitle, shareClip, studioRoute } from './actions';
import { ClipRow, type RowAction } from './ClipRow';
import { EmptyArt } from './EmptyArt';
import { formatBytes, rowSubtitle } from './format';
import { FILTER_LABEL, SORT_LABEL } from './labels';
import * as player from './player';
import { RenameDialog } from './RenameDialog';
import { setLibrarySelecting } from './selecting';

const FILTERS: readonly ClipFilter[] = ['all', 'originals', 'voices', 'with_video'];
const SORTS: readonly ClipSort[] = ['newest', 'oldest', 'name', 'longest'];

export function ClipsScreen() {
  const { colors, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const relayout = useRelayoutEpoch();
  const { width, height } = useWindowDimensions();
  const columns = libraryColumns(width, height);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ClipFilter>('all');
  const [sort, setSort] = useState<ClipSort>('newest');
  const clips = useClips({ search, filter, sort });
  const all = useClips();
  const summary = useStorageSummary();
  const playingId = player.usePlayingId();
  const [selected, setSelected] = useState<ReadonlySet<number> | null>(null);
  const [asking, setAsking] = useState<Clip[] | null>(null);
  const [renaming, setRenaming] = useState<Clip | null>(null);
  const deleting = useRef(false);
  const list = useRef<FlashListRef<Clip>>(null);
  const selecting = selected != null;

  const voices = useMemo(() => {
    const m = new Map<number, number>();
    for (const c of all) if (c.sourceId != null) m.set(c.sourceId, (m.get(c.sourceId) ?? 0) + 1);
    return m;
  }, [all]);

  // Leaving the tab stops a row that plays and ends selecting.
  useFocusEffect(
    useCallback(
      () => () => {
        player.stop();
        setSelected(null);
      },
      [],
    ),
  );
  // The tab bar hides while selecting (TODO(coordinator) in ./selecting.ts).
  useEffect(() => setLibrarySelecting(selecting), [selecting]);
  useEffect(() => () => setLibrarySelecting(false), []);
  useTopOnTabPress(() => list.current?.scrollToOffset({ offset: 0, animated: true }));
  useBackStep(selecting, () => (setSelected(null), true));

  const toggle = useCallback((c: Clip) => {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(c.id)) next.delete(c.id);
      else next.add(c.id);
      return next.size ? next : null;
    });
  }, []);
  const onOpen = useCallback((c: Clip) => (selecting ? toggle(c) : void push(routes.clip(c.id))), [selecting, toggle]);
  const onLongPress = useCallback((c: Clip) => (selecting ? toggle(c) : setSelected(new Set([c.id]))), [selecting, toggle]);
  const onPlay = useCallback((c: Clip) => {
    player.toggle(c.id, c.file, c.durationMs).catch(() => showToast({ message: t('clips:toast.failed'), tone: 'error' }));
  }, []);
  const onAction = useCallback((c: Clip, a: RowAction) => {
    // The share sheet waits for the menu's window on iOS, as a dialog does (B-400 family).
    if (a === 'share') return afterMenu(() => void shareClip(c));
    if (a === 'voice') return void push(studioRoute(c));
    afterMenu(() => (a === 'rename' ? setRenaming(c) : setAsking([c])));
  }, []);

  const runDelete = async () => {
    if (!asking || deleting.current) return;
    deleting.current = true;
    const ids = asking.map((c) => c.id);
    // The voices of a deleted original go too (product.md §3.1): stop whichever of them plays.
    player.stopIf([...ids, ...all.filter((c) => c.sourceId != null && ids.includes(c.sourceId)).map((c) => c.id)]);
    try {
      await deleteClips(ids);
      setAsking(null);
      setSelected(null);
      showToast({ message: t('clips:toast.deleted') });
    } catch {
      setAsking(null);
      showToast({ message: t('clips:toast.failed'), tone: 'error' });
    } finally {
      deleting.current = false;
    }
  };

  const sortItems: MenuItem[] = SORTS.map((s) => ({ key: s, label: SORT_LABEL[s](), selected: s === sort, onPress: () => setSort(s) }));

  const renderItem = ({ item, index }: { item: Clip; index: number }) => (
    <View
      style={[
        styles.cell,
        { backgroundColor: colors.surface, borderColor: colors.line },
        columns > 1
          ? // B-502: two columns on a landscape tablet, each row its own card.
            [styles.gridCell, { borderRadius: radius.card }, index % 2 === 0 ? styles.gridLeft : styles.gridRight]
          : [
              index === 0 && { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card },
              index === clips.length - 1 ? { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card } : { borderBottomWidth: StyleSheet.hairlineWidth },
            ],
      ]}
      testID={`cell-${item.id}`}
    >
      <ClipRow
        clip={item}
        subtitle={rowSubtitle(item)}
        playing={playingId === item.id}
        selecting={selecting}
        selected={!!selected?.has(item.id)}
        onOpen={onOpen}
        onPlay={onPlay}
        onLongPress={onLongPress}
        onAction={onAction}
      />
    </View>
  );

  const footer = clips.length ? (
    <Txt variant="caption" color="inkMuted" align="center" style={styles.foot} testID="clips-foot">
      {t('clips:s11.foot', { count: summary.count, size: formatBytes(summary.bytes) })}
    </Txt>
  ) : null;

  let body;
  if (!all.length) {
    body = (
      <View style={styles.center} testID="clips-empty">
        <EmptyArt />
        <Txt variant="title" align="center" accessibilityRole="header" style={styles.emptyTitle}>
          {t('clips:s11.emptyTitle')}
        </Txt>
        <Txt color="inkMuted" align="center">
          {t('clips:s11.emptyBody')}
        </Txt>
        <Button label={t('clips:s11.record')} onPress={() => router.navigate(routes.home())} style={styles.emptyButton} testID="clips-record" />
      </View>
    );
  } else if (!clips.length) {
    body = (
      <View style={styles.noMatch} testID="clips-nomatch">
        <Icon name="search" size={40} color={colors.inkMuted} />
        <Txt variant="title" align="center" style={styles.emptyTitle}>
          {search.trim() ? t('clips:s11.noMatch', { query: search.trim() }) : t('clips:s11.emptyTitle')}
        </Txt>
      </View>
    );
  } else {
    body = (
      <FlashList
        ref={list}
        // Text size changed while open: FlashList keeps the heights it measured — start over (starter BB-93).
        key={`${relayout}-${columns}`}
        numColumns={columns}
        maintainVisibleContentPosition={{ disabled: true }}
        data={clips}
        renderItem={renderItem}
        keyExtractor={(c) => String(c.id)}
        extraData={[playingId, selected, selecting]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingTop: 4, paddingBottom: 16 + (selecting ? insets.bottom : 0) }}
        ListFooterComponent={footer}
        testID="clips-list"
      />
    );
  }

  return (
    <View style={styles.flex} testID="clips">
      {selecting ? (
        <View style={[styles.selectBar, { paddingTop: insets.top, backgroundColor: colors.bg }]} testID="select-bar">
          <IconButton icon="x" accessibilityLabel={t('clips:s11.close')} onPress={() => setSelected(null)} testID="select-close" />
          <FitLine variant="titleSm" accessibilityRole="header" style={styles.flexText} accessibilityLiveRegion="polite" testID="select-title">
            {t('clips:s11.selectedCount', { count: selected.size })}
          </FitLine>
          <Button label={t('clips:s11.selectAll')} variant="text" size="sm" onPress={() => setSelected(new Set(clips.map((c) => c.id)))} testID="select-all" />
          <IconButton icon="trash" accessibilityLabel={t('clips:s11.deleteSelected')} onPress={() => setAsking(all.filter((c) => selected.has(c.id)))} testID="select-delete" />
        </View>
      ) : (
        <>
          <TabHeader
            title={t('clips:s11.title')}
            right={<Menu align="right" items={sortItems} trigger={(open) => <IconButton icon="sort" accessibilityLabel={t('clips:s11.sort')} onPress={open} testID="clips-sort" />} />}
          />
          <SearchField value={search} onChangeText={setSearch} placeholder={t('clips:s11.search')} style={styles.search} testID="clips-search" />
          <ChipRow style={styles.chips}>
            {FILTERS.map((f) => (
              <Chip key={f} label={FILTER_LABEL[f]()} selected={filter === f} onPress={() => setFilter(f)} testID={`filter-${f}`} />
            ))}
          </ChipRow>
        </>
      )}
      <View style={styles.flex}>{body}</View>

      <ConfirmDialog
        visible={asking != null}
        title={asking ? deleteTitle(asking, (id) => voices.get(id) ?? 0) : ''}
        body={t('clips:delete.body')}
        confirmLabel={t('clips:delete.confirm')}
        cancelLabel={t('clips:delete.cancel')}
        destructive
        onCancel={() => setAsking(null)}
        onConfirm={() => void runDelete()}
      />
      <RenameDialog clip={renaming} onClose={() => setRenaming(null)} />
    </View>
  );
}

/**
 * product.md §5.2: the library is 2 columns on a landscape tablet (its short side tablet-wide too: a phone on its side
 * stays 1 column), 1 everywhere else.
 */
export const libraryColumns = (width: number, height: number) => (width > height && isTabletWidth(height) ? 2 : 1);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexText: { flex: 1, minWidth: 0 },
  search: { marginHorizontal: 16, marginTop: 4 },
  chips: { marginTop: 8, marginBottom: 4 },
  cell: { marginHorizontal: 16, overflow: 'hidden' },
  gridCell: { marginBottom: 8 },
  gridLeft: { marginRight: 4 },
  gridRight: { marginLeft: 4 },
  foot: { paddingTop: 16, paddingBottom: 4, paddingHorizontal: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, paddingBottom: 40, gap: 6 },
  noMatch: { flex: 1, alignItems: 'center', paddingTop: 88, paddingHorizontal: 40 },
  emptyTitle: { marginTop: 16 },
  emptyButton: { marginTop: 18, minWidth: 200 },
  selectBar: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 4, paddingRight: 4 },
});
