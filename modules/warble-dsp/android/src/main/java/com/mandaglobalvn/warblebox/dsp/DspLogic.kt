package com.mandaglobalvn.warblebox.dsp

import java.io.File

/** Settings in the shape the JNI takes (see android/src/main/cpp/jni.cpp). Pure Kotlin: unit-tested on the JVM. */
class NativeSettings(val effects: Array<String>, val params: FloatArray, val ambience: String, val level: Float) {
  companion object {
    val ORIGINAL = NativeSettings(emptyArray(), FloatArray(0), "none", 0f)
  }
}

object DspLogic {
  /** engine.h WB_ERR_* → src/engine/types.ts EngineErrorCode. */
  fun errorCode(err: Int): String = when (err) {
    2 -> "corrupt"
    3 -> "no_space"
    4 -> "cancelled"
    else -> "io"
  }

  /**
   * dsp.ts sends VoiceSettings flattened: effects (0–2 ids), params (pitch, speed, echo, volume per layer), ambience, level.
   * Out-of-range sliders are clamped here as well as in the core; a malformed call is a programming error.
   */
  fun settings(effects: List<String>, params: List<Double>, ambience: String?, level: Double): NativeSettings {
    require(effects.size <= 2) { "at most 2 layers" }
    require(params.size == effects.size * 4) { "4 params per layer" }
    val p = FloatArray(params.size)
    for (i in effects.indices) {
      p[4 * i] = params[4 * i].coerceIn(-12.0, 12.0).toFloat()
      p[4 * i + 1] = params[4 * i + 1].coerceIn(0.5, 2.0).toFloat()
      p[4 * i + 2] = params[4 * i + 2].coerceIn(0.0, 1.0).toFloat()
      p[4 * i + 3] = params[4 * i + 3].coerceIn(0.0, 2.0).toFloat()
    }
    return NativeSettings(effects.toTypedArray(), p, ambience ?: "none", level.coerceIn(0.0, 1.0).toFloat())
  }

  fun msToFrames(ms: Double, rate: Int): Long = Math.round(ms.coerceAtLeast(0.0) * rate / 1000.0)
  fun framesToMs(frames: Long, rate: Int): Double = if (rate > 0) frames * 1000.0 / rate else 0.0

  /** Audible position: start of what was written + what the track has played of it (never ahead of what was written). */
  fun playedFrames(base: Long, written: Long, head: Long, headBase: Long): Long =
    base + (head - headBase).coerceIn(0L, written)

  /** RelPath (app document dir, src/db/schema.ts rule) or an absolute path / file:// URI. */
  fun resolvePath(path: String, documentDir: File): String = when {
    path.startsWith("file://") -> java.net.URI(path).path
    path.startsWith("/") -> path
    else -> File(documentDir, path).absolutePath
  }
}
