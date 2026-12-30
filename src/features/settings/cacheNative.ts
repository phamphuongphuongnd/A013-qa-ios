/** Copies the app leaves in its cache folder (Jest mocks this file). The phone clears the cache only when it needs room. */
import { Directory, File, Paths } from 'expo-file-system';

const MIN_AGE_MS = 10_000;
/** Last exported backup · picked backups · picked pictures · pictures being resized · last PDF / CSV export · expo-print · last shared copy. */
const FOLDERS = ['backup', 'DocumentPicker', 'ImagePicker', 'ImageManipulator', 'export', 'Print', 'share'];

/** Delete all: nothing of the user's stays behind in the cache either. Never throws. */
export function emptyCache(): void {
  for (const name of FOLDERS) {
    try {
      const dir = new Directory(Paths.cache, name);
      if (dir.exists) dir.delete();
    } catch {
      // Cache only.
    }
  }
}

/** The pickers' own copy folders: a picked file is copied there whole before S-10 reads it. */
const PICK_FOLDERS = ['DocumentPicker', 'ImagePicker'];

/**
 * S-10 is done with a picked file (imported, cancelled, failed): its copy in the cache goes now, not at the next start
 * (B-102: 50 MB left behind made "Not enough storage" worse). Only a file inside the pickers' cache folders is touched.
 * Never throws.
 */
export function dropPickedCopy(uri: string): boolean {
  try {
    const cache = Paths.cache.uri.replace(/\/?$/, '/');
    if (!uri.startsWith(cache) || !PICK_FOLDERS.some((d) => uri.startsWith(`${cache}${d}/`))) return false;
    const f = new File(uri);
    if (!f.exists) return false;
    f.delete();
    return true;
  } catch {
    return false;
  }
}

/**
 * App start: copies of picked audio / video files (each as big as the file) left by an app that was killed while restoring. A copy
 * younger than `MIN_AGE_MS` may be in use. Not the ImagePicker folder: a picture chosen before a kill may still be taken from there.
 * Never throws.
 */
export function dropLeftPicks(now = Date.now()): number {
  let n = 0;
  try {
    const dir = new Directory(Paths.cache, 'DocumentPicker');
    if (!dir.exists) return 0;
    for (const entry of dir.list()) {
      try {
        if (entry instanceof File && now - (entry.lastModified ?? 0) < MIN_AGE_MS) continue;
        entry.delete();
        n++;
      } catch {
        // Next start.
      }
    }
  } catch {
    // Cache only.
  }
  return n;
}
