package com.mandaglobalvn.warblebox.audioio

import android.content.Context
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Import (product.md §3.6): an audio file or the sound track of a video, from a `content://` (document picker, photo
 * picker) or `file://` URI, decoded with MediaExtractor + MediaCodec, mixed down to mono, converted to 44.1 kHz and cut
 * at maxMs, written as WAV 16-bit (via a `.part` file, renamed when complete). Errors: unsupported / no_audio / corrupt /
 * too_short / no_space / cancelled. Logs: codes and numbers only (no names, no URIs).
 */
class Importer(private val context: Context, private val store: PartialStore, private val freeBytes: () -> Long) {
    data class Probe(val durationMs: Long, val hasAudio: Boolean, val name: String)
    data class Result(val durationMs: Long, val truncated: Boolean)

    @Volatile private var cancelled = false

    fun cancel() { cancelled = true }

    fun probe(uriStr: String): Probe {
        val uri = parse(uriStr)
        val ex = MediaExtractor()
        try {
            open(ex, uri)
            val (track, fmt) = audioTrack(ex) ?: throw noAudioOrCorrupt(ex, uri)
            val mime = fmt.getString(MediaFormat.KEY_MIME) ?: throw EngineException("unsupported")
            if (!hasDecoder(mime)) throw EngineException("unsupported", "no decoder")
            val dur = durationMs(fmt, uri)
            if (dur <= 0) throw EngineException("corrupt", "no duration")
            Log.i(TAG, "probe track=$track dur=$dur")
            return Probe(dur, true, displayName(uri))
        } finally {
            ex.release()
        }
    }

    fun import(uriStr: String, outRel: String, maxMs: Long, onProgress: (Double) -> Unit): Result {
        cancelled = false
        val uri = parse(uriStr)
        val out = store.resolve(outRel)
        val ex = MediaExtractor()
        var codec: MediaCodec? = null
        val part = File(out.path + ".part")
        var writer: WavWriter? = null
        try {
            open(ex, uri)
            val (track, fmt) = audioTrack(ex) ?: throw noAudioOrCorrupt(ex, uri)
            val mime = fmt.getString(MediaFormat.KEY_MIME) ?: throw EngineException("unsupported")
            val srcMs = durationMs(fmt, uri)
            val wantMs = if (srcMs > 0) minOf(srcMs, maxMs) else maxMs
            val needBytes = wantMs * OUT_RATE / 1000 * 2 + RecordSession.STOP_FREE_BYTES
            if (freeBytes() < needBytes) throw EngineException("no_space")
            ex.selectTrack(track)
            codec = try { MediaCodec.createDecoderByType(mime) } catch (e: Exception) { throw EngineException("unsupported", "no decoder") }
            codec.configure(fmt, null, null, 0)
            codec.start()
            out.parentFile?.mkdirs()
            writer = WavWriter(part, OUT_RATE)
            val maxFrames = maxMs * OUT_RATE / 1000
            val wantUs = wantMs * 1000
            var rs: Resampler? = null
            var channels = fmt.getIntOr(MediaFormat.KEY_CHANNEL_COUNT, 1)
            var inRate = fmt.getIntOr(MediaFormat.KEY_SAMPLE_RATE, OUT_RATE)
            var encoding = AudioFormat.ENCODING_PCM_16BIT
            var mono = FloatArray(4096)
            val pcm = ShortArray(8192)
            var truncated = false
            var lastProgress = -1.0
            val info = MediaCodec.BufferInfo()
            var inDone = false; var outDone = false
            var full = false
            val sink = { b: FloatArray, n: Int ->
                val w = writer!!
                val left = (maxFrames - w.frames).toInt()
                if (left <= 0) full = true
                val take = minOf(n, maxOf(left, 0))
                var i = 0
                while (i < take) {
                    val k = minOf(pcm.size, take - i)
                    for (j in 0 until k) pcm[j] = (b[i + j].coerceIn(-1f, 1f) * 32767f).toInt().toShort()
                    w.write(pcm, k); i += k
                }
                if (take < n) full = true
            }
            /** One output of the decoder; false when it had none ready. */
            fun takeOutput(waitUs: Long): Boolean {
                val ox = codec.dequeueOutputBuffer(info, waitUs)
                when {
                    ox == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val of = codec.outputFormat
                        channels = of.getIntOr(MediaFormat.KEY_CHANNEL_COUNT, channels)
                        inRate = of.getIntOr(MediaFormat.KEY_SAMPLE_RATE, inRate)
                        encoding = of.getIntOr(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                        rs = null
                    }
                    ox >= 0 -> {
                        if (info.size > 0) {
                            val ob = codec.getOutputBuffer(ox)!!
                            ob.position(info.offset); ob.limit(info.offset + info.size)
                            val frames = info.size / (bytesPer(encoding) * channels)
                            if (mono.size < frames) mono = FloatArray(frames)
                            downmix(ob.slice().order(ByteOrder.nativeOrder()), encoding, channels, frames, mono)
                            val r = rs ?: Resampler(inRate, OUT_RATE).also { rs = it }
                            r.process(mono, frames, sink)
                            if (wantUs > 0) {
                                val f = (info.presentationTimeUs.toDouble() / wantUs).coerceIn(0.0, 1.0)
                                if (f - lastProgress >= 0.01) { lastProgress = f; onProgress(f) }
                            }
                        }
                        codec.releaseOutputBuffer(ox, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outDone = true
                    }
                    ox == MediaCodec.INFO_TRY_AGAIN_LATER -> return false
                }
                return true
            }
            // Feed and drain without blocking; wait briefly only when the decoder had nothing either way (B-007: a 5 ms wait
            // on both sides of every turn, one output per turn — the AacEncoder loop measured 4x faster on the A13 this way).
            while (!outDone && !full) {
                if (cancelled) throw EngineException("cancelled")
                var progressed = false
                if (!inDone) {
                    val ix = codec.dequeueInputBuffer(0)
                    if (ix >= 0) {
                        progressed = true
                        val n = ex.readSampleData(codec.getInputBuffer(ix)!!, 0)
                        if (n < 0) { codec.queueInputBuffer(ix, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); inDone = true }
                        else { codec.queueInputBuffer(ix, 0, n, ex.sampleTime, 0); ex.advance() }
                    }
                }
                while (!outDone && !full && takeOutput(0)) progressed = true
                if (!progressed && !outDone && !full) takeOutput(2_000)
            }
            if (full) truncated = true else rs?.flush(sink)
            if (full || (srcMs > maxMs + 50)) truncated = true
            val w = writer!!
            writer = null
            w.close()
            val ms = w.frames * 1000 / OUT_RATE
            if (ms == 0L && srcMs > 0) throw EngineException("corrupt", "decoded nothing")
            if (ms < RecordSession.MIN_CLIP_MS) throw EngineException("too_short")
            if (out.exists()) out.delete()
            if (!part.renameTo(out)) throw EngineException("io", "rename failed")
            onProgress(1.0)
            Log.i(TAG, "import ms=$ms truncated=$truncated rate=$inRate ch=$channels")
            return Result(ms, truncated)
        } catch (e: EngineException) {
            throw e
        } catch (e: IOException) {
            throw if (freeBytes() < RecordSession.STOP_FREE_BYTES) EngineException("no_space") else EngineException("corrupt", e.javaClass.simpleName)
        } catch (e: IllegalStateException) {
            throw EngineException("corrupt", "codec ${e.javaClass.simpleName}")
        } catch (e: IllegalArgumentException) {
            throw EngineException("corrupt", "arg ${e.javaClass.simpleName}")
        } finally {
            runCatching { writer?.close() }
            runCatching { codec?.stop() }; runCatching { codec?.release() }
            ex.release()
            if (part.exists()) part.delete()
        }
    }

    // ── helpers ──────────────────────────────────────────────────────────────
    private fun parse(s: String): Uri {
        val u = Uri.parse(s)
        return if (u.scheme == null) Uri.fromFile(File(s)) else u
    }

    private fun open(ex: MediaExtractor, uri: Uri) {
        try {
            if (uri.scheme == "file") ex.setDataSource(uri.path!!) else ex.setDataSource(context, uri, null)
        } catch (e: SecurityException) {
            throw EngineException("corrupt", "no access")
        } catch (e: Exception) {
            if (uri.scheme == "file" && !File(uri.path ?: "").isFile) throw EngineException("corrupt", "missing")
            throw EngineException(if (knownType(uri)) "corrupt" else "unsupported", "extractor ${e.javaClass.simpleName}")
        }
        if (ex.trackCount == 0) throw EngineException(if (knownType(uri)) "corrupt" else "unsupported", "no tracks")
    }

    private fun audioTrack(ex: MediaExtractor): Pair<Int, MediaFormat>? {
        for (i in 0 until ex.trackCount) {
            val f = ex.getTrackFormat(i)
            if (f.getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true) return i to f
        }
        return null
    }

    private fun noAudioOrCorrupt(ex: MediaExtractor, uri: Uri): EngineException {
        val hasVideo = (0 until ex.trackCount).any { ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true }
        return when {
            hasVideo -> EngineException("no_audio")
            knownType(uri) -> EngineException("corrupt", "no audio track")
            else -> EngineException("unsupported", "no audio track")
        }
    }

    private fun hasDecoder(mime: String) = runCatching { MediaCodec.createDecoderByType(mime).release(); true }.getOrDefault(false)

    private fun durationMs(fmt: MediaFormat, uri: Uri): Long {
        if (fmt.containsKey(MediaFormat.KEY_DURATION)) {
            val us = fmt.getLong(MediaFormat.KEY_DURATION)
            if (us > 0) return us / 1000
        }
        val mmr = MediaMetadataRetriever()
        return try {
            if (uri.scheme == "file") mmr.setDataSource(uri.path) else mmr.setDataSource(context, uri)
            mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0
        } catch (e: Exception) { 0 } finally { runCatching { mmr.release() } }
    }

    private fun mimeOf(uri: Uri): String? {
        val t = if (uri.scheme == "content") runCatching { context.contentResolver.getType(uri) }.getOrNull() else null
        if (t != null) return t
        val ext = (displayNameWithExt(uri) ?: uri.lastPathSegment ?: "").substringAfterLast('.', "").lowercase()
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: EXT_MIME[ext]
    }

    /** A type we accept (product.md §3.6): failing to read one = damaged file, anything else = not supported. */
    private fun knownType(uri: Uri): Boolean = mimeOf(uri)?.lowercase() in KNOWN_MIMES

    private fun displayNameWithExt(uri: Uri): String? = when (uri.scheme) {
        "content" -> runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
        else -> uri.path?.let { File(it).name }
    }

    private fun displayName(uri: Uri): String {
        val n = displayNameWithExt(uri) ?: uri.lastPathSegment ?: ""
        return stripExtension(n)
    }

    companion object {
        private const val TAG = "WarbleAudioIo"
        const val OUT_RATE = 44100

        val KNOWN_MIMES = setOf(
            "audio/mpeg", "audio/mp3", "audio/mp4", "audio/x-m4a", "audio/m4a", "audio/aac", "audio/aacp", "audio/mp4a-latm",
            "audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave", "audio/ogg", "application/ogg", "audio/opus",
            "video/mp4", "video/quicktime", "video/3gpp",
        )
        private val EXT_MIME = mapOf("m4a" to "audio/mp4", "opus" to "audio/opus", "mov" to "video/quicktime", "wav" to "audio/wav", "ogg" to "audio/ogg")

        fun stripExtension(n: String): String {
            val dot = n.lastIndexOf('.')
            return if (dot > 0 && n.length - dot <= 6) n.substring(0, dot) else n
        }

        private fun MediaFormat.getIntOr(key: String, def: Int) = if (containsKey(key)) getInteger(key) else def

        private fun bytesPer(enc: Int) = when (enc) {
            AudioFormat.ENCODING_PCM_8BIT -> 1
            AudioFormat.ENCODING_PCM_FLOAT -> 4
            AudioFormat.ENCODING_PCM_24BIT_PACKED -> 3
            AudioFormat.ENCODING_PCM_32BIT -> 4
            else -> 2
        }

        /** Decoder output (interleaved, any PCM encoding) → mono float. */
        fun downmix(b: ByteBuffer, enc: Int, ch: Int, frames: Int, out: FloatArray) {
            for (i in 0 until frames) {
                var s = 0f
                for (c in 0 until ch) {
                    val k = i * ch + c
                    s += when (enc) {
                        AudioFormat.ENCODING_PCM_FLOAT -> b.getFloat(k * 4)
                        AudioFormat.ENCODING_PCM_8BIT -> ((b.get(k).toInt() and 0xFF) - 128) / 128f
                        AudioFormat.ENCODING_PCM_24BIT_PACKED -> {
                            val p = k * 3
                            ((b.get(p).toInt() and 0xFF) or ((b.get(p + 1).toInt() and 0xFF) shl 8) or (b.get(p + 2).toInt() shl 16)) / 8388608f
                        }
                        AudioFormat.ENCODING_PCM_32BIT -> b.getInt(k * 4) / 2147483648f
                        else -> b.getShort(k * 2) / 32768f
                    }
                }
                out[i] = s / ch
            }
        }
    }
}
