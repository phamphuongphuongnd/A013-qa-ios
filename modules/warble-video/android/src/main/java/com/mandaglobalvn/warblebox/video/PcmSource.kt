package com.mandaglobalvn.warblebox.video

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import com.mandaglobalvn.warblebox.video.core.WavFormat
import com.mandaglobalvn.warblebox.video.core.WavInfo
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

/** Interleaved 16-bit PCM from the clip's audio file, read front to back (opened twice: envelope pass, then encode). */
interface PcmSource : Closeable {
  val sampleRate: Int
  val channels: Int
  /** Best known duration before reading (WAV: exact; M4A: container value, may be 0). */
  val durationUs: Long

  /** Fills [dst] from 0; returns the number of shorts (a multiple of [channels]), or −1 at the end. */
  fun read(dst: ShortArray): Int

  companion object {
    fun open(file: File): PcmSource {
      if (!file.isFile) throw IOException("No audio file at ${file.path}")
      val isWav = RandomAccessFile(file, "r").use { WavFormat.isWav(it) }
      return if (isWav) WavSource(file) else DecodedSource(file)
    }
  }
}

/** WAV read straight from disk (the originals and DSP renders): no codec. */
class WavSource(file: File) : PcmSource {
  private val raf = RandomAccessFile(file, "r")
  private val info: WavInfo = try { WavFormat.parse(raf) } catch (e: Throwable) { raf.close(); throw e }
  private var left = info.dataBytes
  private var bytes = ByteArray(0)

  init {
    raf.seek(info.dataOffset)
  }

  override val sampleRate get() = info.sampleRate
  override val channels get() = info.channels
  override val durationUs get() = info.durationUs

  override fun read(dst: ShortArray): Int {
    if (left <= 0) return -1
    val frames = minOf((dst.size / info.channels).toLong(), left / info.bytesPerFrame).toInt()
    if (frames <= 0) return -1
    val want = frames * info.bytesPerFrame
    if (bytes.size < want) bytes = ByteArray(want)
    var got = 0
    while (got < want) {
      val r = raf.read(bytes, got, want - got)
      if (r < 0) break
      got += r
    }
    val whole = got / info.bytesPerFrame
    if (whole == 0) { left = 0; return -1 }
    left -= (whole * info.bytesPerFrame).toLong()
    val n = whole * info.channels
    WavFormat.toShorts(bytes, n, info, dst)
    return n
  }

  override fun close() = raf.close()
}

/** M4A (or any audio the platform decodes) through MediaExtractor + MediaCodec, 16-bit output. */
class DecodedSource(file: File) : PcmSource {
  private val extractor = MediaExtractor()
  private val codec: MediaCodec
  private val info = MediaCodec.BufferInfo()
  private var inputDone = false
  private var outputDone = false
  private var pending = ShortArray(0)
  private var pendingPos = 0
  private var pendingLen = 0
  override var sampleRate: Int
    private set
  override var channels: Int
    private set
  override val durationUs: Long

  init {
    try {
      extractor.setDataSource(file.absolutePath)
      val track = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      } ?: throw IOException("No audio track in ${file.name}")
      extractor.selectTrack(track)
      val format = extractor.getTrackFormat(track)
      sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
      channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      durationUs = if (format.containsKey(MediaFormat.KEY_DURATION)) format.getLong(MediaFormat.KEY_DURATION) else 0L
      codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
      codec.configure(format, null, null, 0)
      codec.start()
    } catch (e: Throwable) {
      extractor.release()
      throw if (e is IOException) e else IOException("Cannot decode ${file.name}: ${e.message}", e)
    }
  }

  override fun read(dst: ShortArray): Int {
    while (pendingPos >= pendingLen) {
      if (outputDone) return -1
      step()
    }
    // Whole sample frames only.
    val n = minOf(dst.size - dst.size % channels, pendingLen - pendingPos)
    System.arraycopy(pending, pendingPos, dst, 0, n)
    pendingPos += n
    return n
  }

  private fun step() {
    if (!inputDone) {
      val idx = codec.dequeueInputBuffer(5_000)
      if (idx >= 0) {
        val buf = codec.getInputBuffer(idx)!!
        val size = extractor.readSampleData(buf, 0)
        if (size < 0) {
          codec.queueInputBuffer(idx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
          inputDone = true
        } else {
          codec.queueInputBuffer(idx, 0, size, extractor.sampleTime, 0)
          extractor.advance()
        }
      }
    }
    val idx = codec.dequeueOutputBuffer(info, 5_000)
    when {
      idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
        val f = codec.outputFormat
        sampleRate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      }
      idx >= 0 -> {
        if (info.size > 0) {
          val buf = codec.getOutputBuffer(idx)!!
          buf.position(info.offset)
          buf.limit(info.offset + info.size)
          val sb = buf.order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer()
          val n = sb.remaining()
          if (pending.size < n) pending = ShortArray(n)
          sb.get(pending, 0, n)
          pendingPos = 0
          pendingLen = n
        }
        codec.releaseOutputBuffer(idx, false)
        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
      }
    }
  }

  override fun close() {
    try { codec.stop() } catch (_: Throwable) {}
    try { codec.release() } catch (_: Throwable) {}
    extractor.release()
  }
}
