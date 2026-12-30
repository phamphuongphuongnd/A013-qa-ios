/**
 * The Studio's sheets (product.md S-05, S-06): Adjust (4 sliders per layer, Reset, tab for layer 2), Layer (a second
 * voice, Remove layer), Background (7 sounds + level) and the name sheet (Save voice / Rename).
 */
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import type { AmbienceId, EffectId, EffectParams, VoiceSettings } from '@/engine/types';
import { AMBIENCES, EFFECTS, GROUP_NAMES, effectInfo } from '@/domain/effects';
import { EFFECT_GROUPS } from '@/engine/types';
import { t } from '@/i18n';
import { atLeastScale, useTheme } from '@/theme';
import { Button, ButtonRow, FitLine, Sheet, TextField, Txt, useFocusOnOpen, useFormErrors, type SheetHandle, type TextInputRef } from '@/ui';
import { AmbienceIcon, EffectTile, LabeledSlider, VoiceChip, VoiceIcon } from '@/ui/wb';

import { NAME_MAX, SLIDER_KEYS, SLIDERS, voice1, voice2, type SliderKey } from './settings';

const SLIDER_LABEL: Record<SliderKey, () => string> = {
  pitch: () => t('studio:adjust.pitch'),
  speed: () => t('studio:adjust.speed'),
  echo: () => t('studio:adjust.echo'),
  volume: () => t('studio:adjust.volume'),
};

// ── Adjust ───────────────────────────────────────────────────────────────────
export function AdjustSheet({
  visible,
  settings,
  tab,
  onTab,
  onParams,
  onReset,
  onClose,
}: {
  visible: boolean;
  settings: VoiceSettings;
  tab: 0 | 1;
  onTab: (tab: 0 | 1) => void;
  /** `commit` = the finger let go: render again and play from where the listener is. */
  onParams: (index: 0 | 1, params: EffectParams, commit: boolean) => void;
  onReset: (index: 0 | 1) => void;
  onClose: () => void;
}) {
  const ref = useRef<SheetHandle>(null);
  const first = voice1(settings);
  const second = voice2(settings);
  const index: 0 | 1 = tab === 1 && second ? 1 : 0;
  const layer = index === 1 ? second : first;
  return (
    <Sheet
      visible={visible && !!first}
      onClose={onClose}
      ref={ref}
      testID="sheet-adjust"
      footer={<Button label={t('studio:adjust.done')} block onPress={() => ref.current?.close()} testID="adjust-done" />}
    >
      {first && layer ? (
        <>
          <View style={styles.head}>
            {second ? (
              <View style={styles.tabs}>
                <VoiceChip id={first.effect} label={effectInfo(first.effect).name} selected={index === 0} onPress={() => onTab(0)} testID="adjust-tab-1" />
                <VoiceChip
                  id={second.effect}
                  label={t('studio:adjust.layer2', { voice: effectInfo(second.effect).name })}
                  selected={index === 1}
                  onPress={() => onTab(1)}
                  testID="adjust-tab-2"
                />
              </View>
            ) : (
              <View style={styles.title}>
                <VoiceIcon id={first.effect} size={32} />
                <FitLine variant="title" accessibilityRole="header" style={styles.flex} testID="adjust-title">
                  {effectInfo(first.effect).name}
                </FitLine>
              </View>
            )}
            <Button label={t('studio:adjust.reset')} variant="text" onPress={() => onReset(index)} testID="adjust-reset" />
          </View>
          {SLIDER_KEYS.map((k) => (
            <ParamSlider key={`${index}-${layer.effect}-${k}`} name={k} params={layer.params} onChange={(p, commit) => onParams(index, p, commit)} />
          ))}
        </>
      ) : null}
    </Sheet>
  );
}

function ParamSlider({ name, params, onChange }: { name: SliderKey; params: EffectParams; onChange: (p: EffectParams, commit: boolean) => void }) {
  const spec = SLIDERS[name];
  const label = SLIDER_LABEL[name]();
  const value = params[name];
  return (
    <LabeledSlider
      label={label}
      value={value}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      a11yStep={spec.a11yStep}
      origin={name === 'pitch' ? 0 : undefined}
      format={spec.format}
      accessibilityLabel={label}
      onChange={(v) => onChange({ ...params, [name]: v }, false)}
      onCommit={(v) => onChange({ ...params, [name]: v }, true)}
      testID={`slider-${name}-track`}
      style={styles.slider}
    />
  );
}

// ── Layer ────────────────────────────────────────────────────────────────────
export function LayerSheet({
  visible,
  settings,
  onPick,
  onRemove,
  onClose,
}: {
  visible: boolean;
  settings: VoiceSettings;
  onPick: (effect: EffectId) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const second = voice2(settings);
  const cols = layerColumns(width, fontScale);
  return (
    <Sheet visible={visible} onClose={onClose} testID="sheet-layer">
      <View style={styles.head}>
        <Txt variant="title" accessibilityRole="header" style={styles.flex}>
          {t('studio:layer.title')}
        </Txt>
        {second ? <Button label={t('studio:layer.remove')} variant="text" tone="danger" onPress={onRemove} testID="layer-remove" /> : null}
      </View>
      {EFFECT_GROUPS.map((g) => (
        <View key={g}>
          <Txt variant="label" color="ink2" style={styles.groupHead}>
            {GROUP_NAMES[g]}
          </Txt>
          <Rows cols={cols} gap={8}>
            {EFFECTS.filter((e) => e.group === g).map((e) => (
              <EffectTile key={e.id} effect={e} selected={second?.effect === e.id} onPress={() => onPick(e.id)} testID={`layer-${e.id}`} style={styles.mini} />
            ))}
          </Rows>
        </View>
      ))}
    </Sheet>
  );
}

/**
 * Columns of the Layer grid: 4 on a phone, 6 on a tablet (3 there from 160 % text, as before). On a phone 3 below 360 dp or
 * from 130 % text: on 320 dp a fourth column
 * leaves ~58 dp for a name and "Chipmunk" broke inside the word even at 100 % (B-004); with 3 the tile caps the name's
 * growth (EffectTile nameMaxScale) and the word stays whole.
 */
export function layerColumns(width: number, fontScale: number): number {
  if (width >= 600) return atLeastScale(fontScale, 1.6) ? 3 : 6;
  return atLeastScale(fontScale, 1.3) || width < 360 ? 3 : 4;
}

// ── Background ───────────────────────────────────────────────────────────────
export function BackgroundSheet({
  visible,
  settings,
  onPick,
  onLevel,
  onClose,
}: {
  visible: boolean;
  settings: VoiceSettings;
  onPick: (ambience: AmbienceId) => void;
  onLevel: (level: number, commit: boolean) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const ref = useRef<SheetHandle>(null);
  const label = t('studio:background.volume');
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      ref={ref}
      title={t('studio:background.title')}
      testID="sheet-background"
      footer={<Button label={t('studio:adjust.done')} block onPress={() => ref.current?.close()} testID="background-done" />}
    >
      <Rows cols={4} gap={4} rowGap={16} style={styles.ambiences}>
        {AMBIENCES.map((a) => {
          const on = settings.ambience === a.id;
          return (
            <Pressable
              key={a.id}
              onPress={() => onPick(a.id)}
              accessibilityRole="button"
              accessibilityLabel={a.name}
              accessibilityState={{ selected: on }}
              testID={`ambience-${a.id}`}
              style={styles.ambience}
            >
              <View style={[styles.round, { backgroundColor: on ? colors.inverse : colors.surface2 }]}>
                <AmbienceIcon id={a.id} size={32} color={on ? colors.onInverse : colors.ink} />
              </View>
              <Txt variant="label" align="center">
                {a.name}
              </Txt>
            </Pressable>
          );
        })}
      </Rows>
      <LabeledSlider
        label={label}
        value={settings.ambienceLevel}
        min={0}
        max={1}
        step={0.05}
        a11yStep={0.1}
        format={(v) => `${Math.round(v * 100)}%`}
        accessibilityLabel={label}
        onChange={(v) => onLevel(v, false)}
        onCommit={(v) => onLevel(v, true)}
        testID="slider-ambience-track"
        style={styles.slider}
      />
    </Sheet>
  );
}

// ── Name (S-06 Save voice, and Rename) ───────────────────────────────────────
export function NameSheet({
  visible,
  title,
  initial,
  onSave,
  onClose,
  testID,
}: {
  visible: boolean;
  title: string;
  initial: string;
  onSave: (name: string) => void;
  onClose: () => void;
  testID?: string;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title} testID={testID}>
      {visible ? <NameForm initial={initial} onSave={onSave} onCancel={onClose} /> : null}
    </Sheet>
  );
}

function NameForm({ initial, onSave, onCancel }: { initial: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial);
  const form = useFormErrors<'name'>();
  const input = useRef<TextInputRef | null>(null);
  useFocusOnOpen(input, true);
  const save = () => {
    const v = name.trim();
    if (!form.check({ name: v ? null : t('studio:name.empty') })) return;
    onSave(v);
  };
  const setRef = (node: TextInputRef | null) => {
    input.current = node;
    form.ref('name')(node);
  };
  // §5 S-06: an empty name shows its error under the field as soon as it is empty, and Save is dimmed (B-001). A tap on the
  // dimmed Save still runs the check (focus back on the field), never a silent dead button.
  const empty = !name.trim();
  return (
    <View style={styles.nameForm}>
      <TextField
        ref={setRef}
        label={t('studio:name.label')}
        value={name}
        onChangeText={(v) => {
          setName(v);
          form.clear('name');
        }}
        error={form.errors.name ?? (empty ? t('studio:name.empty') : undefined)}
        maxLength={NAME_MAX}
        showCount
        selectTextOnFocus
        returnKeyType="done"
        onSubmitEditing={save}
        testID="name-input"
      />
      <ButtonRow>
        <Button label={t('studio:name.cancel')} variant="secondary" onPress={onCancel} testID="name-cancel" />
        <Button label={t('studio:name.save')} onPress={save} disabled={empty} onDisabledPress={save} testID="name-save" />
      </ButtonRow>
    </View>
  );
}

// ── Layout helper ────────────────────────────────────────────────────────────
/** Equal cells, `cols` per row; the last row keeps the same widths. */
export function Rows({ cols, gap, rowGap = gap, children, style }: { cols: number; gap: number; rowGap?: number; children: React.ReactNode[]; style?: object }) {
  const rows: React.ReactNode[][] = [];
  children.forEach((c, i) => (i % cols === 0 ? rows.push([c]) : rows[rows.length - 1]!.push(c)));
  return (
    <View style={[{ gap: rowGap }, style]}>
      {rows.map((r, i) => (
        <View key={i} style={[styles.row, { gap }]}>
          {r}
          {Array.from({ length: cols - r.length }, (_, k) => (
            <View key={`f${k}`} style={styles.flex} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, marginRight: -12, gap: 8 },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, flex: 1 },
  title: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  slider: { paddingTop: 12 },
  mini: { minHeight: 88 },
  groupHead: { paddingTop: 16, paddingBottom: 8 },
  ambiences: { paddingTop: 20, paddingBottom: 8 },
  ambience: { alignItems: 'center', gap: 8, minHeight: 48 },
  round: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  nameForm: { gap: 16, paddingBottom: 8 },
});
