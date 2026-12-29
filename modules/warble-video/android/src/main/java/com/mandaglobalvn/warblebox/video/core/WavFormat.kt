package com.mandaglobalvn.warblebox.video.core

import java.io.IOException
import java.io.RandomAccessFile

/** What a RIFF/WAVE header says (PCM 8/16/24/32-bit int or 32-bit float, plain or WAVE_FORMAT_EXTENSIBLE). */
data class WavInfo(
  val channels: Int,
  val sampleRate: Int,
  val bitsPerSample: Int,
  val isFloat: Boolean,
  val dataOffset: Long,
  val dataBytes: Long,
) {
  val bytesPerFrame: Int get() = channels * (bitsPerSample / 8)
  val sampleFrames: Long get() = dataBytes / bytesPerFrame
  val durationUs: Long get() = sampleFrames * 1_000_000L / sampleRate
}

object WavFormat {
  class NotWav(message: String) : IOException(message)

  private fun RandomAccessFile.le16(): Int {
    val a = read(); val b = read()
    if (b < 0) throw NotWav("truncated header")
    return a or (b shl 8)
  }

  private fun RandomAccessFile.le32(): Long {
    val a = read().toLong(); val b = read().toLong(); val c = read().toLong(); val d = read().toLong()
    if (d < 0) throw NotWav("truncated header")
    return a or (b shl 8) or (c shl 16) or (d shl 24)
  }

  private fun RandomAccessFile.tag(): String {
    val b = ByteArray(4)
    if (read(b) != 4) throw NotWav("truncated header")
    return String(b, Charsets.US_ASCII)
  }

  /** True when the file starts with "RIFF....WAVE" (whatever its name). */
  fun isWav(f: RandomAccessFile): Boolean {
    if (f.length() < 12) return false
    f.seek(0)
    val riff = f.tag()
    f.le32()
    return riff == "RIFF" && f.tag() == "WAVE"
  }

  fun parse(f: RandomAccessFile): WavInfo {
    if (!isWav(f)) throw NotWav("not a RIFF/WAVE file")
    var fmt: IntArray? = null // format, channels, rate, bits
    var pos = 12L
    val len = f.length()
    while (pos + 8 <= len) {
      f.seek(pos)
      val id = f.tag()
      val size = f.le32()
      val body = pos + 8
      when (id) {
        "fmt " -> {
          var format = f.le16()
          val channels = f.le16()
          val rate = f.le32().toInt()
          f.le32() // byte rate
          f.le16() // block align
          val bits = f.le16()
          if (format == 0xFFFE && size >= 40) {
            f.le16() // cbSize
            f.le16() // valid bits
            f.le32() // channel mask
            format = f.le16() // sub-format GUID starts with the format code
          }
          fmt = intArrayOf(format, channels, rate, bits)
        }
        "data" -> {
          val ff = fmt ?: throw NotWav("data before fmt")
          val (format, channels, rate, bits) = ff.toList()
          val isFloat = format == 3
          if (!(format == 1 || isFloat)) throw NotWav("unsupported WAV format $format")
          if (isFloat && bits != 32) throw NotWav("unsupported float WAV of $bits bits")
          if (bits !in intArrayOf(8, 16, 24, 32)) throw NotWav("unsupported WAV of $bits bits")
          if (channels < 1 || rate < 1000) throw NotWav("bad WAV header")
          // A file still being written (or cut short) carries 0 / 0xFFFFFFFF or more than is there: trust the file.
          val avail = len - body
          val bytes = if (size == 0L || size > avail) avail else size
          return WavInfo(channels, rate, bits, isFloat, body, bytes - bytes % (channels * (bits / 8)))
        }
      }
      pos = body + size + (size and 1L)
    }
    throw NotWav("no data chunk")
  }

  /** Raw little-endian samples of [info]'s format → 16-bit, [count] samples from [src] into [dst]. */
  fun toShorts(src: ByteArray, count: Int, info: WavInfo, dst: ShortArray) {
    var p = 0
    for (i in 0 until count) {
      dst[i] = when {
        info.isFloat -> {
          val bits = (src[p].toInt() and 0xFF) or ((src[p + 1].toInt() and 0xFF) shl 8) or
            ((src[p + 2].toInt() and 0xFF) shl 16) or (src[p + 3].toInt() shl 24)
          p += 4
          (java.lang.Float.intBitsToFloat(bits).coerceIn(-1f, 1f) * 32767f).toInt().toShort()
        }
        info.bitsPerSample == 16 -> { val v = (src[p].toInt() and 0xFF) or (src[p + 1].toInt() shl 8); p += 2; v.toShort() }
        info.bitsPerSample == 24 -> { val v = (src[p + 1].toInt() and 0xFF) or (src[p + 2].toInt() shl 8); p += 3; v.toShort() }
        info.bitsPerSample == 32 -> { val v = (src[p + 2].toInt() and 0xFF) or (src[p + 3].toInt() shl 8); p += 4; v.toShort() }
        else -> { val v = ((src[p].toInt() and 0xFF) - 128) shl 8; p += 1; v.toShort() }
      }
    }
  }
}
