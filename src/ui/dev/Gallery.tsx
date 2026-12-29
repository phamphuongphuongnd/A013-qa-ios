import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EFFECTS } from '@/domain/effects';
import { AMBIENCE_IDS, EFFECT_IDS } from '@/engine/types';
import { MAX_FONT_SCALE, ThemeProvider, useTheme, type ThemeMode } from '@/theme';

import * as UI from '..';
import { cleanMoneyTyping } from '../numberInput';
import { ToastCard } from '../Toast';
import * as WB from '../wb';

/**
 * Everything in the kit on one page, part by part (development builds: /dev/ui?part=fields&theme=dark). The English texts
 * are sample data, not app copy, so they are not in the dictionaries. STARTER: from A003's gallery without the drawing
 * parts; Warblebox's own kit is the first two parts (end of this file).
 */
export const PARTS = ['wb', 'voices', 'controls', 'fields', 'cards', 'lists', 'feedback', 'overlays', 'type', 'icons'] as const;
export type Part = (typeof PARTS)[number];
const noop = () => {};
/** Not in our fonts: must fall back to the phone's font, no empty boxes, accents not cut. */
const FOREIGN = 'Mèo ngủ ねこ é ñ ü';

function Controls() {
  const [seg, setSeg] = useState<'all' | 'photos'>('all');
  const [on, setOn] = useState(true);
  const [chip, setChip] = useState('all');
  const [multi, setMulti] = useState<string[]>(['food']);
  const [v, setV] = useState(60);
  return (
    <>
      <View style={styles.wrap}>
        <UI.Button label="Save note" onPress={noop} />
        <UI.Button variant="secondary" icon="download" label="Back up now" onPress={noop} />
        <UI.Button variant="tonal" icon="plus" label="Add photo" onPress={noop} />
        <UI.Button variant="text" icon="check" label="Done" onPress={noop} />
        <UI.Button variant="danger" icon="trash" label="Delete" onPress={noop} />
        <UI.Button size="sm" label="Show" onPress={noop} />
        <UI.Button label="Back up now" icon="archive" disabled />
        <UI.Button label="Saving" loading />
      </View>
      <UI.ButtonRow>
        <UI.Button variant="text" label="Cancel" onPress={noop} />
        <UI.Button label="Replace everything" onPress={noop} />
      </UI.ButtonRow>
      <UI.ChipRow inset={0}>
        {['all', 'This week', 'With photo', 'With amount'].map((c) => (
          <UI.Chip key={c} label={c === 'all' ? 'All' : c} selected={chip === c} onPress={() => setChip(c)} />
        ))}
      </UI.ChipRow>
      <UI.ChipRow wrap>
        {['food', 'car'].map((c) => (
          <UI.Chip key={c} kind="multi" label={c === 'car' ? 'Car' : 'Food'} selected={multi.includes(c)} onPress={() => setMulti((m) => (m.includes(c) ? m.filter((x) => x !== c) : [...m, c]))} />
        ))}
        <UI.Chip kind="multi" selected icon="filter" label="Filters" badge={2} onPress={noop} />
        <UI.Chip outline label="Last 30 days" onPress={noop} />
      </UI.ChipRow>
      <View style={styles.wrap}>
        <UI.Tag tone="mint" icon="check" label="Saved" />
        <UI.Tag tone="pink" label="New" />
        <UI.Tag tone="pink" label="Weekly backup" />
        <UI.IconText color="accentText" iconRight="check">
          Backed up on 12 Dec 2026
        </UI.IconText>
      </View>
      <UI.Segmented
        options={[
          { value: 'all', label: 'All notes' },
          { value: 'photos', label: 'With photo' },
        ]}
        value={seg}
        onChange={setSeg}
        accessibilityLabel="Show"
      />
      <View style={styles.wrap}>
        <UI.Switch value={on} onValueChange={setOn} accessibilityLabel="Weekly backup" />
        <UI.Switch value={!on} onValueChange={(x) => setOn(!x)} accessibilityLabel="Weekly backup off" />
        <UI.RadioDot on />
        <UI.RadioDot on={false} />
        <UI.IconButton icon="more" accessibilityLabel="More" onPress={noop} />
        <UI.IconButton icon="undo" tone="tonal" accessibilityLabel="Undo" onPress={noop} />
      </View>
      <UI.Slider value={v} min={0} max={100} onChange={setV} accessibilityLabel="Level" format={(x) => `${x}%`} />
      <UI.Txt variant="caption">{`Slider ${v}`}</UI.Txt>
      <UI.ProgressBar value={0.66} accessibilityLabel="4 of 6 files" />
      <UI.ToastCard message="Note saved" />
      <UI.Bubble>Tap + to add your first note</UI.Bubble>
    </>
  );
}

function Fields() {
  const [q, setQ] = useState('');
  const [title, setTitle] = useState(FOREIGN);
  const [pw, setPw] = useState('secret');
  const [body, setBody] = useState('Bread, butter, tea');
  const form = UI.useFormErrors<'title'>();
  const [day, setDay] = useState<string | null>('2026-12-23');
  const [time, setTime] = useState<string | null>(null);
  const [amount, setAmount] = useState('12.50');
  const [qty, setQty] = useState('');
  return (
    <>
      <UI.SearchField value={q} onChangeText={setQ} placeholder="Search notes" />
      <UI.TextField
        label="Title"
        ref={form.ref('title')}
        error={form.errors.title}
        value={title}
        maxLength={80}
        showCount
        onChangeText={(x) => {
          setTitle(x);
          form.clear('title');
        }}
      />
      <UI.FieldRow>
        <UI.FieldCell style={styles.cell}>
          <UI.SelectField label="Date" icon="calendar" value="15 Dec 2026" onPress={noop} />
        </UI.FieldCell>
        <UI.FieldCell style={styles.cell}>
          <UI.SelectField label="A label long enough for two lines here" placeholder="Not set" onPress={noop} />
        </UI.FieldCell>
      </UI.FieldRow>
      <UI.FieldRow>
        <UI.FieldCell style={styles.cell}>
          <UI.DateField label="Day" value={day} max="2026-12-31" onChange={setDay} />
        </UI.FieldCell>
        <UI.FieldCell style={styles.cell}>
          <UI.TimeField label="Time" value={time} onChange={setTime} />
        </UI.FieldCell>
      </UI.FieldRow>
      <UI.DateField label="Due (optional)" value={null} help="Leave it empty for no date." onChange={noop} />
      <UI.DateField label="Date" value="2027-01-04" error="The date can't be after today" onChange={noop} />
      <UI.TimeField label="Reminder" value="21:05" disabled onChange={noop} />
      {/* Number keypads: on an iPhone a "Done" bar sits above them (doneBar.tsx), one per field. */}
      <UI.FieldRow>
        <UI.FieldCell style={styles.cell}>
          <UI.TextField label="Amount" keyboardType="decimal-pad" value={amount} onChangeText={(x) => setAmount(cleanMoneyTyping(x))} testID="gallery-amount" />
        </UI.FieldCell>
        <UI.FieldCell style={styles.cell}>
          <UI.TextField label="Quantity" keyboardType="number-pad" value={qty} onChangeText={setQty} placeholder="0" testID="gallery-qty" />
        </UI.FieldCell>
      </UI.FieldRow>
      <UI.TextField label="Password (optional)" password value={pw} onChangeText={setPw} help="If you forget it, the backup can't be opened." />
      <UI.TextField label="Password" password value="123456" error="Wrong password" onChangeText={noop} />
      <UI.TextField label="Note" multiline value={body} maxLength={2000} showCount={1800} onChangeText={setBody} placeholder="Add a note" />
      <UI.Button
        label="Save"
        block
        onPress={() => {
          if (form.check({ title: title.trim() ? null : 'Add a title' })) UI.showToast({ message: 'Note saved' });
        }}
      />
    </>
  );
}

function Cards() {
  return (
    <>
      <UI.Card panel style={styles.gap}>
        <UI.Txt variant="micro" color="primaryInk">
          THIS WEEK
        </UI.Txt>
        <UI.Txt variant="title">5 notes · $173.39</UI.Txt>
        <UI.Button label="New note" block onPress={noop} />
      </UI.Card>
      <UI.Card style={styles.row} onPress={noop} accessibilityLabel={`${FOREIGN}, Today, $23.40`}>
        <View style={styles.thumb}>
          <UI.Thumbnail id="gallery" source={{ uri: 'about:blank' }} />
        </View>
        <View style={styles.cell}>
          <UI.Txt variant="bodyStrong">{FOREIGN}</UI.Txt>
          <UI.Txt variant="caption" color="inkMuted">
            Today · $23.40
          </UI.Txt>
        </View>
      </UI.Card>
      <UI.ActionCard primary icon="archive" title="Back up to a folder" body="Google Drive, Files, or a folder on this phone" onPress={noop} />
      <UI.ActionCard icon="download" title="Restore from a file" body="Replaces everything on this phone" onPress={noop} />
    </>
  );
}

function Lists() {
  const [a, setA] = useState(true);
  const [pick, setPick] = useState('System');
  return (
    <>
      <UI.SectionHeader title="Recent notes" linkLabel="See all" onLink={noop} />
      <UI.GroupLabel>Data</UI.GroupLabel>
      <UI.ListGroup>
        <UI.ListRow title="Appearance" value="System" onPress={noop} />
        <UI.ListRow title="Back up every week" subtitle="To: Drive / Backups" switchValue={a} onSwitch={setA} />
        <UI.ListRow title="Show tips again" right={<UI.Button size="sm" variant="tonal" label="Show" onPress={noop} />} />
        <UI.ListRow title="Backup & restore" subtitle="Last backup: 3 Dec 2026" chevron onPress={noop} />
        <UI.ListRow title="Delete all data" danger chevron onPress={noop} />
      </UI.ListGroup>
      <View accessibilityRole="radiogroup">
        {['System', 'Light', 'Dark'].map((c) => (
          <UI.RadioRow key={c} label={c} selected={pick === c} onPress={() => setPick(c)} />
        ))}
      </View>
    </>
  );
}

function Feedback() {
  return (
    <>
      <UI.EmptyState icon="note" title="No notes yet" body="Add your first note. It stays on this phone.">
        <UI.Button variant="secondary" label="New note" onPress={noop} />
      </UI.EmptyState>
      <UI.Note title="Tips" icon="bulb">
        Back up to Google Drive to keep a copy off this phone
      </UI.Note>
      <UI.Note tone="danger" icon="alert">
        This file isn’t a backup of this app
      </UI.Note>
      <View style={styles.wrap}>
        <UI.ProgressRing value={0.42} label="42%" accessibilityLabel="Restoring" />
        <UI.PageDots count={3} index={0} />
        <UI.Spinner />
      </View>
      <UI.StepBar count={5} index={2} onChange={noop} accessibilityLabel="Step 3 of 5" />
      <UI.ToastCard tone="info" icon="check" message="Backed up" />
      <UI.ToastCard tone="error" message="Can’t write to that folder — choose it again" action={{ label: 'Choose', onPress: noop }} />
      <UI.Bubble tail="center">Tip with the tail in the middle</UI.Bubble>
    </>
  );
}

function Overlays() {
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [body, setBody] = useState('');
  const [sort, setSort] = useState('newest');
  return (
    <>
      <View style={styles.wrap}>
        <UI.Menu
          items={['newest', 'oldest', 'amount'].map((k) => ({ key: k, label: k, selected: sort === k, onPress: () => setSort(k) }))}
          trigger={(open) => <UI.Button size="sm" variant="text" tone="muted" icon="sort" iconRight="down" label="Newest" accessibilityLabel="Sort: Newest" onPress={open} />}
        />
        <UI.Button size="sm" variant="tonal" label="Toast" onPress={() => UI.showToast({ message: 'Note saved' })} />
        <UI.Button size="sm" variant="tonal" label="Open sheet" onPress={() => setSheet(true)} />
        <UI.Button size="sm" variant="tonal" label="Open dialog" onPress={() => setDialog(true)} />
      </View>
      <UI.DialogCard title="Replace everything on this phone?" body="Your notes, photos and settings will be replaced by the backup." confirmLabel="Replace" destructive onCancel={noop} onConfirm={noop} />
      <UI.DialogCard single title="Not enough storage to create the backup" body="Nothing on this phone was changed." confirmLabel="OK" onCancel={noop} onConfirm={noop} />
      <UI.Sheet visible={sheet} onClose={() => setSheet(false)} title="Quick note" dirty={!!body} discard={{ title: 'Discard note?', keep: 'Cancel' }} footer={<UI.Button label="Save" block onPress={() => setSheet(false)} />} testID="gallery-sheet">
        <UI.TextField label="Title" value="Groceries" onChangeText={noop} />
        <UI.TextField label="Note" multiline value={body} onChangeText={setBody} placeholder="Add a note" />
      </UI.Sheet>
      <UI.ConfirmDialog visible={dialog} title="Delete this note?" body="Its photo is deleted too." confirmLabel="Delete" destructive onCancel={() => setDialog(false)} onConfirm={() => setDialog(false)} />
    </>
  );
}

function Type() {
  return (
    <>
      <UI.Txt>
        Tap{' '}
        <UI.Txt variant="bodyStrong" maxFontSizeMultiplier={MAX_FONT_SCALE}>
          New note
        </UI.Txt>{' '}
        to start — text inside text keeps the limit of the text around it
      </UI.Txt>
      {(['timer', 'display', 'title', 'headline', 'body', 'strong', 'label', 'caption', 'tab'] as const).map((v) => (
        <UI.Txt key={v} variant={v}>{`${v} · ${FOREIGN} ‹ › × ~15`}</UI.Txt>
      ))}
    </>
  );
}

function Icons() {
  const { colors } = useTheme();
  return (
    <View style={styles.wrap}>
      {UI.ICON_NAMES.map((n) => (
        <View key={n} style={styles.icon}>
          <UI.Icon name={n} color={colors.ink} />
          <UI.Txt variant="tab" maxFontSizeMultiplier={1} numberOfLines={1} color="ink2">
            {n}
          </UI.Txt>
        </View>
      ))}
    </View>
  );
}

// ================================================================ Warblebox kit (src/ui/wb)

/**
 * Warblebox's own kit on one page, in the order of the mockup's "Thành phần" page (design/warblebox-mockup.html): voice
 * tiles in every state, buttons, record / play, chips, sliders, player, library rows, toast / band / dialog
 * (/dev/ui?part=wb&theme=dark). `voices`: the 25 + 7 icons. Sample data only.
 */

const fx = (id: string) => EFFECTS.find((e) => e.id === id)!;
/** A made-up clip: loud words, short pauses. */
const PEAKS = Array.from({ length: 120 }, (_, i) => Math.abs(Math.sin(i / 3.1) * Math.sin(i / 11)) * 0.9 + (i % 7 === 0 ? 0.05 : 0.1));

function WbSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={wbStyles.section}>
      <UI.Txt variant="headline" accessibilityRole="header">
        {title}
      </UI.Txt>
      {children}
    </View>
  );
}

function Caption({ children }: { children: string }) {
  return (
    <UI.Txt variant="caption" color="ink2">
      {children}
    </UI.Txt>
  );
}

function Tiles() {
  const robot = fx('robot');
  const cell = (id: string, label: string, el: React.ReactNode) => (
    <View style={wbStyles.tileCell} key={id}>
      {el}
      <Caption>{label}</Caption>
    </View>
  );
  return (
    <>
      <View style={wbStyles.tiles}>
        {cell('Thường', 'Thường', <WB.EffectTile effect={robot} onPress={noop} onLongPress={noop} />)}
        {cell('Đang chọn', 'Đang chọn', <WB.EffectTile effect={robot} selected onPress={noop} />)}
        {cell('Đang dựng', 'Đang dựng', <WB.EffectTile effect={robot} selected state="loading" onPress={noop} />)}
        {cell('Đang phát', 'Đang phát', <WB.EffectTile effect={robot} selected state="playing" onPress={noop} />)}
        {cell('Yêu thích', 'Yêu thích', <WB.EffectTile effect={robot} favorite onPress={noop} />)}
        {cell('Lỗi dựng', 'Lỗi dựng', <WB.EffectTile effect={robot} state="failed" onPress={noop} />)}
      </View>
      <View style={wbStyles.tiles}>
        {(['chipmunk', 'robot', 'cave', 'megaphone', 'ghost', 'higher_voice'] as const).map((id) => cell(id, fx(id).group, <WB.EffectTile effect={fx(id)} selected onPress={noop} />))}
      </View>
      <View style={wbStyles.tiles}>{cell('Khoá lưới khi lưu', 'Khoá lưới khi lưu', <WB.EffectTile effect={fx('walkie_talkie')} disabled onPress={noop} />)}</View>
    </>
  );
}

/** The Studio grid at this width and text size (3 columns, 2 at 160 % text). */
function Grid() {
  const { width, fontScale } = useWindowDimensions();
  const cols = WB.voiceColumns(width - 32, fontScale);
  const [on, setOn] = useState<string>('robot');
  const rows: (typeof EFFECTS)[number][][] = [];
  EFFECTS.forEach((e, i) => (i % cols ? rows[rows.length - 1]!.push(e) : rows.push([e])));
  return (
    <View style={wbStyles.grid}>
      {rows.map((r, i) => (
        <View key={i} style={wbStyles.gridRow}>
          {r.map((e) => (
            <WB.EffectTile key={e.id} effect={e} selected={on === e.id} state={on === e.id ? 'playing' : 'idle'} favorite={['robot', 'chipmunk', 'cave'].includes(e.id)} onPress={() => setOn(e.id)} />
          ))}
          {Array.from({ length: cols - r.length }, (_, k) => (
            <View key={`gap${k}`} style={wbStyles.flex} />
          ))}
        </View>
      ))}
    </View>
  );
}

function usePlayback(duration: number) {
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setPosition((p) => (p + 0.1 >= duration ? (setPlaying(false), 0) : p + 0.1)), 100);
    return () => clearInterval(t);
  }, [playing, duration]);
  return { playing, position, toggle: () => setPlaying((p) => !p), seek: setPosition };
}

function useLevels(run: boolean) {
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(() => {
    if (!run) return;
    let i = 0;
    const t = setInterval(() => {
      i++;
      setLevels((l) => [...l.slice(-80), Math.abs(Math.sin(i / 2.3)) * (i % 9 < 2 ? 0.1 : 0.95)]);
    }, 90);
    return () => clearInterval(t);
  }, [run]);
  return levels;
}

function WbKit() {
  const { colors } = useTheme();
  const p = usePlayback(8);
  const [chip, setChip] = useState('robot');
  const [group, setGroup] = useState<string>('all');
  const [pitch, setPitch] = useState(3);
  const [echo, setEcho] = useState(0.4);
  const [rec, setRec] = useState(true);
  const levels = useLevels(rec);
  const [lib, setLib] = useState<'play' | 'select'>('play');
  const [picked, setPicked] = useState<string[]>(['pirate']);
  return (
    <>
      <WbSection title="Ô giọng">
        <Tiles />
      </WbSection>
      <WbSection title="Lưới Studio (cột theo bề rộng / cỡ chữ)">
        <Grid />
      </WbSection>
      <WbSection title="Nút">
        <View style={wbStyles.wrap}>
          <UI.Button label="Save" onPress={noop} />
          <UI.Button variant="secondary" icon="archive" label="Open a file" onPress={noop} />
          <UI.Button variant="text" label="Not now" onPress={noop} />
          <UI.Button variant="danger" label="Delete" onPress={noop} />
          <UI.Button label="Save" disabled onDisabledPress={() => UI.showToast({ message: 'Name can’t be empty', tone: 'error' })} />
          <UI.Button label="Saving…" loading />
        </View>
      </WbSection>
      <WbSection title="Nút thu và nút phát">
        <View style={wbStyles.wrap}>
          <WB.RecordButton onPress={() => setRec((r) => !r)} />
          <WB.RecordButton mode="stop" onPress={noop} />
          <WB.PlayButton playing tone="soft" onPress={noop} />
          <WB.PlayButton playing={false} onPress={noop} />
        </View>
        <Caption>Record 96 · Stop 96 · Pause 56 · Play 56 (chạm nút thu: tắt / bật sóng thu)</Caption>
      </WbSection>
      <WbSection title="Sóng khi thu">
        <WB.LiveWave levels={levels} height={160} paused={!rec} />
      </WbSection>
      <WbSection title="Chip">
        <UI.ChipRow inset={0}>
          <UI.Chip label="Original" selected={chip === 'original'} onPress={() => setChip('original')} />
          <WB.VoiceChip id="robot" label="Robot" selected={chip === 'robot'} onPress={() => setChip('robot')} />
          <WB.VoiceChip id="cave" label="Cave" selected={chip === 'cave'} onPress={() => setChip('cave')} />
          <UI.Chip label="Layer" leading={<WB.WbIcon name="plus" size={20} color={colors.ink} />} onPress={noop} />
          <WB.AmbienceChip id="rain" label="Rain" selected={chip === 'rain'} onPress={() => setChip('rain')} />
        </UI.ChipRow>
        <UI.ChipRow inset={0}>
          <UI.Chip label="All" selected onPress={noop} />
          <UI.Chip label="With video" onPress={noop} />
          <UI.Tag label="Original" />
          <UI.Tag label="Robot" icon="sparkle" />
        </UI.ChipRow>
        <WB.GroupTabs
          tabs={[
            { key: 'all', label: 'All' },
            { key: 'favorites', label: 'Favorites', icon: 'star' },
            { key: 'character', label: 'Character' },
            { key: 'machine', label: 'Machine' },
            { key: 'places', label: 'Places' },
            { key: 'devices', label: 'Devices' },
            { key: 'weird', label: 'Weird' },
          ]}
          value={group}
          onChange={setGroup}
        />
      </WbSection>
      <WbSection title="Thanh trượt">
        <View style={[wbStyles.card, { backgroundColor: colors.surface }]}>
          <UI.LabeledSlider label="Pitch" value={pitch} min={-12} max={12} origin={0} onChange={setPitch} accessibilityLabel="Pitch" format={(v) => (v > 0 ? `+${v}` : String(v))} />
          <UI.LabeledSlider label="Echo" value={echo} min={0} max={1} step={0.05} onChange={setEcho} accessibilityLabel="Echo" format={(v) => `${Math.round(v * 100)}%`} />
        </View>
      </WbSection>
      <WbSection title="Trình phát">
        <WB.PlayerBar peaks={PEAKS} duration={8} position={p.position} playing={p.playing} onToggle={p.toggle} onSeek={p.seek} style={wbStyles.edge} />
        <Caption>Bấm phát / kéo sóng để tua</Caption>
        <WB.PlayerBar peaks={PEAKS} duration={150} position={9} built={60} playing={false} busy onToggle={noop} style={wbStyles.edge} />
        <Caption>Đang dựng, phần mờ chưa xong</Caption>
      </WbSection>
      <WbSection title="Dòng thư viện">
        <UI.ChipRow inset={0}>
          <UI.Chip label="Phát" selected={lib === 'play'} onPress={() => setLib('play')} />
          <UI.Chip label="Chọn nhiều" selected={lib === 'select'} onPress={() => setLib('select')} />
        </UI.ChipRow>
        <View style={[wbStyles.card, wbStyles.clip, { backgroundColor: colors.surface }]}>
          {[
            { key: 'r12rc', title: 'Recording 12 · Robot + Cave', subtitle: 'Robot + Cave · 0:08 · Dec 28', hasVideo: true },
            { key: 'pirate', title: 'Pirate message for Sam · Giant', subtitle: 'Giant · 0:21 · Dec 27', playing: true },
            { key: 'r12', title: 'Recording 12', subtitle: 'Original · 0:08 · Dec 28' },
          ].map(({ key, ...r }, i) => (
            <WB.ClipRow
              key={key}
              {...r}
              progress={0.38}
              divider={i > 0}
              selecting={lib === 'select'}
              selected={picked.includes(key)}
              onPlay={noop}
              onPress={() => lib === 'select' && setPicked((s) => (s.includes(key) ? s.filter((x) => x !== key) : [...s, key]))}
              onLongPress={() => setLib('select')}
              onMore={noop}
            />
          ))}
        </View>
      </WbSection>
      <WbSection title="Toast, dải, hộp hỏi">
        <ToastCard message="Saved" tone="success" />
        <WB.Band text="Paused — your microphone changed">
          <UI.Button variant="text" size="sm" label="Resume" onPress={noop} />
          <UI.Button variant="text" tone="ink" size="sm" label="Stop" onPress={noop} />
        </WB.Band>
        <UI.DialogCard title="Delete 3 clips?" body="This can’t be undone." confirmLabel="Delete" destructive onCancel={noop} onConfirm={noop} />
        <UI.DialogCard title="Storage almost full" body="Free some space on your phone, then try again." confirmLabel="OK" single onCancel={noop} onConfirm={noop} icon={<WB.StatusDisc icon="hardDrive" tone="warning" />} />
      </WbSection>
    </>
  );
}

function Voices() {
  const { colors } = useTheme();
  return (
    <>
      <WbSection title="25 biểu tượng giọng">
        <View style={wbStyles.wrap}>
          {EFFECT_IDS.map((id) => (
            <View key={id} style={wbStyles.icon}>
              <WB.VoiceIcon id={id} />
              <UI.Txt variant="tab" align="center" maxFontSizeMultiplier={1.4}>
                {fx(id).name}
              </UI.Txt>
            </View>
          ))}
        </View>
      </WbSection>
      <WbSection title="7 biểu tượng nền">
        <View style={wbStyles.wrap}>
          {AMBIENCE_IDS.map((id) => (
            <View key={id} style={wbStyles.icon}>
              <WB.AmbienceIcon id={id} />
              <UI.Txt variant="tab" align="center" maxFontSizeMultiplier={1.4}>
                {id}
              </UI.Txt>
            </View>
          ))}
        </View>
      </WbSection>
      <WbSection title="Lucide (điều hướng)">
        <View style={wbStyles.wrap}>
          {WB.WB_ICON_NAMES.map((n) => (
            <View key={n} style={wbStyles.icon}>
              <WB.WbIcon name={n} color={colors.ink} />
              <UI.Txt variant="tab" color="ink2" numberOfLines={1} maxFontSizeMultiplier={1}>
                {n}
              </UI.Txt>
            </View>
          ))}
        </View>
      </WbSection>
    </>
  );
}

const WB_VIEWS = { wb: WbKit, voices: Voices } as const;

const VIEWS: Record<Part, () => ReactNode> = { ...WB_VIEWS, controls: Controls, fields: Fields, cards: Cards, lists: Lists, feedback: Feedback, overlays: Overlays, type: Type, icons: Icons };

export function GalleryPart({ part }: { part: Part }) {
  const View_ = VIEWS[part];
  return <View_ />;
}

function Page({ part, onPart, mode, onMode }: { part: Part; onPart: (p: Part) => void; mode: ThemeMode; onMode: (m: ThemeMode) => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <UI.KeyboardAvoid style={[styles.flex, { backgroundColor: colors.bg }]}>
      <UI.KeyboardScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 24 }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <UI.ChipRow inset={0}>
            <UI.Chip outline icon="lamp" label={mode} onPress={() => onMode(mode === 'system' ? 'light' : mode === 'light' ? 'dark' : 'system')} />
            {PARTS.map((p) => (
              <UI.Chip key={p} label={p} selected={p === part} onPress={() => onPart(p)} />
            ))}
          </UI.ChipRow>
        </ScrollView>
        <GalleryPart key={part} part={part} />
      </UI.KeyboardScrollView>
    </UI.KeyboardAvoid>
  );
}

export function Gallery({ part: first = 'wb', mode: firstMode = 'system' }: { part?: Part; mode?: ThemeMode }) {
  const [part, setPart] = useState<Part>(first);
  const [mode, setMode] = useState<ThemeMode>(firstMode);
  return (
    <ThemeProvider mode={mode}>
      <Page part={part} onPart={setPart} mode={mode} onMode={setMode} />
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { padding: 16, gap: 14, width: '100%', maxWidth: 900, alignSelf: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cell: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0 },
  gap: { gap: 10 },
  thumb: { width: 56, height: 56, borderRadius: 10, overflow: 'hidden' },
  icon: { width: 58, alignItems: 'center', gap: 4, paddingVertical: 4 },
});

const wbStyles = StyleSheet.create({
  flex: { flex: 1 },
  section: { gap: 12, paddingTop: 12 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tileCell: { width: 104, gap: 6 },
  grid: { gap: 8 },
  gridRow: { flexDirection: 'row', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  card: { borderRadius: 16, padding: 16, gap: 8 },
  clip: { padding: 0, overflow: 'hidden' },
  edge: { marginHorizontal: -16 },
  icon: { width: 78, alignItems: 'center', gap: 4, paddingVertical: 4 },
});
