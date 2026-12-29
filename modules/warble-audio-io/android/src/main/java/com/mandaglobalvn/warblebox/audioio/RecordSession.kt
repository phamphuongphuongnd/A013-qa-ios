package com.mandaglobalvn.warblebox.audioio

import java.io.File
import kotlin.math.abs
import kotlin.math.log10

/** Where recorded PCM comes from: the mic (AudioRecord), or a queued WAV on QA builds. */
interface PcmSource {
    val sampleRate: Int
    /** Blocking read of mono PCM 16-bit; returns samples read, < 0 = the source failed / was taken away. */
    fun read(buf: ShortArray): Int
    fun close()
}

enum class StopReason(val js: String) { USER("user"), LIMIT("limit"), NO_SPACE("no_space"), MIC_REVOKED("mic_revoked"), BACKGROUND("background") }

/**
 * One recording (product.md §3.2 / §3.3), Android-free so the rules are JVM-tested: mono PCM 16-bit written straight to
 * [file] (the partial file), header flushed about once a second and on every pause (a killed app leaves a recoverable
 * file). Elapsed time counts recorded frames only (pauses do not count). The loop thread runs only while recording:
 * [pause] ends it and closes the source (the mic is free for the call / other app), [resume] runs a new one on a newly
 * opened source. Stops by itself at [maxMs], when [freeBytes] drops under [stopFreeBytes], or when [stillAllowed]
 * turns false (mic permission revoked) — then [Listener.onAutoStop] fires on the loop thread AFTER the file is closed.
 */
class RecordSession(
    val file: File,
    val sampleRate: Int,
    private val listener: Listener,
    private val maxMs: Long = MAX_MS,
    private val freeBytes: () -> Long = { Long.MAX_VALUE },
    private val stopFreeBytes: Long = STOP_FREE_BYTES,
    private val stillAllowed: () -> Boolean = { true },
) {
    interface Listener {
        /** ~30 per second while recording. [level] 0…1 (−60…0 dBFS peak of the last block). */
        fun onLevel(level: Float, elapsedMs: Long)
        /** The source failed while recording (read < 0) — the session is now paused; the caller decides what to tell. */
        fun onSourceLost()
        fun onAutoStop(reason: StopReason)
    }

    enum class State { RECORDING, PAUSED, STOPPED }

    private val lock = Object()
    private val writer = WavWriter(file, sampleRate)
    private val maxFrames = maxMs * sampleRate / 1000
    private val levelBlock = maxOf(1, sampleRate / 30)
    private val checkEvery = sampleRate.toLong() // frames between header flush / storage / permission checks
    @Volatile var state = State.PAUSED; private set
    @Volatile private var source: PcmSource? = null
    private var thread: Thread? = null
    /** Bumped by every run / pause: a loop whose number is no longer current stops (even one that outlived a join). */
    @Volatile private var generation = 0
    /** Largest |sample| of the whole recording, 0…32768. */
    @Volatile var peak = 0; private set
    val frames get() = writer.frames
    val elapsedMs get() = frames * 1000 / sampleRate

    /** Starts (or resumes) on [src], already opened at [sampleRate]. */
    fun run(src: PcmSource) {
        synchronized(lock) {
            check(state == State.PAUSED) { "not paused: $state" }
            require(src.sampleRate == sampleRate) { "rate ${src.sampleRate} != $sampleRate" }
            source = src; state = State.RECORDING
            val gen = ++generation
            thread = Thread({ loop(src, gen) }, "warble-record").apply { start() }
        }
    }

    /** Ends the loop (source closed, header flushed). No-op unless recording. */
    fun pause() {
        val t = synchronized(lock) {
            if (state != State.RECORDING) return
            generation++; thread
        }
        if (t != null && t !== Thread.currentThread()) t.join(2000)
        synchronized(lock) { if (state == State.RECORDING) state = State.PAUSED }
    }

    /** Ends the recording and closes the file. Safe to call from any state, any number of times. */
    fun finish() {
        pause()
        synchronized(lock) {
            if (state == State.STOPPED) return
            state = State.STOPPED
            runCatching { writer.close() }
        }
    }

    private fun loop(src: PcmSource, gen: Int) {
        val stopped = { generation != gen }
        val buf = ShortArray(levelBlock)
        var sinceCheck = 0L
        var auto: StopReason? = null
        var lost = false
        try {
            while (!stopped()) {
                val n = src.read(buf)
                if (stopped()) { if (n > 0) synchronized(lock) { if (state == State.RECORDING) write(buf, minOf(n.toLong(), maxFrames - writer.frames).toInt()) }; break }
                if (n < 0) { lost = true; break }
                if (n == 0) continue
                val left = maxFrames - writer.frames
                val take = minOf(n.toLong(), left).toInt()
                val blockPeak = write(buf, take)
                listener.onLevel(levelOf(blockPeak), elapsedMs)
                if (writer.frames >= maxFrames) { auto = StopReason.LIMIT; break }
                sinceCheck += take
                if (sinceCheck >= checkEvery) {
                    sinceCheck = 0
                    writer.flushHeader()
                    if (!stillAllowed()) { auto = StopReason.MIC_REVOKED; break }
                    if (freeBytes() < stopFreeBytes) { auto = StopReason.NO_SPACE; break }
                }
            }
        } catch (e: Exception) {
            // Disk full while writing → keep what is on disk (no_space); anything else → treat as a lost source.
            if (e is java.io.IOException && freeBytes() < stopFreeBytes) auto = StopReason.NO_SPACE else lost = true
        } finally {
            runCatching { src.close() }
            runCatching { writer.flushHeader() }
            synchronized(lock) {
                if (source === src) source = null
                if (!stopped()) {
                    generation++
                    state = if (auto != null) State.STOPPED else State.PAUSED
                    if (auto != null) runCatching { writer.close() }
                } else {
                    auto = null; lost = false // a pause / finish got here first: it owns the outcome
                }
            }
        }
        when {
            auto != null -> listener.onAutoStop(auto!!)
            lost -> listener.onSourceLost()
        }
    }

    private fun write(buf: ShortArray, n: Int): Int {
        if (n <= 0) return 0
        writer.write(buf, n)
        var p = 0
        for (i in 0 until n) { val a = abs(buf[i].toInt()); if (a > p) p = a }
        if (p > peak) peak = p
        return p
    }

    companion object {
        const val MAX_MS = 10 * 60 * 1000L
        const val MIN_CLIP_MS = 500L
        const val START_FREE_BYTES = 60L * 1024 * 1024
        const val STOP_FREE_BYTES = 20L * 1024 * 1024
        /** Peak under −45 dBFS for the whole recording = "we couldn't hear anything" (product.md §3.2). */
        const val SILENT_PEAK = 184

        fun levelOf(peak: Int): Float {
            if (peak <= 0) return 0f
            val db = 20 * log10(peak / 32768f)
            return ((db + 60f) / 60f).coerceIn(0f, 1f)
        }

        fun isSilent(peak: Int) = peak < SILENT_PEAK
    }
}
