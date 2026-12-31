/**
 * "Open a file" (system document picker: audio + video) and "Choose a video" (system photo picker) — no storage
 * permission (product.md §3.6, §6). The picked file goes to S-10 Importing; its display name rides along in memory
 * because the route carries only the URI (the picker's cache copy has a random name).
 */
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';

import { push } from '@/navigation/push';
import { dropPickedCopy } from '@/features/settings/cacheNative';
import { routes } from '@/routes';

import { photoPickerName } from './rules';

const names = new Map<string, string>();

/** The name the picker gave a URI (S-10 shows it, the original is named after it). */
export const pickedName = (uri: string): string | undefined => names.get(uri);
/** S-10 is done with it: its name, and the picker's copy in the cache (B-102). */
export const forgetPicked = (uri: string): void => {
  names.delete(uri);
  dropPickedCopy(uri);
};

let picking = false;

/** One picker at a time: a second tap while the system picker opens is ignored. Resolves true when a file was picked. */
async function guarded(run: () => Promise<{ uri: string; name?: string | null; kind: 'file' | 'video' } | null>): Promise<boolean> {
  if (picking) return false;
  picking = true;
  try {
    const got = await run();
    if (!got) return false;
    if (got.name) names.set(got.uri, got.name);
    push(routes.importing(got.uri, got.kind));
    return true;
  } finally {
    picking = false;
  }
}

export function openFile(): Promise<boolean> {
  return guarded(async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['audio/*', 'video/*'], copyToCacheDirectory: true, multiple: false });
    const a = r.canceled ? null : r.assets?.[0];
    return a ? { uri: a.uri, name: a.name, kind: 'file' } : null;
  });
}

export function chooseVideo(): Promise<boolean> {
  return guarded(async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], allowsEditing: false, allowsMultipleSelection: false, quality: 1 });
    const a = r.canceled ? null : r.assets?.[0];
    return a ? { uri: a.uri, name: photoPickerName(a.fileName), kind: 'video' } : null;
  });
}

/** Tests only. */
export function resetPickers(): void {
  picking = false;
  names.clear();
}
