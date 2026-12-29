package com.mandaglobalvn.warblebox.dsp

/** JNI surface of cpp/engine.h (android/src/main/cpp/jni.cpp). */
object WarbleNative {
  init { System.loadLibrary("warbledsp") }

  fun interface ProgressListener { fun onProgress(fraction: Double) }

  /** [frames, rate, err] */
  external fun outputFrames(src: String, effects: Array<String>, params: FloatArray, ambience: String, level: Float): LongArray
  /** [handle, err] */
  external fun playerOpen(src: String, effects: Array<String>, params: FloatArray, ambience: String, level: Float, startFrame: Long, cache: String): LongArray
  external fun playerRate(h: Long): Int
  external fun playerTotal(h: Long): Long
  external fun playerPosition(h: Long): Long
  external fun playerRendered(h: Long): Long
  external fun playerError(h: Long): Int
  external fun playerFirstChunkMs(h: Long): Double
  /** frames copied, 0 = not rendered yet, -1 = end, -2 = error */
  external fun playerPull(h: Long, out: ShortArray, n: Int): Int
  external fun playerWait(h: Long, ms: Int)
  external fun playerSeek(h: Long, frame: Long)
  external fun playerClose(h: Long)
  /** [err, frames, rate] */
  external fun renderWav(src: String, effects: Array<String>, params: FloatArray, ambience: String, level: Float, out: String, listener: ProgressListener?): LongArray
  external fun cancelRenders()
  external fun peaks(src: String, buckets: Int, errOut: IntArray): FloatArray?
  external fun defaultEcho(effect: String): Float

  fun outputFrames(src: String, s: NativeSettings) = outputFrames(src, s.effects, s.params, s.ambience, s.level)
  fun playerOpen(src: String, s: NativeSettings, startFrame: Long, cache: String) =
    playerOpen(src, s.effects, s.params, s.ambience, s.level, startFrame, cache)
  fun renderWav(src: String, s: NativeSettings, out: String, listener: ProgressListener?) =
    renderWav(src, s.effects, s.params, s.ambience, s.level, out, listener)
}
