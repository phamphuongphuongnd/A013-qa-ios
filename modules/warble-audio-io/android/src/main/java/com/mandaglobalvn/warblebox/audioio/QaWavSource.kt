package com.mandaglobalvn.warblebox.audioio

import java.io.File

/**
 * QA builds only (see [QaAudioQueue]): plays a queued WAV as if it were the mic — resampled to [sampleRate], paced in real
 * time (so 10:00 takes 10 minutes and interruptions can be tried), then silence until the recording ends.
 */
class QaWavSource(wav: File, override val sampleRate: Int, private val realTime: Boolean = true) : PcmSource {
    private val reader = WavReader(wav)
    private val rs = Resampler(reader.info.rate, sampleRate)
    private val fbuf = FloatArray(2048)
    private var pending = FloatArray(0)
    private var pendingLen = 0
    private var ended = false
    private var startNs = 0L
    private var delivered = 0L
    @Volatile private var closed = false

    override fun read(buf: ShortArray): Int {
        if (closed) return -1
        if (startNs == 0L) startNs = System.nanoTime()
        while (pendingLen < buf.size && !ended) {
            val n = reader.read(fbuf)
            val sink = { b: FloatArray, k: Int -> append(b, k) }
            if (n == 0) { ended = true; rs.flush(sink) } else rs.process(fbuf, n, sink)
        }
        val n = buf.size
        val take = minOf(n, pendingLen)
        for (i in 0 until take) buf[i] = (pending[i].coerceIn(-1f, 1f) * 32767f).toInt().toShort()
        for (i in take until n) buf[i] = 0
        System.arraycopy(pending, take, pending, 0, pendingLen - take)
        pendingLen -= take
        delivered += n
        if (realTime) {
            val dueNs = startNs + delivered * 1_000_000_000L / sampleRate
            val waitMs = (dueNs - System.nanoTime()) / 1_000_000
            if (waitMs > 0) Thread.sleep(waitMs)
        }
        return n
    }

    private fun append(b: FloatArray, k: Int) {
        if (pending.size < pendingLen + k) pending = pending.copyOf(maxOf(pending.size * 2, pendingLen + k))
        System.arraycopy(b, 0, pending, pendingLen, k)
        pendingLen += k
    }

    override fun close() {
        closed = true
        runCatching { reader.close() }
    }
}
