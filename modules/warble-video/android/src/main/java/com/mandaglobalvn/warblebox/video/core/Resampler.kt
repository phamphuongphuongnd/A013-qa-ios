package com.mandaglobalvn.warblebox.video.core

import kotlin.math.floor

/**
 * Streaming linear resampler for interleaved 16-bit PCM. Only used when the source rate is not one the AAC encoder takes
 * (our own WAVs are 44.1 / 48 kHz; an imported odd rate is rare), so linear is enough for a share video.
 */
class LinearResampler(private val inRate: Int, private val outRate: Int, private val channels: Int) {
  private val step = inRate.toDouble() / outRate
  /** Read position in input frames, relative to the next buffer's first frame (−1 = [prev]). */
  private var pos = 0.0
  private val prev = ShortArray(channels)
  private var hasPrev = false

  fun process(input: ShortArray, n: Int): ShortArray {
    val frames = n / channels
    if (frames == 0) return ShortArray(0)
    val estimate = ((frames + 1) / step).toInt() + 2
    val out = ShortArray(estimate * channels)
    var o = 0
    fun sample(frame: Int, c: Int): Int = if (frame < 0) prev[c].toInt() else input[frame * channels + c].toInt()
    while (pos < frames - 1 && o < estimate) {
      if (pos < 0 && !hasPrev) { pos = 0.0; continue }
      val i = floor(pos).toInt()
      val t = pos - i
      for (c in 0 until channels) {
        val a = sample(i, c)
        val b = sample(i + 1, c)
        out[o * channels + c] = (a + (b - a) * t).toInt().toShort()
      }
      o++
      pos += step
    }
    for (c in 0 until channels) prev[c] = input[(frames - 1) * channels + c]
    hasPrev = true
    pos -= frames
    return if (o == estimate) out else out.copyOf(o * channels)
  }

  companion object {
    /** Rates every Android / iOS AAC-LC encoder takes. */
    val AAC_RATES = intArrayOf(8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000)

    /** The encoder rate for a source rate: itself when allowed, else 48 kHz (above) / the next allowed one (below). */
    fun aacRateFor(rate: Int): Int = if (rate in AAC_RATES) rate else AAC_RATES.firstOrNull { it >= rate } ?: 48000
  }
}
