/**
 * Where the app keeps its files, as paths RELATIVE to the document directory — the database stores these; an iOS
 * reinstall / a restore on another phone moves the container, absolute URIs would break (A010).
 *   clips/      originals (WAV) and voices (M4A) — src/services/clips
 *   videos/     sound-wave videos (MP4), one per clip
 *   cache/      render cache (Studio previews, cache/render/): emptied by Delete all, trimmed by services/clips/cache.ts
 *   photos/     starter leftover (no Warblebox file goes there; kept so the frame's tests stay as they are)
 *   incoming/   a file being made or copied in (a voice's WAV before encoding, .part copies); cleaned when the app opens
 * Pure (no Expo import).
 */

export const PHOTOS_DIR = 'photos';
export const CLIPS_DIR = 'clips';
export const VIDEOS_DIR = 'videos';
export const CACHE_DIR = 'cache';
/** Studio preview chunks (lane N1 writes here; product.md §7 `cache/render/…`). */
export const RENDER_CACHE_DIR = `${CACHE_DIR}/render`;
/** Copies from the cache land here before their rename into place (adoptFile.ts). */
export const INCOMING_DIR = 'incoming';
/** The user's own file folders. */
export const USER_ROOTS = [CLIPS_DIR, VIDEOS_DIR, PHOTOS_DIR] as const;
/** "Delete everything" is under way (deleteAll.ts). */
export const DELETE_ALL_MARK = 'delete-all.pending';
/** Temporary folders Delete all empties first (on a full phone SQLite needs a little room to delete). */
export const TEMP_DIRS = [INCOMING_DIR, CACHE_DIR] as const;
/** Every folder the app owns (Delete all data empties them). */
export const APP_ROOTS = [...USER_ROOTS, ...TEMP_DIRS] as const;

export const THUMB_EDGE = 512;

const pad = (n: number) => String(n).padStart(2, '0');

/** `20261208-093015` (local time) — files sort by when they were made. */
export function stamp(at: Date): string {
  return `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
}

const safeToken = (t: string) => t.replace(/[^a-z0-9]/gi, '').slice(0, 12) || '0';

/**
 * `photos/n-20261208-093015-ab12cd.jpg` (time + random token: two saves never collide). A PNG keeps `.png`: it may be
 * transparent, and its thumbnail must stay PNG too (B-03: a JPEG thumbnail turned the see-through parts black).
 */
export function photoPath(at: Date, token: string, ext: 'jpg' | 'png' = 'jpg'): string {
  return `${PHOTOS_DIR}/n-${stamp(at)}-${safeToken(token)}.${ext}`;
}

/** The thumbnail beside a photo: `photos/n-….thumb.jpg` (`.thumb.png` for a PNG). */
export function thumbPathFor(file: string): string {
  return file.replace(/\.([a-z0-9]+)$/i, (_, ext: string) => `.thumb.${ext.toLowerCase() === 'png' ? 'png' : 'jpg'}`);
}

/**
 * A safe relative path under one of the app's folders: no absolute path, no "..", no backslash, no empty segment.
 * Throws otherwise — a bad path must never delete or overwrite something else.
 */
export function assertAppPath(path: string, roots: readonly string[] = USER_ROOTS): string {
  const parts = path.split('/');
  if (
    !path ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes(':') ||
    parts.length < 2 ||
    parts.some((p) => p === '' || p === '.' || p === '..') ||
    !roots.includes(parts[0]!)
  ) {
    throw new Error('Invalid app file path');
  }
  return path;
}
