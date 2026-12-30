/**
 * Warblebox's own kit (src/ui/README.md, "wb"): the parts that two or more screens share. Import from `@/ui/wb`.
 * Everything with all its states, light and dark: /dev/ui?part=wb (development builds).
 */
export { WB_WORDS, clock, voiceTileLabel } from './a11y';
export { AmbienceIcon, VoiceIcon, WB_ICON_NAMES, WbIcon, voiceGroup, type WbIconName } from './icons';
export { Eq, Spin, useLoop, useReduceMotion } from './motion';
export { EffectTile, breakableName, nameMaxScale, voiceColumns, type EffectTileProps, type TileState } from './EffectTile';
export { PlayButton, PlayerBar, Waveform, barCount, resamplePeaks, type PlayerBarProps } from './PlayerBar';
export { RecordButton, type RecordButtonProps } from './RecordButton';
export { LiveWave, liveBarCount } from './LiveWave';
export { ClipRow, type ClipRowProps } from './ClipRow';
export { AmbienceChip, Band, GroupTabs, StatusDisc, VoiceChip, type GroupTab } from './GroupTabs';
export { LabeledSlider, Slider } from '../Slider';
export { Sheet, SheetScreen, sheetRouteOptions } from '../Overlays';
