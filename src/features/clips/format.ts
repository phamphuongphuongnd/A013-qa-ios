/**
 * How a clip is written on screen (S-07, S-11, S-12): "0:08", "Dec 28", "Dec 28, 3:42 PM", "689 KB", "Robot + Cave".
 * Dates use the phone's clock and the 12-hour English form of the mockup (DOI-CHIEU a-5). Pure, tested.
 */
import type { Clip } from '@/data/clips';
import { AMBIENCES, EFFECTS } from '@/domain/effects';
import type { VoiceSettings } from '@/engine/types';
import { t } from '@/i18n';
import { MONTHS } from '@/i18n/dates';

/** "0:08" · "2:30" · "10:00" · "1:02:03". Rounds down: the player never shows 0:09 of 0:08. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "Dec 28" (this year) · "Dec 28, 2025" (another year). */
export function formatDay(ms: number, now: number = Date.now()): string {
  const d = new Date(ms);
  const month = t(`common:date.short.${MONTHS[d.getMonth()]!}`);
  const day = `${month} ${d.getDate()}`;
  return d.getFullYear() === new Date(now).getFullYear() ? day : `${day}, ${d.getFullYear()}`;
}

/** "3:42 PM". */
export function formatTime(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  return t('common:date.time', { hour: String(h % 12 || 12), minute: String(d.getMinutes()).padStart(2, '0'), period: t(h < 12 ? 'common:date.am' : 'common:date.pm') });
}

/** "689 KB" · "214 MB" · "1.2 GB" (1024-based, like the phone's own storage page). */
export function formatBytes(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 1) return bytes > 0 ? '1 KB' : '0 KB';
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`;
}

const effectName = (id: string) => EFFECTS.find((e) => e.id === id)?.name ?? id;
const ambienceName = (id: string) => AMBIENCES.find((a) => a.id === id)?.name ?? id;

/** The parts of a voice, in order: ["Robot", "Cave", "Rain"] (voice 1, voice 2, background). */
export function voiceParts(settings: VoiceSettings | null): string[] {
  if (!settings) return [];
  const parts = settings.layers.map((l) => effectName(l.effect));
  if (settings.ambience !== 'none') parts.push(ambienceName(settings.ambience));
  return parts;
}

/** "Robot + Cave" for a voice, "Original" for an original (and for a voice that changed nothing). */
export function clipLabel(clip: Pick<Clip, 'kind' | 'settings'>): string {
  const parts = clip.kind === 'voice' ? voiceParts(clip.settings) : [];
  return parts.length ? parts.join(' + ') : t('clips:kind.original');
}

/** Library row: "Robot + Cave · 0:08 · Dec 28". */
export function rowSubtitle(clip: Clip, now?: number): string {
  return t('clips:row.sub', { label: clipLabel(clip), duration: formatDuration(clip.durationMs), date: formatDay(clip.createdAt, now) });
}

/** Clip screen: "Dec 28, 3:42 PM · 0:08 · 128 KB". */
export function clipMeta(clip: Clip, now?: number): string {
  const date = t('clips:s07.dateTime', { date: formatDay(clip.createdAt, now), time: formatTime(clip.createdAt) });
  return t('clips:s07.meta', { date, duration: formatDuration(clip.durationMs), size: formatBytes(clip.sizeBytes) });
}
