package com.mandaglobalvn.warblebox.video.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * Where things go in the 720 × 1280 frame. The mockup draws the video in a 180 × 320 box (`vart()`, S-08), so every
 * number here is the mockup's × 4: title baseline 46 → 184, wave centre 150 → 600, voice pill 236–258 → 944–1032,
 * watermark baseline 296 → 1184, progress bar 316–320 → 1264–1280.
 */
object Layout {
  const val W = 720
  const val H = 1280
  const val FPS = 30
  const val CX = 360f
  const val CY = 600f

  const val TITLE_BASELINE = 184f
  const val TITLE_SIZE = 52f
  const val TITLE_MAX_W = 600f

  const val PILL_TOP = 944f
  const val PILL_H = 88f
  const val PILL_TEXT_BASELINE = 1004f
  const val PILL_TEXT_SIZE = 44f
  const val PILL_PAD_X = 40f
  const val PILL_MIN_W = 240f
  const val PILL_MAX_W = 640f

  const val MARK_BASELINE = 1184f
  const val MARK_SIZE = 34f
  const val MARK_TEXT = "Made with Warblebox"

  const val BAR_TOP = 1264
  const val BAR_H = 16
  const val BAR_TRACK_ALPHA = 0.3f

  /** Band redrawn every frame (everything a wave can reach); the rest of the frame is drawn once. */
  const val WAVE_TOP = 256
  const val WAVE_H = 688 // 256…944 (the pill starts at 944)
  const val WAVE_MAX_REACH = 340f // from CY, keeps every style inside the band
}

/** Shapes of the 4 styles, from levels (0…1 per frame). Pure maths: the Android and iOS renderers draw what this says. */
object WaveGeometry {
  // Bars: 29 bars, 12 wide every 20 (mockup 3 / 5), the playhead at bar 11 (mockup: k/29 < .4 full, later bars 40 %).
  const val BARS = 29
  const val BAR_W = 12f
  const val BAR_STEP = 20f
  const val BAR_X0 = 72f
  const val PLAYHEAD_BAR = 11
  /** Frames per bar: the bars scroll by one bar every 0.1 s. */
  const val FRAMES_PER_BAR = 3
  const val BAR_MIN_H = 16f
  const val BAR_MAX_H = 440f
  const val FUTURE_ALPHA = 0.4f

  /** Loudest frame of bar bucket [b] (bucket = FRAMES_PER_BAR frames of the clip); 0 outside. */
  fun bucketLevel(levels: FloatArray, b: Int): Float {
    var m = 0f
    for (i in b * FRAMES_PER_BAR until (b + 1) * FRAMES_PER_BAR) m = max(m, Envelope.at(levels, i))
    return m
  }

  /** [alpha] = 1 played / FUTURE_ALPHA ahead, faded at the two ends while a bar scrolls in or out. */
  data class Bar(val x: Float, val height: Float, val played: Boolean, val alpha: Float)

  /** Bars visible at [frame]: bucket of the playhead at bar PLAYHEAD_BAR, scrolled smoothly within the bucket. */
  fun bars(levels: FloatArray, frame: Int): List<Bar> {
    val cur = frame / FRAMES_PER_BAR
    val frac = (frame % FRAMES_PER_BAR).toFloat() / FRAMES_PER_BAR
    val right = BAR_X0 + (BARS - 1) * BAR_STEP
    val out = ArrayList<Bar>(BARS + 2)
    for (k in 0..BARS) {
      val x = BAR_X0 + k * BAR_STEP - frac * BAR_STEP
      val fade = when {
        x < BAR_X0 -> 1f - (BAR_X0 - x) / BAR_STEP
        x > right -> 1f - (x - right) / BAR_STEP
        else -> 1f
      }
      if (fade <= 0.001f) continue
      val b = cur + k - PLAYHEAD_BAR
      val h = max(BAR_MIN_H, bucketLevel(levels, b) * BAR_MAX_H)
      val played = b <= cur
      out.add(Bar(x, h, played, fade * (if (played) 1f else FUTURE_ALPHA)))
    }
    return out
  }

  // Line: one stroke from x 56 to 664, a sine whose height follows the level (mockup `sine(14,166,cy,46,17,…)`).
  const val LINE_X0 = 56f
  const val LINE_X1 = 664f
  const val LINE_AMP = 184f
  const val LINE_CYCLES = 8.5f
  const val LINE_STROKE = 16f
  const val LINE_POINTS = 160

  /** y of the line at f (0…1 across) for [level]; [t] seconds moves the wave sideways. */
  fun lineY(f: Float, level: Float, t: Float): Float {
    val env = sin(PI * f).toFloat() * (0.45f + 0.55f * abs(sin(f * 7f + t * 1.7f)))
    val amp = LINE_AMP * (0.06f + 0.94f * level)
    return Layout.CY + amp * env * sin(2f * PI.toFloat() * (LINE_CYCLES * f) - t * 6f)
  }

  // Circle: 48 spokes from radius 144 (mockup r 36, length 4 + v·26 → 16 + v·104), stroke 12.
  const val SPOKES = 48
  const val SPOKE_R = 144f
  const val SPOKE_MIN = 16f
  const val SPOKE_RANGE = 104f
  const val SPOKE_STROKE = 12f
  /** Frames of delay per spoke away from the top: the sound runs down both sides in 1.6 s. */
  const val SPOKE_LAG_FRAMES = 2

  /** Distance of spoke k from the top spoke (0…n/2). */
  fun spokeLag(k: Int, n: Int = SPOKES): Int = min(k, n - k)

  /** Fixed per-spoke texture 0.75…1 so the ring is not a perfect circle at a steady sound. */
  fun spokeTexture(k: Int): Float = 0.75f + 0.25f * abs(sin(k * 12.9898f + 4.1414f))

  /** Spoke length beyond SPOKE_R at [frame]. */
  fun spokeLength(levels: FloatArray, frame: Int, k: Int): Float =
    SPOKE_MIN + SPOKE_RANGE * Envelope.at(levels, frame - spokeLag(k) * SPOKE_LAG_FRAMES) * spokeTexture(k)

  // Blob: two wobbly closed shapes (mockup `warble(90,cy,56,9,…)` at 30 % + `warble(90,cy,46,8,…)`), size and wobble
  // grow with the level.
  const val BLOB_POINTS = 120
  const val BLOB_OUTER_R = 200f
  const val BLOB_INNER_R = 164f
  const val BLOB_OUTER_ALPHA = 0.3f

  /** Radius at angle [a] (radians) of the outer (lobes 9) or inner (lobes 8) blob. */
  fun blobRadius(outer: Boolean, a: Float, level: Float, t: Float): Float {
    val base = if (outer) BLOB_OUTER_R else BLOB_INNER_R
    val lobes = if (outer) 9 else 8
    val dir = if (outer) 1f else -1f
    val r = base * (0.78f + 0.3f * level) +
      (6f + 30f * level) * sin(lobes * a + dir * t * 1.3f) +
      (3f + 12f * level) * sin((lobes - 3) * a - dir * t * 0.9f + 1.1f)
    return min(r, Layout.WAVE_MAX_REACH)
  }
}
