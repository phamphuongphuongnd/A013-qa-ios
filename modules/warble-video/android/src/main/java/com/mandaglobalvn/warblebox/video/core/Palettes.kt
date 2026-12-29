package com.mandaglobalvn.warblebox.video.core

/**
 * The 6 video palettes (product.md §3.7). Colours come from the mockup code (design/DOI-CHIEU.md, "bảng màu video"):
 * `vart()` paints the frame with [0], the wave / voice pill / progress with [1], the title + watermark with [2], and
 * the text inside the pill with [0] — so the order really is [background, wave, text].
 */
data class Palette(val background: Int, val wave: Int, val text: Int)

object Palettes {
  private fun rgb(hex: Int): Int = (0xFF shl 24) or hex

  val ALL: Map<String, Palette> = linkedMapOf(
    "sunset" to Palette(rgb(0xF2603A), rgb(0xFFE7C2), rgb(0x3A1208)),
    "ocean" to Palette(rgb(0x0C4A63), rgb(0xBFEEE4), rgb(0xFFFFFF)),
    "neon" to Palette(rgb(0x0F1012), rgb(0xC9FF3B), rgb(0xFFFFFF)),
    "mono" to Palette(rgb(0xF3F0EA), rgb(0x1D1916), rgb(0x1D1916)),
    "candy" to Palette(rgb(0xFFD0E2), rgb(0xC81F62), rgb(0x4A0B25)),
    "forest" to Palette(rgb(0x1E3A2B), rgb(0xF2C14E), rgb(0xFDF6E3)),
  )

  fun of(name: String): Palette = ALL[name] ?: throw IllegalArgumentException("Unknown palette '$name'")

  /** `color` with alpha 0…1 (ARGB int). */
  fun withAlpha(color: Int, alpha: Float): Int =
    ((alpha.coerceIn(0f, 1f) * 255f + 0.5f).toInt() shl 24) or (color and 0x00FFFFFF)

  /** `fg` drawn at `alpha` over the opaque `bg` (what the eye sees), opaque ARGB. */
  fun blend(bg: Int, fg: Int, alpha: Float): Int {
    val a = alpha.coerceIn(0f, 1f)
    fun ch(shift: Int): Int {
      val b = (bg shr shift) and 0xFF
      val f = (fg shr shift) and 0xFF
      return ((b + (f - b) * a) + 0.5f).toInt().coerceIn(0, 255)
    }
    return (0xFF shl 24) or (ch(16) shl 16) or (ch(8) shl 8) or ch(0)
  }
}

enum class WaveStyle { BARS, LINE, CIRCLE, BLOB;
  companion object {
    fun of(name: String): WaveStyle = when (name) {
      "bars" -> BARS
      "line" -> LINE
      "circle" -> CIRCLE
      "blob" -> BLOB
      else -> throw IllegalArgumentException("Unknown style '$name'")
    }
  }
}
