package com.mandaglobalvn.warblebox.video.core

import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Loudness per video frame from the real samples ("sóng chạy theo biên độ", product.md §3.7).
 * Pass 1 feeds every PCM chunk to [add]; [finish] gives one RMS value (0…1, full scale = 1) per frame of 1/fps s.
 */
class EnvelopeBuilder(private val sampleRate: Int, private val channels: Int, private val fps: Int) {
  init {
    require(sampleRate > 0 && channels > 0 && fps > 0)
  }

  private var values = FloatArray(1024)
  private var size = 0
  private var sum = 0.0
  private var count = 0
  /** Sample frames (one sample per channel) consumed so far. */
  private var consumed = 0L
  private var nextBoundary = boundary(1)

  private fun boundary(frame: Int): Long = (frame.toLong() * sampleRate + fps / 2) / fps

  /** Interleaved 16-bit samples; [n] = number of shorts (a multiple of channels). */
  fun add(pcm: ShortArray, n: Int) {
    var i = 0
    while (i + channels <= n) {
      var mix = 0.0
      for (c in 0 until channels) mix += pcm[i + c]
      mix /= channels * 32768.0
      sum += mix * mix
      count++
      consumed++
      i += channels
      if (consumed >= nextBoundary) push()
    }
  }

  private fun push() {
    if (size == values.size) values = values.copyOf(size * 2)
    values[size++] = if (count > 0) sqrt(sum / count).toFloat() else 0f
    sum = 0.0
    count = 0
    nextBoundary = boundary(size + 1)
  }

  /** Sample frames per channel read (→ duration). */
  val sampleFrames: Long get() = consumed

  fun finish(): FloatArray {
    if (count > 0) push()
    return values.copyOf(size)
  }
}

object Envelope {
  /** Below this RMS (≈ −70 dBFS) a frame counts as silence and does not set the reference. */
  const val SILENCE_RMS = 3.2e-4f
  /** Range shown, in dB below the reference loudness: −36 dB → 0, reference → 1. */
  const val RANGE_DB = 36f
  /** Per-frame fall when the sound drops (attack is instant): ~0.2 s to fall by half at 30 fps. */
  const val RELEASE = 0.82f

  /**
   * RMS per frame → 0…1 drawing levels. Normalised to the clip's own loud parts (95th percentile of the non-silent
   * frames), so a quiet recording still moves the wave and a loud one does not stick to the top; log scale like the ear.
   */
  fun levels(rms: FloatArray): FloatArray {
    val out = FloatArray(rms.size)
    val voiced = rms.filter { it > SILENCE_RMS }.sorted()
    if (voiced.isEmpty()) return out
    val ref = voiced[((voiced.size - 1) * 0.95f).toInt()]
    var prev = 0f
    for (i in rms.indices) {
      val r = rms[i]
      val v = if (r <= SILENCE_RMS) 0f else ((20f * log10(r / ref) + RANGE_DB) / RANGE_DB).coerceIn(0f, 1f)
      prev = max(v, prev * RELEASE)
      out[i] = prev
    }
    return out
  }

  /** levels[i], 0 outside the clip. */
  fun at(levels: FloatArray, i: Int): Float = if (i in levels.indices) levels[i] else 0f
}
