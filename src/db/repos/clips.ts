/**
 * `clips` rows ⇄ `Clip` (domain/clips.ts). Synchronous raw SQL (raw.ts); writes that belong together run in one
 * transaction in services/clips. Rows can never break a screen: unreadable JSON reads as null.
 */
import { VIDEO_PALETTES, VIDEO_STYLES } from '@/engine/video';
import { searchKey, type Clip, type ClipKind, type ClipOrigin, type ClipQuery, type ClipVideo } from '@/domain/clips';
import { parseSettings } from '@/domain/voiceSettings';

import { marks, rawInsert, rawRows, rawRun, rawValue } from '../raw';
import { clips } from '../schema';
import type { AppDb } from '../types';

export type ClipRow = typeof clips.$inferSelect;
export type NewClipRow = typeof clips.$inferInsert;

interface SqlRow {
  id: number;
  kind: string;
  source_id: number | null;
  name: string;
  origin: string;
  duration_ms: number;
  file_path: string;
  size_bytes: number;
  settings_json: string | null;
  video_path: string | null;
  video_style_json: string | null;
  video_bytes: number;
  created_at: number;
}

const COLS =
  '"id", "kind", "source_id", "name", "origin", "duration_ms", "file_path", "size_bytes", "settings_json", "video_path", "video_style_json", "video_bytes", "created_at"';

function videoOf(path: string | null, json: string | null): ClipVideo | null {
  if (!path) return null;
  let v: Partial<ClipVideo> = {};
  try {
    v = (JSON.parse(json ?? '{}') as Partial<ClipVideo> | null) ?? {};
  } catch {
    // Defaults below.
  }
  return {
    file: path,
    style: (VIDEO_STYLES as readonly unknown[]).includes(v.style) ? v.style! : 'bars',
    palette: (VIDEO_PALETTES as readonly unknown[]).includes(v.palette) ? v.palette! : 'sunset',
    showTitle: v.showTitle !== false,
    showVoice: v.showVoice !== false,
    watermark: v.watermark !== false,
  };
}

export function videoStyleJson(v: ClipVideo): string {
  return JSON.stringify({ style: v.style, palette: v.palette, showTitle: v.showTitle, showVoice: v.showVoice, watermark: v.watermark });
}

function toClip(r: SqlRow): Clip {
  const kind: ClipKind = r.kind === 'voice' ? 'voice' : 'original';
  return {
    id: r.id,
    kind,
    sourceId: r.source_id,
    name: r.name,
    origin: (['mic', 'file', 'video'] as const).includes(r.origin as ClipOrigin) ? (r.origin as ClipOrigin) : 'mic',
    durationMs: r.duration_ms,
    file: r.file_path,
    // What the clip takes on the phone: its sound + its video (S-07 "file size", S-11 footer).
    sizeBytes: r.size_bytes + (r.video_path ? r.video_bytes : 0),
    settings: kind === 'voice' ? parseSettings(r.settings_json) : null,
    video: videoOf(r.video_path, r.video_style_json),
    createdAt: r.created_at,
  };
}

const ORDER: Record<NonNullable<ClipQuery['sort']>, string> = {
  newest: '"created_at" desc, "id" desc',
  oldest: '"created_at" asc, "id" asc',
  name: '"name" collate nocase asc, "id" desc',
  longest: '"duration_ms" desc, "id" desc',
};
const WHERE: Record<NonNullable<ClipQuery['filter']>, string> = {
  all: '',
  originals: `where "kind" = 'original'`,
  voices: `where "kind" = 'voice'`,
  with_video: 'where "video_path" is not null',
};

/** S-11: filter + sort in SQL, search in JS (accent / case-insensitive for every alphabet, which LIKE is not). */
export function listClips(db: AppDb, q: ClipQuery = {}): Clip[] {
  const rows = rawRows<SqlRow & Record<string, unknown>>(
    db,
    `select ${COLS} from "clips" ${WHERE[q.filter ?? 'all']} order by ${ORDER[q.sort ?? 'newest']}`,
  );
  const s = q.search ? searchKey(q.search) : '';
  return (s ? rows.filter((r) => searchKey(r.name).includes(s)) : rows).map(toClip);
}

export function recentClips(db: AppDb, n: number): Clip[] {
  return rawRows<SqlRow & Record<string, unknown>>(db, `select ${COLS} from "clips" order by ${ORDER.newest} limit ?`, [Math.max(0, n)]).map(toClip);
}

export function getClip(db: AppDb, id: number): Clip | null {
  const r = rawRows<SqlRow & Record<string, unknown>>(db, `select ${COLS} from "clips" where "id" = ?`, [id])[0];
  return r ? toClip(r) : null;
}

export function listVoicesOf(db: AppDb, originalId: number): Clip[] {
  return rawRows<SqlRow & Record<string, unknown>>(
    db,
    `select ${COLS} from "clips" where "source_id" = ? order by ${ORDER.newest}`,
    [originalId],
  ).map(toClip);
}

/** A voice of `sourceId` saved with exactly these settings (hash first, then the JSON itself: no false match). */
export function findSavedVoice(db: AppDb, sourceId: number, hash: string, json: string): Clip | null {
  const r = rawRows<SqlRow & Record<string, unknown>>(
    db,
    `select ${COLS} from "clips" where "source_id" = ? and "settings_hash" = ? and "settings_json" = ? order by "id" limit 1`,
    [sourceId, hash, json],
  )[0];
  return r ? toClip(r) : null;
}

/** A voice's stored waveform (values 0…1), null when none was kept (originals: read the WAV with dsp.peaks). */
export function getClipPeaks(db: AppDb, id: number): number[] | null {
  const json = rawValue<string | null>(db, 'select "peaks_json" from "clips" where "id" = ?', [id]) ?? null;
  if (!json) return null;
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) && v.length && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? (v as number[]) : null;
  } catch {
    return null;
  }
}

export function insertClipRow(db: AppDb, row: NewClipRow): number {
  return rawInsert(db, clips, row);
}

export function renameClipRow(db: AppDb, id: number, name: string, now: number): void {
  rawRun(db, 'update "clips" set "name" = ?, "updated_at" = ? where "id" = ?', [name, now, id]);
}

/** Sets (or clears) the clip's video; returns the previous video file (to delete once this is written). */
export function setVideoRow(db: AppDb, id: number, video: ClipVideo | null, bytes: number, now: number): string | null {
  const old = rawValue<string | null>(db, 'select "video_path" from "clips" where "id" = ?', [id]) ?? null;
  rawRun(db, 'update "clips" set "video_path" = ?, "video_style_json" = ?, "video_bytes" = ?, "updated_at" = ? where "id" = ?', [
    video?.file ?? null,
    video ? videoStyleJson(video) : null,
    video ? bytes : 0,
    now,
    id,
  ]);
  return old;
}

/** `ids` plus the voices of every original among them, with every file they point at. */
export function expandForDelete(db: AppDb, ids: readonly number[]): { ids: number[]; files: string[] } {
  if (!ids.length) return { ids: [], files: [] };
  const rows = rawRows<{ id: number; file_path: string; video_path: string | null }>(
    db,
    `select "id", "file_path", "video_path" from "clips" where "id" in (${marks(ids.length)}) or "source_id" in (${marks(ids.length)})`,
    [...ids, ...ids],
  );
  return {
    ids: rows.map((r) => r.id),
    files: rows.flatMap((r) => (r.video_path ? [r.file_path, r.video_path] : [r.file_path])),
  };
}

export function deleteClipRows(db: AppDb, ids: readonly number[]): void {
  // Voices first (they point at their original).
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    rawRun(db, `delete from "clips" where "source_id" in (${marks(part.length)})`, part);
    rawRun(db, `delete from "clips" where "id" in (${marks(part.length)})`, part);
  }
}

/** Every file a row points at (the orphan sweep keeps these). */
export function clipFilePaths(db: AppDb): string[] {
  return rawRows<{ file_path: string; video_path: string | null }>(db, 'select "file_path", "video_path" from "clips"').flatMap((r) =>
    r.video_path ? [r.file_path, r.video_path] : [r.file_path],
  );
}

/** Count of clips and bytes of their sounds + videos. */
export function clipTotals(db: AppDb): { count: number; bytes: number } {
  const r = rawRows<{ n: number; b: number | null }>(
    db,
    'select count(*) as n, sum("size_bytes" + case when "video_path" is null then 0 else "video_bytes" end) as b from "clips"',
  )[0];
  return { count: r?.n ?? 0, bytes: r?.b ?? 0 };
}
