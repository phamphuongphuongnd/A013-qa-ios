/**
 * QA sample data (dev / QA builds only, the "Load sample clips" button on the dev screen): product.md §8 (8 clips,
 * favorites Robot · Chipmunk · Cave, next "Recording 13") + generated rows up to `count` (default 120) for scrolling.
 * Each row gets a real 1-second silent WAV so its player works; sizes / durations are the sample's, not the file's.
 */
import type { VoiceSettings } from '@/engine/types';
import type { ClipOrigin, ClipVideo } from '@/domain/clips';
import { settingsHash, settingsJson } from '@/domain/voiceSettings';
import { bumpCounter } from '@/db/repos/appState';
import { insertClipRow, setVideoRow } from '@/db/repos/clips';
import { inTx } from '@/db/repos/common';
import { listFavorites, toggleFavoriteRow } from '@/db/repos/favorites';
import { CLIPS_DIR, VIDEOS_DIR } from '@/db/services/paths';

import type { ClipDeps } from './ports';

/**
 * 1 s of silence, 11,025 Hz mono 16-bit: every header byte is below 0x80 and the samples are 0, so the file can be
 * written as text (the FileStore writes UTF-8) and still be byte-exact.
 */
export function silentWav(): string {
  const le = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => String.fromCharCode((n >> (8 * i)) & 0xff)).join('');
  const rate = 11_025;
  const data = rate * 2;
  return `RIFF${le(36 + data, 4)}WAVEfmt ${le(16, 4)}${le(1, 2)}${le(1, 2)}${le(rate, 4)}${le(rate * 2, 4)}${le(2, 2)}${le(16, 2)}data${le(data, 4)}${'\0'.repeat(data)}`;
}

const v = (layers: [string, number?][], ambience: VoiceSettings['ambience'] = 'none'): VoiceSettings =>
  ({
    layers: layers.map(([effect, echo]) => ({ effect, params: { pitch: 0, speed: 1, echo: echo ?? 0, volume: 1 } })),
    ambience,
    ambienceLevel: ambience === 'none' ? 0 : 0.15,
  }) as VoiceSettings;

interface Sample {
  key: string;
  name: string;
  sec: number;
  daysAgo: number;
  origin?: ClipOrigin;
  /** key of its original */
  of?: string;
  settings?: VoiceSettings;
  video?: Omit<ClipVideo, 'file'>;
}

/** product.md §8, newest first (Dec 28 … Dec 20). */
const SECTION_8: Sample[] = [
  { key: 'r12', name: 'Recording 12', sec: 8, daysAgo: 0 },
  {
    key: 'r12v',
    name: 'Recording 12 · Robot + Cave',
    sec: 8,
    daysAgo: 0,
    of: 'r12',
    settings: v([['robot'], ['cave', 0.5]]),
    video: { style: 'circle', palette: 'neon', showTitle: true, showVoice: true, watermark: true },
  },
  { key: 'pirate', name: 'Pirate message for Sam', sec: 21, daysAgo: 1 },
  { key: 'piratev', name: 'Pirate message for Sam · Giant', sec: 21, daysAgo: 1, of: 'pirate', settings: v([['giant', 0.17]]) },
  { key: 'bday', name: 'Birthday song', sec: 46, daysAgo: 2 },
  { key: 'bdayv', name: 'Birthday song · Chipmunk + Rain', sec: 46, daysAgo: 2, of: 'bday', settings: v([['chipmunk']], 'rain') },
  { key: 'pod', name: 'Podcast intro', sec: 72, daysAgo: 4, origin: 'file' },
  { key: 'podv', name: 'Podcast intro · Deeper voice', sec: 72, daysAgo: 4, of: 'pod', settings: v([['deeper_voice']]) },
  { key: 'game', name: 'Game night clip', sec: 150, daysAgo: 6, origin: 'video' },
  { key: 'vm', name: 'Voicemail', sec: 15, daysAgo: 8 },
  { key: 'vmv', name: 'Voicemail prank · Old phone', sec: 15, daysAgo: 8, of: 'vm', settings: v([['old_phone']]) },
];
/** The originals product.md §8 does not list (its voices need one) are hidden behind the 8 listed rows: older. */
const HIDDEN = new Set(['bday', 'pod', 'vm']);

const QA_VOICES: VoiceSettings[] = [v([['robot']]), v([['chipmunk']]), v([['cave', 0.5]]), v([['alien', 0.21], ['canyon_echo', 0.21]]), v([['ghost', 0.43]], 'wind')];

/** Inserts the samples (on top of whatever is there). Returns how many rows were added. */
export function loadSampleClips(d: Pick<ClipDeps, 'db' | 'files' | 'clock' | 'token'>, count = 120): number {
  const wav = silentWav();
  const now = d.clock.now().getTime();
  const DAY = 86_400_000;
  const run = `${now.toString(36)}${d.token().replace(/[^a-z0-9]/gi, '')}`;
  const ids = new Map<string, number>();
  let added = 0;
  const write = (key: string, ext: string) => {
    const path = `${CLIPS_DIR}/s-${run}-${key}.${ext}`;
    d.files.writeText(path, wav);
    return path;
  };
  inTx(d.db, (tx) => {
    const insert = (s: Sample, at: number) => {
      const voice = !!s.settings;
      const id = insertClipRow(tx, {
        kind: voice ? 'voice' : 'original',
        sourceId: s.of ? ids.get(s.of)! : null,
        name: s.name,
        origin: s.origin ?? (s.of ? (SECTION_8.find((x) => x.key === s.of)?.origin ?? 'mic') : 'mic'),
        durationMs: s.sec * 1000,
        sampleRate: 11_025,
        filePath: write(s.key, 'wav'),
        sizeBytes: voice ? s.sec * 16_000 : s.sec * 88_200,
        settingsJson: s.settings ? settingsJson(s.settings) : null,
        settingsHash: s.settings ? settingsHash(s.settings) : null,
        createdAt: at,
        updatedAt: at,
      });
      ids.set(s.key, id);
      if (s.video) setVideoRow(tx, id, { ...s.video, file: `${VIDEOS_DIR}/s-${run}-${s.key}.mp4` }, s.sec * 120_000, at);
      added++;
    };
    // Extra rows first (oldest), then §8 so its rows are the newest on top.
    for (let i = 0; i < count - SECTION_8.length; i++) {
      const at = now - (30 + i) * DAY;
      if (i % 3 === 2 && ids.has(`qa${i - 1}`)) {
        const settings = QA_VOICES[i % QA_VOICES.length]!;
        insert({ key: `qa${i}`, name: `QA clip ${i - 1} · voice ${i}`, sec: 5 + (i % 50), daysAgo: 0, of: `qa${i - 1}`, settings }, at);
      } else insert({ key: `qa${i}`, name: `QA clip ${i}`, sec: 5 + (i % 50), daysAgo: 0, origin: i % 7 === 0 ? 'file' : 'mic' }, at);
    }
    for (const s of SECTION_8) {
      const at = now - s.daysAgo * DAY - (HIDDEN.has(s.key) ? 30 * DAY : 0) + (s.of ? 1000 : 0);
      insert(s, at);
    }
    bumpCounter(tx, 12);
    const favs = new Set(listFavorites(tx));
    for (const [i, e] of (['cave', 'chipmunk', 'robot'] as const).entries()) if (!favs.has(e)) toggleFavoriteRow(tx, e, now + i);
  });
  return added;
}
