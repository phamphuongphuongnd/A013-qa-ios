/**
 * B-003: what the other person receives is named after the clip ("Pirate message.m4a"), not after its storage name
 * ("v-20261229-115851-2b654d25.m4a", "131.mp4"). The share sheet gets a copy named so, in cache/share; the copies of the
 * last share are removed first (a receiving app may still be reading them after the sheet closes) and by Delete all.
 */
import { Directory, File, Paths } from 'expo-file-system';

export const SHARE_DIR = 'share';
const NAME_MAX = 60;

/** A file name from a clip name: no path or reserved characters, no leading dot, at most 60 characters + `.ext`. */
export function shareFileName(name: string, ext: string, fallback = 'Warblebox'): string {
  const base = name
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, NAME_MAX)
    .trim();
  return `${base || fallback}.${ext}`;
}

/** URI of a copy of `uri` named `fileName`; `uri` itself when the copy cannot be made (the share still works). */
export async function namedCopy(uri: string, fileName: string): Promise<string> {
  try {
    const dir = new Directory(Paths.cache, SHARE_DIR);
    if (dir.exists) dir.delete();
    dir.create({ intermediates: true, idempotent: true });
    const dest = new File(dir, fileName);
    await new File(uri).copy(dest, { overwrite: true });
    return dest.uri;
  } catch {
    return uri;
  }
}
