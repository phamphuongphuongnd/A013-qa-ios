package com.mandaglobalvn.warblebox.audioio

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.nio.ByteOrder

/**
 * WAV (mono or stereo PCM 16-bit) → M4A, AAC-LC mono 128 kbps at the WAV's own rate (44.1 kHz for every file the app
 * makes; product.md §3.4). The encode loop is the one measured in spike/REPORT-dsp.md "Xuất M4A": output drained without
 * blocking (10 s clip 1.3 s on the A13 instead of 5.3 s with a 10 ms wait per turn). Written to `.part`, renamed when done.
 */
object AacEncoder {
    const val BITRATE = 128_000

    fun encode(wav: File, out: File, isCancelled: () -> Boolean = { false }): Long {
        val reader = WavReader(wav)
        val rate = reader.info.rate
        out.parentFile?.mkdirs()
        val part = File(out.path + ".part")
        part.delete()
        val fmt = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, rate, 1).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, BITRATE)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)
        }
        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
        var muxer: MediaMuxer? = null
        var muxStarted = false
        var ok = false
        try {
            codec.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()
            val mx = MediaMuxer(part.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4).also { muxer = it }
            var track = -1
            val info = MediaCodec.BufferInfo()
            val chunk = FloatArray(4096)
            val pcm = ShortArray(8192)
            var pending = 0; var pendingAt = 0
            var frames = 0L
            var inputDone = false; var outputDone = false
            fun drainOne(waitUs: Long): Boolean {
                val ox = codec.dequeueOutputBuffer(info, waitUs)
                when {
                    ox == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> { track = mx.addTrack(codec.outputFormat); mx.start(); muxStarted = true; return true }
                    ox >= 0 -> {
                        val ob = codec.getOutputBuffer(ox)!!
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
                        if (info.size > 0 && track >= 0) { ob.position(info.offset); ob.limit(info.offset + info.size); mx.writeSampleData(track, ob, info) }
                        codec.releaseOutputBuffer(ox, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
                        return true
                    }
                }
                return false
            }
            while (!outputDone) {
                if (isCancelled()) throw EngineException("cancelled")
                var progressed = false
                if (!inputDone) {
                    val ix = codec.dequeueInputBuffer(0)
                    if (ix >= 0) {
                        progressed = true
                        val buf = codec.getInputBuffer(ix)!!
                        buf.clear()
                        if (pending == 0) { pending = reader.read(chunk); pendingAt = 0 }
                        if (pending == 0) {
                            codec.queueInputBuffer(ix, 0, 0, frames * 1_000_000L / rate, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            val n = minOf(pending, buf.remaining() / 2)
                            for (i in 0 until n) pcm[i] = (chunk[pendingAt + i].coerceIn(-1f, 1f) * 32767f).toInt().toShort()
                            buf.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(pcm, 0, n)
                            codec.queueInputBuffer(ix, 0, n * 2, frames * 1_000_000L / rate, 0)
                            frames += n; pending -= n; pendingAt += n
                        }
                    }
                }
                while (!outputDone && drainOne(0)) progressed = true
                if (!progressed && !outputDone) drainOne(2_000) // nothing ready: wait briefly for the encoder
            }
            ok = true
        } finally {
            runCatching { codec.stop() }; codec.release()
            runCatching { if (muxStarted) muxer?.stop() }
            runCatching { muxer?.release() }
            reader.close()
            if (!ok) part.delete()
        }
        if (out.exists()) out.delete()
        if (!part.renameTo(out)) { part.delete(); throw EngineException("io", "rename failed") }
        return out.length()
    }
}
