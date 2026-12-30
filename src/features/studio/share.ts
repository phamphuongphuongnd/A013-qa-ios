/** Studio "Share": the saved voice's M4A to the system share sheet (product.md §3.4). */
import * as Sharing from 'expo-sharing';

import { fileUri } from '@/data/clips';
import type { RelPath } from '@/engine/types';
import { namedCopy, shareFileName } from '@/features/clips/shareCopy';

export async function shareVoiceFile(file: RelPath, title: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('sharing unavailable');
  // Named after the voice, not its storage name (B-003).
  await Sharing.shareAsync(await namedCopy(fileUri(file), shareFileName(title, 'm4a')), { mimeType: 'audio/mp4', UTI: 'public.mpeg-4-audio', dialogTitle: title });
}
