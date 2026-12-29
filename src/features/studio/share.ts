/** Studio "Share": the saved voice's M4A to the system share sheet (product.md §3.4). */
import * as Sharing from 'expo-sharing';

import { fileUri } from '@/data/clips';
import type { RelPath } from '@/engine/types';

export async function shareVoiceFile(file: RelPath, title: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('sharing unavailable');
  await Sharing.shareAsync(fileUri(file), { mimeType: 'audio/mp4', UTI: 'public.mpeg-4-audio', dialogTitle: title });
}
