package com.mandaglobalvn.warblebox.audioio

import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/**
 * Streaming mono sample-rate converter for imports (anything → 44.1 kHz, product.md §3.6): rational polyphase
 * windowed sinc (Blackman, [zeroCrossings] each side, cut-off 0.95 × the lower Nyquist). Rates whose ratio needs more than
 * [MAX_PHASES] phases (odd rates) use the nearest of [MAX_PHASES] phases (≤ 1/2048 sample of timing error).
 * Android-free, JVM-tested. Same rate → copies through.
 */
class Resampler(val inRate: Int, val outRate: Int, zeroCrossings: Int = 16) {
    private val up: Int
    private val down: Int
    private val phases: Int
    private val taps: Int
    private val half: Int
    private val table: FloatArray
    val passthrough = inRate == outRate

    init {
        require(inRate > 0 && outRate > 0)
        val g = gcd(inRate, outRate)
        up = outRate / g; down = inRate / g
        phases = min(up, MAX_PHASES)
        val c = min(1.0, up.toDouble() / down) * 0.95
        half = ceil(zeroCrossings / c).toInt()
        taps = 2 * half
        table = FloatArray(phases * taps)
        for (p in 0 until phases) {
            val frac = p.toDouble() / phases
            var sum = 0.0
            for (j in 0 until taps) {
                val tau = half - 1 - j + frac // distance (input samples) from the tap to the output instant
                val x = c * tau
                val sinc = if (x == 0.0) 1.0 else sin(PI * x) / (PI * x)
                val w = blackman(tau / half)
                val v = c * sinc * w
                table[p * taps + j] = v.toFloat(); sum += v
            }
            for (j in 0 until taps) table[p * taps + j] = (table[p * taps + j] / sum).toFloat() // DC gain exactly 1
        }
    }

    // Input history: buf[0] is input sample number bufStart (negative = the zeros before the start).
    private var buf = FloatArray(16384)
    private var bufLen = 0
    private var bufStart = 0L
    private var inTotal = 0L
    private var outIndex = 0L
    private var out = FloatArray(8192)

    init {
        bufStart = -half.toLong(); bufLen = half // leading zeros
    }

    /** Feeds [n] samples of [x]; [sink] receives (block, count) — the block is reused, copy what you keep. */
    fun process(x: FloatArray, n: Int, sink: (FloatArray, Int) -> Unit) {
        if (n <= 0) return
        if (passthrough) { sink(x, n); return }
        append(x, n)
        inTotal += n
        produce(sink, inTotal)
    }

    /** Ends the stream: the outputs that still depend on samples after the end (zeros). */
    fun flush(sink: (FloatArray, Int) -> Unit) {
        if (passthrough) return
        val zeros = FloatArray(half + 1)
        append(zeros, zeros.size)
        val expected = (inTotal * up + down - 1) / down // ceil(in × out / in)
        produce(sink, inTotal, expected)
    }

    private fun append(x: FloatArray, n: Int) {
        // Drop history no output will need any more.
        val need = (outIndex * down / up) - half + 1
        val drop = (need - bufStart).coerceIn(0, bufLen.toLong()).toInt()
        if (drop > 0) {
            System.arraycopy(buf, drop, buf, 0, bufLen - drop)
            bufLen -= drop; bufStart += drop
        }
        if (bufLen + n > buf.size) buf = buf.copyOf(maxOf(buf.size * 2, bufLen + n))
        System.arraycopy(x, 0, buf, bufLen, n)
        bufLen += n
    }

    private fun produce(sink: (FloatArray, Int) -> Unit, available: Long, limit: Long = Long.MAX_VALUE) {
        var k = 0
        val end = bufStart + bufLen
        while (outIndex < limit) {
            val num = outIndex * down
            val base = num / up
            if (base + half >= end) break
            if (limit == Long.MAX_VALUE && base >= available) break
            val p = if (phases == up) (num % up).toInt() else ((num % up) * phases / up).toInt()
            val first = (base - half + 1 - bufStart).toInt()
            var acc = 0f
            val t0 = p * taps
            for (j in 0 until taps) acc += buf[first + j] * table[t0 + j]
            out[k++] = acc
            outIndex++
            if (k == out.size) { sink(out, k); k = 0 }
        }
        if (k > 0) sink(out, k)
    }

    companion object {
        const val MAX_PHASES = 2048
        private fun gcd(a: Int, b: Int): Int = if (b == 0) a else gcd(b, a % b)
        private fun blackman(t: Double): Double { // t in −1…1
            val x = (t + 1) / 2
            if (x < 0 || x > 1) return 0.0
            return 0.42 - 0.5 * cos(2 * PI * x) + 0.08 * cos(4 * PI * x)
        }
    }
}
