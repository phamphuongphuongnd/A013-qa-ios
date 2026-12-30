package com.mandaglobalvn.warblebox.video.core

/** Free-space rule for a video render (product.md §3.5: out of space → the storage dialog, never a broken file). */
object Space {
  /**
   * Target video bit rate. CBR where the encoder has it (flat colours + moving shapes look clean at 1.5 Mbps and the size
   * is predictable: 10:00 ≈ 122 MB); otherwise VBR at VBR_BPS — the A13's VBR ran ~30 % over its 2 Mbps target
   * (10:00 = 194 MB, 2026-12-29), so the VBR target sits lower. Its CBR missed too (1.5 Mbit/s asked, ≈ 2.5 written,
   * B-601): [BitrateGovernor] corrects the request while encoding so the file lands near VIDEO_BPS on every encoder.
   */
  const val VIDEO_BPS = 1_500_000
  const val VBR_BPS = 1_200_000
  const val AUDIO_BPS = 128_000
  /** Kept free after the render (same reserve as recording stops at, types.ts STOP_RECORDING_FREE_BYTES). */
  const val RESERVE_BYTES = 20L * 1024 * 1024

  /** Upper estimate of the MP4 size: target bit rates + 15 % + 1 MB (the encoder's VBR on flat colours stays far below). */
  fun estimateBytes(durationUs: Long): Long =
    (durationUs.toDouble() * (VIDEO_BPS + AUDIO_BPS) / 8_000_000.0 * 1.15).toLong() + 1024 * 1024

  fun hasRoom(freeBytes: Long, durationUs: Long): Boolean = freeBytes >= estimateBytes(durationUs) + RESERVE_BYTES

  /** A write failure that means the disk is full (ENOSPC text, or almost nothing left). */
  fun looksLikeNoSpace(message: String?, freeBytes: Long): Boolean =
    freeBytes < 2L * 1024 * 1024 || (message ?: "").let { it.contains("ENOSPC") || it.contains("No space", ignoreCase = true) }
}

/** Progress events: at most one per [step] of change, plus the last one (≤ 200 events for a whole render). */
class ProgressGate(private val step: Double = 0.005) {
  private var last = -1.0

  fun pass(fraction: Double): Boolean {
    val f = fraction.coerceIn(0.0, 1.0)
    if (f >= 1.0 && last < 1.0 || f - last >= step) {
      last = f
      return true
    }
    return false
  }
}
