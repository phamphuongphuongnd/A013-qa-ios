/**
 * Drizzle schema (product.md §7). After the first release a change = a NEW migration file (`npm run db:generate`), never
 * a rewrite of one a device has run (fact metro-cache-shared-migrations); then add the table to REQUIRED_TABLES in
 * migrate.ts and to TABLES in repos/data.ts.
 *
 * File paths are stored RELATIVE to the app's document directory (`clips/…`), never as absolute URIs (A010).
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

/** Key → JSON value (repos/settings.ts lists the keys and defaults). */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/**
 * Originals (a recording / an imported file, WAV) and voices (a Studio "Save": M4A rendered from an original + the
 * settings that made it). Deleting an original deletes its voices (product.md §3.1); the FK cascade is the safety net,
 * services/clips deletes them (and their files) itself.
 */
export const clips = sqliteTable(
  'clips',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** 'original' | 'voice' */
    kind: text('kind').notNull(),
    sourceId: integer('source_id').references((): AnySQLiteColumn => clips.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** 'mic' | 'file' | 'video' (a voice copies its original's). */
    origin: text('origin').notNull(),
    durationMs: integer('duration_ms').notNull(),
    sampleRate: integer('sample_rate'),
    filePath: text('file_path').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    /** VoiceSettings as canonical JSON (domain/voiceSettings.ts); null for originals. */
    settingsJson: text('settings_json'),
    /** Hash of settingsJson: "same settings already saved for this original" (product.md §3.4). */
    settingsHash: text('settings_hash'),
    videoPath: text('video_path'),
    /** { style, palette, showTitle, showVoice, watermark } */
    videoStyleJson: text('video_style_json'),
    videoBytes: integer('video_bytes').notNull().default(0),
    /**
     * Voices only: the static waveform as a JSON array of VOICE_PEAKS values 0…1 (loudest = 1), taken from the rendered
     * WAV at Save. The engine reads peaks from WAV only and a voice is an M4A (B-002: flat wave on S-07 / in the video).
     */
    peaksJson: text('peaks_json'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('clips_created_idx').on(t.createdAt),
    index('clips_source_idx').on(t.sourceId),
    index('clips_hash_idx').on(t.sourceId, t.settingsHash).where(sql`${t.settingsHash} is not null`),
  ],
);

/** Starred voices (Studio "★ Favorites"), newest pin first. */
export const favorites = sqliteTable('favorites', {
  effectId: text('effect_id').primaryKey(),
  pinnedAt: integer('pinned_at').notNull(),
});

/** Key → JSON value the app keeps for itself: the "Recording N" counter, unsaved Studio drafts, render-cache stamps. */
export const appState = sqliteTable('app_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
