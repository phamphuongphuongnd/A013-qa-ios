package com.mandaglobalvn.warblebox.video.core

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Keeps the H.264 stream near [targetBps] on encoders that miss the rate they were configured with. The A13's Exynos
 * encoder wrote ≈ 2.5 Mbit/s for a 1.5 Mbit/s CBR request (10:00 = 186 MB, B-601) — about what it wrote for the earlier
 * 2 Mbit/s VBR request — while the emulator's software encoder hit 1.6 Mbit/s exactly.
 *
 * Fed every encoded video sample. A window runs from one I-frame to the next (≥ half of [windowUs], the configured I-frame
 * interval), so every window holds exactly one I-frame whatever the timestamps' rounding; an encoder that inserts no
 * I-frames gets windows of 2 × [windowUs]. At the end of each window it compares the bits of that window with the target and asks for a proportional correction — in full the
 * first time (so a 10–15 s clip is already near the target), damped after that: an encoder that writes k × what it is
 * asked for settles at target / k after the first window. The request never goes
 * above the target (an encoder under it already makes a small file) nor below [minBps]. Plain Kotlin: the caller
 * applies the answer with MediaCodec.setParameters(PARAMETER_KEY_VIDEO_BITRATE).
 */
class BitrateGovernor(
  val targetBps: Int,
  startBps: Int = targetBps,
  private val windowUs: Long = 2_000_000,
  private val minBps: Int = targetBps / 5,
) {
  var requestedBps: Int = startBps.coerceIn(minBps, targetBps)
    private set
  var adjustments = 0
    private set
  /** Bit rate of the last closed window (0 before the first one). */
  var lastWindowBps = 0.0
    private set

  private var totalBytes = 0L
  private var firstUs = -1L
  private var lastUs = -1L
  private var winStartUs = -1L
  private var winBytes = 0L

  /** One encoded sample (codec-config buffers excluded); the new rate to request, or null to keep the current one. */
  fun onSample(ptsUs: Long, bytes: Int, keyFrame: Boolean): Int? {
    if (bytes <= 0) return null
    totalBytes += bytes
    if (firstUs < 0) firstUs = ptsUs
    lastUs = max(lastUs, ptsUs)
    if (winStartUs < 0) {
      winStartUs = ptsUs
      winBytes = bytes.toLong()
      return null
    }
    val span = ptsUs - winStartUs
    val closes = if (keyFrame) span >= windowUs / 2 else span >= 2 * windowUs
    if (!closes) {
      winBytes += bytes
      return null
    }
    // Window [winStartUs, ptsUs) is complete; this sample opens the next one.
    val measured = winBytes * 8 * 1_000_000.0 / span
    lastWindowBps = measured
    winStartUs = ptsUs
    winBytes = bytes.toLong()
    if (measured <= 0.0) return null
    val ratio = targetBps / measured
    if (abs(ratio - 1.0) < DEAD_BAND) return null
    val factor = (if (adjustments == 0) ratio else sqrt(ratio)).coerceIn(MIN_STEP, MAX_STEP)
    val next = (requestedBps * factor).toInt().coerceIn(minBps, targetBps)
    if (abs(next - requestedBps) < requestedBps * MIN_CHANGE) return null
    requestedBps = next
    adjustments++
    return next
  }

  /** Average video bit rate so far; [frameUs] covers the last sample's own duration. */
  fun averageBps(frameUs: Long): Double {
    if (firstUs < 0) return 0.0
    val span = lastUs - firstUs + frameUs
    return if (span <= 0) 0.0 else totalBytes * 8 * 1_000_000.0 / span
  }

  private companion object {
    /** Within ± 5 % of the target: leave the encoder alone. */
    const val DEAD_BAND = 0.05
    /** Largest correction per window (the encoder's own rate control lags behind a change). */
    const val MIN_STEP = 0.5
    const val MAX_STEP = 1.25
    /** Smaller changes than this are not worth a setParameters call. */
    const val MIN_CHANGE = 0.03
  }
}
