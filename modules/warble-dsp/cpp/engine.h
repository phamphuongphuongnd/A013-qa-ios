/*
 * Warblebox DSP engine — the C surface both platforms call (Android: JNI in android/src/main/cpp/jni.cpp, iOS: Swift through
 * the pod's public header). Files are 16-bit PCM WAVs (product.md §3.2: mono 44.1 kHz; stereo is averaged), read through
 * mmap — a 10-minute source never becomes a heap copy.
 *
 * Player = PCM provider for the platform's audio output: renders on its own thread from a start point into a cache file
 * (int16), the audio thread pulls from the current position; seeking inside what is rendered is instant, outside it the
 * render restarts at the seek point (first sound again in tens of ms).
 */
#pragma once
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum {
	WB_OK = 0,
	WB_ERR_IO = 1,        /* unreadable / unwritable file */
	WB_ERR_CORRUPT = 2,   /* not a 16-bit PCM WAV */
	WB_ERR_NO_SPACE = 3,  /* storage full while writing */
	WB_ERR_CANCELLED = 4, /* wb_cancel_renders() */
	WB_ERR_ARG = 5        /* unknown effect / background name */
};

typedef struct wb_layer {
	const char *effect; /* EffectId, e.g. "robot" */
	float pitch, speed, echo, volume;
} wb_layer;

typedef struct wb_settings {
	int layer_count;      /* 0 = the original */
	wb_layer layers[2];
	const char *ambience; /* AmbienceId; NULL or "none" = no background */
	float ambience_level; /* 0..1 */
} wb_settings;

/* Output length in frames of `settings` (NULL = original) over src, without rendering. */
int64_t wb_output_frames(const char *src, const wb_settings *settings, int *rate, int *err);

/* ---- preview player */
typedef struct wb_player wb_player;

/* Opens src and starts rendering from output frame `start_frame` on a background thread into cache_file (deleted on close). */
wb_player *wb_player_open(const char *src, const wb_settings *settings, int64_t start_frame, const char *cache_file, int *err);
int wb_player_rate(const wb_player *p);
int64_t wb_player_total(const wb_player *p);    /* full output length (frames) */
int64_t wb_player_position(const wb_player *p); /* next frame wb_player_pull returns */
int64_t wb_player_rendered(const wb_player *p); /* absolute end of what is rendered (frames) */
int wb_player_error(const wb_player *p);        /* WB_OK or the render thread's error */
/* Copies up to n frames from the current position and advances it. Returns the count, 0 when not rendered yet (try again,
 * see wb_player_wait), -1 at the end, -2 on a render error. Never blocks for long (safe on an audio thread). */
int wb_player_pull(wb_player *p, int16_t *dst, int n);
/* Waits up to timeout_ms for more rendered frames (or the end / an error). */
void wb_player_wait(wb_player *p, int timeout_ms);
void wb_player_seek(wb_player *p, int64_t frame);
/* Milliseconds from open to the first rendered chunk (−1 until then): "first sound" for the < 1 s target. */
double wb_player_first_chunk_ms(const wb_player *p);
void wb_player_close(wb_player *p);

/* ---- full render to a mono 16-bit WAV. Blocking (call on a worker thread). progress(ctx, 0..1) about every 1 %. */
typedef void (*wb_progress_fn)(void *ctx, double fraction);
int wb_render_wav(const char *src, const wb_settings *settings, const char *out, wb_progress_fn progress, void *ctx,
                  int64_t *out_frames, int *out_rate);
/* Cancels every wb_render_wav running now (they return WB_ERR_CANCELLED and delete their file). */
void wb_cancel_renders(void);

/* Peak envelope: `buckets` values 0..1 (max |sample| per bucket, scaled so the loudest bucket is 1). */
int wb_peaks(const char *src, int buckets, float *out);

/* Echo slider default of an effect (−1 if unknown) — the value src/domain/effects.ts must use. */
float wb_default_echo(const char *effect);

#ifdef __cplusplus
}
#endif
