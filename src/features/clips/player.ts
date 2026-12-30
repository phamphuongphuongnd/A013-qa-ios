/**
 * One clip plays at a time through the engine's simple file player (audioIO.play): the ▶ of a library row (S-11) and the
 * big player of S-07 share this store, so starting one stops the other. Progress lives here, read only by the parts that
 * draw it (the playing row's thin bar, the big player) — the list itself re-renders only when the playing clip changes.
 * The app going to the background pauses it (product brief "Ra nền → dừng phát", TC-234 / TC-323, B-600): ▶ goes on from
 * there once back, like the Studio's preview stops on its own AppState listener.
 */
import { useSyncExternalStore } from 'react';
import { AppState, type NativeEventSubscription } from 'react-native';

import * as audioIO from '@/engine/audioIO';
import type { RelPath } from '@/engine/types';

export interface PlayerState {
  /** The clip loaded in the player (playing or paused), or null. */
  id: number | null;
  playing: boolean;
  positionMs: number;
  durationMs: number;
}

const IDLE: PlayerState = { id: null, playing: false, positionMs: 0, durationMs: 0 };
let state: PlayerState = IDLE;
const listeners = new Set<() => void>();
let wired = false;
let appState: NativeEventSubscription | null = null;
/** Bumped on every start / stop: a late answer from an older play() is ignored. */
let ticket = 0;

function set(next: Partial<PlayerState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function wire() {
  if (wired) return;
  wired = true;
  audioIO.onPlayProgress((positionMs, durationMs) => {
    if (state.id != null && state.playing) set({ positionMs, durationMs: durationMs || state.durationMs });
  });
  audioIO.onPlayEnd(() => {
    if (state.id != null) set({ playing: false, positionMs: 0 });
  });
  // Paused by the engine (headphones / Bluetooth gone, a call — B-700): ▶ again, the position kept, toggle goes on from it.
  audioIO.onPlayInterrupted(() => {
    if (state.id != null && state.playing) set({ playing: false });
  });
  // The app going to the background pauses too (B-600).
  appState = AppState.addEventListener('change', (next) => {
    if (next === 'background') pause();
  });
}

/** Play `file` of clip `id` from `fromMs`; rejects when the engine cannot (the caller says so). */
export async function play(id: number, file: RelPath, durationMs: number, fromMs = 0): Promise<void> {
  wire();
  const mine = ++ticket;
  if (state.id !== id) audioIO.stop();
  set({ id, playing: true, positionMs: fromMs, durationMs });
  try {
    const r = await audioIO.play(file, fromMs);
    if (mine === ticket && r.durationMs > 0) set({ durationMs: r.durationMs });
  } catch (e) {
    if (mine === ticket) set(IDLE);
    throw e;
  }
}

export function pause(): void {
  if (!state.playing) return;
  audioIO.pause();
  set({ playing: false });
}

/** ▶ / ❚❚ of a row or of the big player: pause the playing clip, go on with a paused one, start another. */
export async function toggle(id: number, file: RelPath, durationMs: number): Promise<void> {
  if (state.id === id && state.playing) return pause();
  const from = state.id === id && state.positionMs < state.durationMs ? state.positionMs : 0;
  return play(id, file, durationMs, from);
}

export function seek(id: number, ms: number): void {
  if (state.id !== id) {
    // Not loaded: remember where to start (the big player of a clip that is not playing).
    audioIO.stop();
    ticket++;
    set({ id, playing: false, positionMs: ms });
    return;
  }
  if (state.playing) audioIO.seek(ms);
  set({ positionMs: ms });
}

/** Leaving the screen, deleting the clip, Delete all. */
export function stop(): void {
  ticket++;
  if (state.id != null) audioIO.stop();
  set(IDLE);
}

/** Stops only when `ids` holds the loaded clip. */
export function stopIf(ids: readonly number[]): void {
  if (state.id != null && ids.includes(state.id)) stop();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** The id of the clip that is playing right now, or null (library rows: ▶ or ❚❚). */
export function usePlayingId(): number | null {
  return useSyncExternalStore(subscribe, () => (state.playing ? state.id : null));
}

/** Progress of clip `id` (0…1), or null when another clip (or none) is loaded. */
export function useProgress(id: number): number | null {
  return useSyncExternalStore(subscribe, () => (state.id === id && state.durationMs > 0 ? Math.min(1, state.positionMs / state.durationMs) : null));
}

/** The whole state, for the big player of S-07. */
export function usePlayer(): PlayerState {
  return useSyncExternalStore(subscribe, () => state);
}

/** Tests. */
export function resetPlayer(): void {
  ticket = 0;
  state = IDLE;
  wired = false;
  appState?.remove();
  appState = null;
}
