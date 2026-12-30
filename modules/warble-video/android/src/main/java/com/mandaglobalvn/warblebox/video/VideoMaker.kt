package com.mandaglobalvn.warblebox.video

import android.graphics.Typeface
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Bundle
import android.util.Log
import com.mandaglobalvn.warblebox.video.core.BitrateGovernor
import com.mandaglobalvn.warblebox.video.core.Envelope
import com.mandaglobalvn.warblebox.video.core.EnvelopeBuilder
import com.mandaglobalvn.warblebox.video.core.Layout
import com.mandaglobalvn.warblebox.video.core.LinearResampler
import com.mandaglobalvn.warblebox.video.core.Palette
import com.mandaglobalvn.warblebox.video.core.Space
import com.mandaglobalvn.warblebox.video.core.WaveStyle
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** Cancel / pause shared between the JS thread, the activity lifecycle and the render thread. */
class RenderControl {
  @Volatile var cancelled = false
    private set
  @Volatile var paused = false
    private set
  private val lock = Object()

  fun cancel() = synchronized(lock) { cancelled = true; lock.notifyAll() }
  fun pause() = synchronized(lock) { paused = true }
  fun resume() = synchronized(lock) { paused = false; lock.notifyAll() }

  /** Blocks while paused; throws [VideoMaker.Cancelled] once cancelled. */
  fun checkpoint() {
    synchronized(lock) {
      while (paused && !cancelled) lock.wait(500)
    }
    if (cancelled) throw VideoMaker.Cancelled()
  }
}

data class VideoSpec(
  val audio: File,
  val out: File,
  val style: WaveStyle,
  val palette: Palette,
  val title: String?,
  val voiceLabel: String?,
  val watermark: Boolean,
)

/**
 * Clip audio (WAV / M4A) → MP4: H.264 720 × 1280 30 fps (MediaCodec, Surface input via GL) + AAC-LC 128 kbps,
 * MediaMuxer. Pass 1 reads the audio once for the loudness per frame; pass 2 decodes it again into the AAC encoder,
 * interleaved with the frames. The MP4 grows in [tmpDir] and is moved to the output only when complete, so a cancel,
 * error or killed process never leaves a broken video next to the clip.
 */
class VideoMaker(
  private val spec: VideoSpec,
  private val tmpDir: File,
  private val bold: Typeface,
  private val semiBold: Typeface,
  private val control: RenderControl,
  private val onProgress: (Double) -> Unit,
) {
  class Cancelled : Exception("cancelled")
  class NoSpace(message: String) : IOException(message)

  data class Result(val bytes: Long, val durationMs: Long, val frames: Int, val renderMs: Long, val rotated: Boolean)

  private var videoEnc: MediaCodec? = null
  /** Holds the video near Space.VIDEO_BPS when the encoder misses its configured rate (B-601). */
  private var governor: BitrateGovernor? = null
  private var videoSetup = ""
  private var audioEnc: MediaCodec? = null
  private var muxer: MediaMuxer? = null
  private var muxStarted = false
  private var gl: GlFrame? = null
  private var renderer: FrameRenderer? = null
  private var source: PcmSource? = null
  private var videoTrack = -1
  private var audioTrack = -1
  private val pendingSamples = ArrayList<Triple<Boolean, ByteArray, MediaCodec.BufferInfo>>()
  /**
   * AAC encoders put priming samples in front (MDCT overlap: ≥ 1 frame of 1024 on every AAC-LC encoder; the A13's
   * measured ~2 frames) and MediaMuxer writes no edit list, so players start the sound late. The first encoded frame
   * is only priming: drop it and move the rest 1024 samples earlier — never early, ≤ 1 frame late at worst.
   */
  private var primingUs = 0L
  private var primingDropped = false

  fun run(): Result {
    val t0 = System.currentTimeMillis()
    tmpDir.deleteRecursively()
    if (!tmpDir.mkdirs() && !tmpDir.isDirectory) throw IOException("Cannot create ${tmpDir.path}")
    val tmp = File(tmpDir, "render.mp4")
    var ok = false
    try {
      // ── Pass 1: loudness per frame ────────────────────────────────────────
      val (rms, durationUs, rate, channels) = envelope()
      val levels = Envelope.levels(rms)
      val frames = max(1, ceil(durationUs * Layout.FPS / 1_000_000.0).toInt())
      if (!Space.hasRoom(tmpDir.usableSpace, durationUs)) throw NoSpace("Not enough space for the video")

      // ── Encoders + muxer ─────────────────────────────────────────────────
      val (rotated, viewW, viewH) = openVideo()
      val outCh = min(channels, 2)
      val aacRate = LinearResampler.aacRateFor(rate)
      openAudio(aacRate, outCh)
      primingUs = AAC_FRAME * 1_000_000L / aacRate
      val m = MediaMuxer(tmp.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      if (rotated) m.setOrientationHint(90)
      muxer = m

      val r = FrameRenderer(spec.style, spec.palette, spec.title, spec.voiceLabel, spec.watermark, bold, semiBold)
      renderer = r
      gl!!.uploadFull(r.base)

      val audio = AudioFeeder(PcmSource.open(spec.audio).also { source = it }, aacRate, outCh)

      // ── Pass 2: frames + audio, interleaved ──────────────────────────────
      for (i in 0 until frames) {
        control.checkpoint()
        audio.feedUntil((i + 1) * 1_000_000L / Layout.FPS)
        r.drawWave(levels, i)
        gl!!.uploadStrip(r.wave, Layout.WAVE_TOP)
        r.drawBar((i + 1).toFloat() / frames)
        gl!!.uploadStrip(r.bar, Layout.BAR_TOP)
        drainVideo(false)
        gl!!.present(i * 1_000_000_000L / Layout.FPS, viewW, viewH)
        drainAudio(false)
        onProgress(PASS1_SHARE + (1.0 - PASS1_SHARE - 0.01) * (i + 1) / frames)
      }
      control.checkpoint()
      audio.feedUntil(Long.MAX_VALUE)
      videoEnc!!.signalEndOfInputStream()
      drainVideo(true)
      drainAudio(true)
      if (!muxStarted) throw IOException("Encoders produced no output")
      m.stop()
      muxStarted = false
      releaseAll()
      if (tmp.length() <= 0) throw IOException("Empty video")
      governor?.let {
        Log.i(TAG, "bitrate $videoSetup target=${it.targetBps} final=${it.requestedBps} adjustments=${it.adjustments} " +
          "video=${it.averageBps(1_000_000L / Layout.FPS).toLong()} bps file=${tmp.length()} B")
      }

      spec.out.parentFile?.mkdirs()
      spec.out.delete()
      if (!tmp.renameTo(spec.out)) {
        tmp.copyTo(spec.out, overwrite = true)
        tmp.delete()
      }
      ok = true
      onProgress(1.0)
      return Result(spec.out.length(), durationUs / 1000, frames, System.currentTimeMillis() - t0, rotated)
    } catch (e: Cancelled) {
      throw e
    } catch (e: NoSpace) {
      throw e
    } catch (e: Throwable) {
      if (control.cancelled) throw Cancelled()
      if (Space.looksLikeNoSpace(e.message, tmpDir.usableSpace)) throw NoSpace(e.message ?: "no space")
      throw if (e is IOException) e else IOException(e.message ?: e.javaClass.simpleName, e)
    } finally {
      releaseAll()
      if (!ok) {
        tmp.delete()
        if (spec.out.exists() && spec.out.length() == 0L) spec.out.delete()
      }
      tmpDir.deleteRecursively()
    }
  }

  private data class Env(val rms: FloatArray, val durationUs: Long, val rate: Int, val channels: Int)

  private fun envelope(): Env {
    PcmSource.open(spec.audio).use { src ->
      val buf = ShortArray(8192)
      var builder: EnvelopeBuilder? = null
      var rate = 0
      var channels = 0
      val known = src.durationUs
      while (true) {
        control.checkpoint()
        val n = src.read(buf)
        if (n < 0) break
        if (n == 0) continue
        val b = builder ?: EnvelopeBuilder(src.sampleRate, src.channels, Layout.FPS).also {
          builder = it
          rate = src.sampleRate
          channels = src.channels
        }
        b.add(buf, n)
        if (known > 0) onProgress(PASS1_SHARE * min(1.0, b.sampleFrames * 1_000_000.0 / rate / known))
      }
      val b = builder ?: throw IOException("No audio samples")
      val frames = b.sampleFrames
      if (frames <= 0) throw IOException("No audio samples")
      return Env(b.finish(), frames * 1_000_000L / rate, rate, channels)
    }
  }

  private data class VideoOpen(val rotated: Boolean, val w: Int, val h: Int)

  private fun openVideo(): VideoOpen {
    val enc = MediaCodec.createEncoderByType(VIDEO_MIME)
    videoEnc = enc
    val caps = enc.codecInfo.getCapabilitiesForType(VIDEO_MIME)
    val vc = caps.videoCapabilities
    val rotated = vc != null && !vc.isSizeSupported(Layout.W, Layout.H) && vc.isSizeSupported(Layout.H, Layout.W)
    val w = if (rotated) Layout.H else Layout.W
    val h = if (rotated) Layout.W else Layout.H
    val format = MediaFormat.createVideoFormat(VIDEO_MIME, w, h).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_FRAME_RATE, Layout.FPS)
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
    }
    val ec = caps.encoderCapabilities
    val mode = when {
      ec?.isBitrateModeSupported(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR) == true -> MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR
      ec?.isBitrateModeSupported(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR) == true -> MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR
      else -> -1
    }
    val startBps = if (mode == MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR) Space.VIDEO_BPS else Space.VBR_BPS
    if (mode >= 0) format.setInteger(MediaFormat.KEY_BITRATE_MODE, mode)
    format.setInteger(MediaFormat.KEY_BIT_RATE, startBps)
    governor = BitrateGovernor(Space.VIDEO_BPS, startBps)
    videoSetup = "${enc.codecInfo.name} mode=${MODE_NAMES[mode] ?: "default"} start=$startBps range=${vc?.bitrateRange}"
    enc.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    val surface = enc.createInputSurface()
    enc.start()
    gl = GlFrame(surface, Layout.W, Layout.H, rotated)
    return VideoOpen(rotated, w, h)
  }

  private fun openAudio(rate: Int, channels: Int) {
    val format = MediaFormat.createAudioFormat(AUDIO_MIME, rate, channels).apply {
      setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
      setInteger(MediaFormat.KEY_BIT_RATE, Space.AUDIO_BPS)
      setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16 * 1024)
    }
    val enc = MediaCodec.createEncoderByType(AUDIO_MIME)
    audioEnc = enc
    enc.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    enc.start()
  }

  /** Pass-2 PCM into the AAC encoder, timestamps from the sample count (at the encoder rate). */
  private inner class AudioFeeder(private val src: PcmSource, private val outRate: Int, private val outCh: Int) {
    private val raw = ShortArray(8192)
    private var buf = ShortArray(0)
    private var pos = 0
    private var len = 0
    private var resampler: LinearResampler? = null
    private var resamplerRate = 0
    private var framesQueued = 0L
    private var srcDone = false
    var inputDone = false
      private set

    private fun ptsUs(): Long = framesQueued * 1_000_000L / outRate

    /** Next PCM chunk at outRate / outCh into buf; false at the end. */
    private fun refill(): Boolean {
      while (!srcDone) {
        val n = src.read(raw)
        if (n < 0) { srcDone = true; break }
        if (n == 0) continue
        val ch = src.channels
        var data: ShortArray
        var count: Int
        if (ch == outCh) {
          data = raw; count = n
        } else {
          // More than 2 channels → keep the first two; mono stays mono (outCh = min(ch, 2)).
          val frames = n / ch
          data = ShortArray(frames * outCh)
          for (f in 0 until frames) for (c in 0 until outCh) data[f * outCh + c] = raw[f * ch + c]
          count = frames * outCh
        }
        if (src.sampleRate != outRate) {
          if (resampler == null || resamplerRate != src.sampleRate) {
            resampler = LinearResampler(src.sampleRate, outRate, outCh)
            resamplerRate = src.sampleRate
          }
          data = resampler!!.process(data, count)
          count = data.size
        }
        if (count == 0) continue
        if (data === raw) {
          if (buf.size < count) buf = ShortArray(count)
          System.arraycopy(raw, 0, buf, 0, count)
        } else {
          buf = data
        }
        pos = 0
        len = count
        return true
      }
      return false
    }

    fun feedUntil(untilUs: Long) {
      val enc = audioEnc!!
      while (!inputDone && ptsUs() < untilUs) {
        val idx = enc.dequeueInputBuffer(2_000)
        if (idx < 0) { drainAudio(false); continue }
        val ib = enc.getInputBuffer(idx)!!
        ib.clear()
        if (pos >= len && !refill()) {
          enc.queueInputBuffer(idx, 0, 0, ptsUs(), MediaCodec.BUFFER_FLAG_END_OF_STREAM)
          inputDone = true
          break
        }
        val capShorts = (ib.capacity() / 2) / outCh * outCh
        val n = min(capShorts, len - pos)
        ib.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(buf, pos, n)
        val pts = ptsUs()
        pos += n
        framesQueued += n / outCh
        enc.queueInputBuffer(idx, 0, n * 2, pts, 0)
      }
    }
  }

  private val vInfo = MediaCodec.BufferInfo()
  private val aInfo = MediaCodec.BufferInfo()
  private var videoDone = false
  private var audioDone = false

  private fun drainVideo(end: Boolean) {
    if (videoDone) return
    drain(videoEnc!!, vInfo, true, end)
  }

  private fun drainAudio(end: Boolean) {
    if (audioDone) return
    drain(audioEnc!!, aInfo, false, end)
  }

  private fun drain(enc: MediaCodec, info: MediaCodec.BufferInfo, isVideo: Boolean, end: Boolean) {
    val deadline = System.currentTimeMillis() + 10_000
    while (true) {
      val idx = enc.dequeueOutputBuffer(info, if (end) 10_000 else 0)
      when {
        idx == MediaCodec.INFO_TRY_AGAIN_LATER -> {
          if (!end) return
          if (System.currentTimeMillis() > deadline) throw IOException("Encoder did not finish (${if (isVideo) "video" else "audio"})")
        }
        idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> addTrack(isVideo, enc.outputFormat)
        idx >= 0 -> {
          val ob = enc.getOutputBuffer(idx)!!
          if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
          if (!isVideo && info.size > 0) {
            if (!primingDropped) {
              primingDropped = true
              info.size = 0
            } else {
              info.presentationTimeUs = max(0L, info.presentationTimeUs - primingUs)
            }
          }
          if (isVideo && info.size > 0) governor?.onSample(info.presentationTimeUs, info.size, info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0)?.let { setVideoBitrate(enc, it) }
          if (info.size > 0) {
            ob.position(info.offset)
            ob.limit(info.offset + info.size)
            write(isVideo, ob, info)
          }
          enc.releaseOutputBuffer(idx, false)
          if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
            if (isVideo) videoDone = true else audioDone = true
            return
          }
        }
      }
    }
  }

  /** Asks the running encoder for a new rate; an encoder that refuses keeps its own (logged with the result). */
  private fun setVideoBitrate(enc: MediaCodec, bps: Int) {
    try {
      enc.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, bps) })
    } catch (e: Throwable) {
      Log.w(TAG, "setParameters bitrate $bps: ${e.message}")
    }
  }

  private fun addTrack(isVideo: Boolean, format: MediaFormat) {
    val m = muxer!!
    if (isVideo) videoTrack = m.addTrack(format) else audioTrack = m.addTrack(format)
    if (videoTrack >= 0 && audioTrack >= 0 && !muxStarted) {
      m.start()
      muxStarted = true
      for ((v, bytes, info) in pendingSamples) {
        m.writeSampleData(if (v) videoTrack else audioTrack, ByteBuffer.wrap(bytes), info)
      }
      pendingSamples.clear()
    }
  }

  private fun write(isVideo: Boolean, data: ByteBuffer, info: MediaCodec.BufferInfo) {
    if (muxStarted) {
      muxer!!.writeSampleData(if (isVideo) videoTrack else audioTrack, data, info)
    } else {
      // A track's format is not known yet: keep the sample until the muxer can start.
      val bytes = ByteArray(info.size)
      data.get(bytes)
      val copy = MediaCodec.BufferInfo().apply { set(0, info.size, info.presentationTimeUs, info.flags) }
      pendingSamples.add(Triple(isVideo, bytes, copy))
    }
  }

  private fun releaseAll() {
    try { gl?.release() } catch (e: Throwable) { Log.w(TAG, "gl release: ${e.message}") }
    gl = null
    try { videoEnc?.stop() } catch (_: Throwable) {}
    try { videoEnc?.release() } catch (_: Throwable) {}
    videoEnc = null
    try { audioEnc?.stop() } catch (_: Throwable) {}
    try { audioEnc?.release() } catch (_: Throwable) {}
    audioEnc = null
    try { if (muxStarted) muxer?.stop() } catch (_: Throwable) {}
    muxStarted = false
    try { muxer?.release() } catch (_: Throwable) {}
    muxer = null
    try { source?.close() } catch (_: Throwable) {}
    source = null
    renderer?.release()
    renderer = null
  }

  private companion object {
    const val TAG = "WarbleVideo"
    const val VIDEO_MIME = MediaFormat.MIMETYPE_VIDEO_AVC
    const val AUDIO_MIME = MediaFormat.MIMETYPE_AUDIO_AAC
    /** Share of the progress bar for pass 1 (reading the loudness). */
    const val PASS1_SHARE = 0.05
    /** Samples per AAC-LC access unit. */
    const val AAC_FRAME = 1024L
    val MODE_NAMES = mapOf(
      MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CQ to "CQ",
      MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR to "VBR",
      MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR to "CBR",
    )
  }
}
