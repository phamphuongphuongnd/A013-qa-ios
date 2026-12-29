package com.mandaglobalvn.warblebox.dsp

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Build
import android.os.Process
import android.util.Log
import java.io.File
import java.util.concurrent.atomic.AtomicLong

class DspException(val code: String, message: String) : Exception(message)

/**
 * Studio preview (product.md §3.4): the native player renders in chunks on its own thread, this plays what is ready through
 * an AudioTrack (streaming, non-blocking writes) from a playback thread. One preview at a time; start() replaces it.
 * Not tied to Expo, so the instrumented test drives it directly.
 */
class PreviewPlayer(private val cacheDir: File, private val events: Events) {
  interface Events {
    fun progress(positionMs: Double, renderedMs: Double, durationMs: Double)
    fun ended()
    fun error(code: String)
  }

  private var session: Session? = null
  private var counter = 0

  /** Milliseconds from start() to the first samples handed to the AudioTrack, last preview (−1 before). */
  @Volatile var lastFirstAudioMs = -1.0
    private set
  @Volatile var lastFirstChunkMs = -1.0
    private set

  /** Returns the output length in ms. Throws DspException. */
  @Synchronized
  fun start(src: String, settings: NativeSettings, fromMs: Double): Double {
    val t0 = System.nanoTime()
    stopLocked()
    cacheDir.mkdirs()
    val cache = File(cacheDir, "preview-${++counter}.pcm")
    // fromMs is a position in the output: the player maps it into the input.
    val probe = WarbleNative.outputFrames(src, settings)
    if (probe[2] != 0L) throw DspException(DspLogic.errorCode(probe[2].toInt()), "open $src")
    val rate = probe[1].toInt()
    val start = DspLogic.msToFrames(fromMs, rate).coerceAtMost(probe[0])
    val r = WarbleNative.playerOpen(src, settings, start, cache.absolutePath)
    if (r[1] != 0L || r[0] == 0L) throw DspException(DspLogic.errorCode(r[1].toInt()), "open $src")
    val s = Session(r[0], WarbleNative.playerRate(r[0]), WarbleNative.playerTotal(r[0]), t0)
    lastFirstAudioMs = -1.0
    lastFirstChunkMs = -1.0
    session = s
    s.begin()
    return DspLogic.framesToMs(s.total, s.rate)
  }

  @Synchronized fun pause() { session?.pause() }
  @Synchronized fun resume() { session?.resume() }
  @Synchronized fun seek(ms: Double) { session?.let { it.seekTo.set(DspLogic.msToFrames(ms, it.rate).coerceAtMost(it.total)) } }
  @Synchronized fun stop() = stopLocked()
  @Synchronized fun isActive() = session != null

  /**
   * The old preview goes quiet at once (pause + flush); joining its thread and releasing its AudioTrack / native player run
   * on a background thread so the next preview's first sound does not wait for them (seen on a loaded emulator: +0.5–1 s).
   */
  private fun stopLocked() {
    val old = session ?: return
    session = null
    old.silence()
    Thread({ old.end() }, "warble-preview-end").start()
  }

  private inner class Session(val h: Long, val rate: Int, val total: Long, val t0: Long) : Runnable {
    @Volatile var stopped = false
    @Volatile var paused = false
    val seekTo = AtomicLong(-1)
    private var started = false
    private val track: AudioTrack = buildTrack(rate)
    private val thread = Thread(this, "warble-preview")

    fun begin() = thread.start()

    fun pause() {
      paused = true
      runCatching { track.pause() }
    }

    fun resume() {
      paused = false
      if (started) runCatching { track.play() }
    }

    fun silence() {
      stopped = true
      runCatching { track.pause(); track.flush() }
    }

    fun end() {
      silence()
      thread.join(2000)
      runCatching { track.stop() }
      track.release()
      WarbleNative.playerClose(h)
    }

    private fun head(): Long = track.playbackHeadPosition.toLong() and 0xffffffffL

    override fun run() {
      Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
      val buf = ShortArray(2048)
      var pending = 0
      var off = 0
      var base = WarbleNative.playerPosition(h)
      var written = 0L
      var headBase = 0L
      var ended = false
      var endReported = false
      var lastReport = 0L
      try {
        while (!stopped) {
          val sk = seekTo.getAndSet(-1)
          if (sk >= 0) {
            runCatching { track.pause(); track.flush() }
            WarbleNative.playerSeek(h, sk)
            base = WarbleNative.playerPosition(h)
            written = 0; pending = 0; off = 0
            headBase = head()
            ended = false; endReported = false
            if (started && !paused) track.play()
            report(base, written, headBase, force = true)
          }
          if (paused) {
            report(base, written, headBase)
            Thread.sleep(30)
            continue
          }
          if (pending == 0 && !ended) {
            when (val k = WarbleNative.playerPull(h, buf, buf.size)) {
              -1 -> ended = true
              -2 -> {
                events.error(DspLogic.errorCode(WarbleNative.playerError(h)))
                return
              }
              0 -> WarbleNative.playerWait(h, 20)
              else -> { pending = k; off = 0 }
            }
          }
          if (pending > 0) {
            val w = track.write(buf, off, pending, AudioTrack.WRITE_NON_BLOCKING)
            if (w < 0) {
              events.error("io")
              return
            }
            if (w > 0) {
              off += w; pending -= w; written += w
              if (!started) {
                started = true
                track.play()
                lastFirstAudioMs = (System.nanoTime() - t0) / 1e6
                lastFirstChunkMs = WarbleNative.playerFirstChunkMs(h)
                Log.i(TAG, "first audio %.1f ms (first chunk %.1f ms), %d frames total".format(lastFirstAudioMs, lastFirstChunkMs, total))
              }
            } else {
              Thread.sleep(5)
            }
          }
          if (ended && pending == 0) {
            if (!endReported && head() - headBase >= written) {
              report(base, written, headBase, force = true)
              endReported = true
              events.ended()
            }
            Thread.sleep(if (endReported) 30 else 10)
          }
          val now = System.nanoTime()
          if (now - lastReport > 100_000_000L) {
            lastReport = now
            report(base, written, headBase)
          }
        }
      } catch (_: InterruptedException) {
      } catch (e: Exception) {
        Log.w(TAG, "preview failed", e)
        if (!stopped) events.error("io")
      }
    }

    private var lastPos = -1L
    private fun report(base: Long, written: Long, headBase: Long, force: Boolean = false) {
      val pos = DspLogic.playedFrames(base, written, head(), headBase)
      if (!force && pos == lastPos && paused) return
      lastPos = pos
      events.progress(
        DspLogic.framesToMs(pos, rate),
        DspLogic.framesToMs(WarbleNative.playerRendered(h), rate),
        DspLogic.framesToMs(total, rate),
      )
    }
  }

  private fun buildTrack(rate: Int): AudioTrack {
    val min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val bytes = maxOf(min, rate / 10 * 2) // ~100 ms
    val b = AudioTrack.Builder()
      .setAudioAttributes(
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build(),
      )
      .setAudioFormat(
        AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
      )
      .setBufferSizeInBytes(bytes)
      .setTransferMode(AudioTrack.MODE_STREAM)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) b.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
    return b.build()
  }

  companion object {
    const val TAG = "WarbleDsp"
  }
}
