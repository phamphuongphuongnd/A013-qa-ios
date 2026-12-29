package com.mandaglobalvn.warblebox.audioio

import java.io.Closeable
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Canonical 44-byte PCM 16-bit WAV header helpers (Android-free, JVM-tested). */
object Wav {
    const val HEADER_BYTES = 44

    fun header(rate: Int, channels: Int, dataBytes: Long): ByteArray {
        val data = dataBytes.coerceIn(0, 0xFFFF_FFFFL - 36)
        val bb = ByteBuffer.allocate(HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN)
        bb.put("RIFF".toByteArray()).putInt((36 + data).toInt()).put("WAVE".toByteArray())
        bb.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(channels.toShort()).putInt(rate)
            .putInt(rate * channels * 2).putShort((channels * 2).toShort()).putShort(16)
        bb.put("data".toByteArray()).putInt(data.toInt())
        return bb.array()
    }

    /**
     * Fixes the sizes of a WAV whose writer died (the app was killed while recording): data = everything after the
     * header, rounded down to whole frames. Returns the frame count, or -1 if the file is not one of our headers.
     */
    fun repair(f: File): Long {
        RandomAccessFile(f, "rw").use { raf ->
            if (raf.length() < HEADER_BYTES) return -1
            val head = ByteArray(HEADER_BYTES)
            raf.readFully(head)
            val info = parseCanonical(head) ?: return -1
            val frameBytes = info.channels * 2L
            val data = (raf.length() - HEADER_BYTES) / frameBytes * frameBytes
            raf.setLength(HEADER_BYTES + data)
            raf.seek(0)
            raf.write(header(info.rate, info.channels, data))
            return data / frameBytes
        }
    }

    data class Info(val rate: Int, val channels: Int, val bits: Int, val format: Int, val dataOffset: Long, val dataBytes: Long) {
        val frames get() = dataBytes / (channels * bits / 8)
        val durationMs get() = if (rate > 0) frames * 1000 / rate else 0
    }

    private fun parseCanonical(head: ByteArray): Info? {
        val bb = ByteBuffer.wrap(head).order(ByteOrder.LITTLE_ENDIAN)
        if (String(head, 0, 4) != "RIFF" || String(head, 8, 4) != "WAVE" || String(head, 12, 4) != "fmt ") return null
        if (String(head, 36, 4) != "data") return null
        val ch = bb.getShort(22).toInt()
        val rate = bb.getInt(24)
        val bits = bb.getShort(34).toInt()
        if (bb.getShort(20).toInt() != 1 || bits != 16 || ch !in 1..8 || rate <= 0) return null
        return Info(rate, ch, bits, 1, HEADER_BYTES.toLong(), bb.getInt(40).toLong() and 0xFFFF_FFFFL)
    }

    /** Reads the chunk list of any PCM 16-bit WAV (sizes 0 / 0xFFFFFFFF / too big → up to the end of the file). */
    fun info(f: File): Info {
        RandomAccessFile(f, "r").use { raf ->
            val len = raf.length()
            val b12 = ByteArray(12)
            if (len < 12) throw IOException("not a WAV")
            raf.readFully(b12)
            if (String(b12, 0, 4) != "RIFF" || String(b12, 8, 4) != "WAVE") throw IOException("not a WAV")
            var p = 12L
            var rate = 0; var ch = 0; var bits = 0; var fmt = 0
            val h = ByteArray(8)
            while (p + 8 <= len) {
                raf.seek(p); raf.readFully(h)
                val id = String(h, 0, 4)
                val size = ByteBuffer.wrap(h, 4, 4).order(ByteOrder.LITTLE_ENDIAN).int.toLong() and 0xFFFF_FFFFL
                val body = p + 8
                if (id == "fmt ") {
                    val f16 = ByteArray(16); raf.seek(body); raf.readFully(f16)
                    val fb = ByteBuffer.wrap(f16).order(ByteOrder.LITTLE_ENDIAN)
                    fmt = fb.getShort(0).toInt() and 0xFFFF; ch = fb.getShort(2).toInt(); rate = fb.getInt(4); bits = fb.getShort(14).toInt()
                } else if (id == "data") {
                    if (fmt != 1 && fmt != 0xFFFE || bits != 16 || ch < 1 || rate <= 0) throw IOException("unsupported WAV fmt=$fmt bits=$bits")
                    val avail = len - body
                    val data = if (size == 0L || size > avail) avail else size
                    return Info(rate, ch, bits, fmt, body, data / (ch * 2) * (ch * 2))
                }
                p = body + size + (size and 1)
            }
            throw IOException("no data chunk")
        }
    }
}

/**
 * Streaming PCM 16-bit WAV writer. The header sizes are rewritten on [flushHeader] (the recorder does it ~once a second
 * and on pause), so a file left behind by a killed process is valid up to the last flush and [Wav.repair] recovers the rest.
 */
class WavWriter(val file: File, val rate: Int, val channels: Int = 1, append: Boolean = false) : Closeable {
    private val raf = RandomAccessFile(file, "rw")
    private var bytes = ByteArray(8192)
    var dataBytes: Long = 0; private set
    val frames get() = dataBytes / (channels * 2)

    init {
        if (append && raf.length() >= Wav.HEADER_BYTES) {
            dataBytes = (raf.length() - Wav.HEADER_BYTES) / (channels * 2) * (channels * 2)
            raf.setLength(Wav.HEADER_BYTES + dataBytes)
        } else {
            raf.setLength(0)
            raf.write(Wav.header(rate, channels, 0))
        }
        raf.seek(Wav.HEADER_BYTES + dataBytes)
    }

    fun write(pcm: ShortArray, n: Int) {
        if (n <= 0) return
        if (bytes.size < n * 2) bytes = ByteArray(n * 2)
        for (i in 0 until n) {
            val s = pcm[i].toInt()
            bytes[2 * i] = s.toByte(); bytes[2 * i + 1] = (s shr 8).toByte()
        }
        raf.write(bytes, 0, n * 2)
        dataBytes += n * 2L
    }

    fun flushHeader() {
        val end = raf.filePointer
        raf.seek(0); raf.write(Wav.header(rate, channels, dataBytes)); raf.seek(end)
    }

    override fun close() {
        try { flushHeader() } finally { raf.close() }
    }
}

/** Reads a PCM 16-bit WAV in blocks, downmixed to mono float −1…1. */
class WavReader(file: File) : Closeable {
    val info = Wav.info(file)
    private val raf = RandomAccessFile(file, "r").also { it.seek(info.dataOffset) }
    private var left = info.dataBytes
    private var raw = ByteArray(0)

    /** Fills [out] from the start; returns the frames read, 0 at the end. */
    fun read(out: FloatArray): Int {
        val ch = info.channels
        val want = minOf(out.size.toLong(), left / (ch * 2)).toInt()
        if (want <= 0) return 0
        val nb = want * ch * 2
        if (raw.size < nb) raw = ByteArray(nb)
        raf.readFully(raw, 0, nb)
        left -= nb
        for (i in 0 until want) {
            var s = 0
            for (c in 0 until ch) {
                val k = (i * ch + c) * 2
                s += (raw[k].toInt() and 0xFF) or (raw[k + 1].toInt() shl 8)
            }
            out[i] = s / (32768f * ch)
        }
        return want
    }

    override fun close() = raf.close()
}
