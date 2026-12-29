package com.mandaglobalvn.warblebox.audioio

import java.io.File
import java.io.RandomAccessFile
import java.util.Properties
import kotlin.math.abs

/** What a finished recording hands back (audioIO.ts RecordingResult). [file] is relative to the documents folder. */
data class RecordingResult(val file: String, val durationMs: Long, val silent: Boolean, val stoppedBy: StopReason)

/**
 * The recording in progress lives in `<docs>/recording.partial.wav` (product.md §7) with a small sidecar naming where it
 * goes when it ends. [finish] moves it there. If the app was killed mid-recording, [rescue] (next launch, or before a new
 * recording would overwrite it) repairs the header and moves it to its destination too, remembering the result in
 * `recording.recovered.properties` until [takeRecovered] hands it to the app ("We recovered your last recording").
 * Rescued recordings shorter than 0.5 s are deleted (product.md §3.3). Android-free, JVM-tested.
 */
class PartialStore(private val docs: File) {
    val partial get() = File(docs, PARTIAL)
    private val sidecar get() = File(docs, SIDECAR)
    private val recovered get() = File(docs, RECOVERED)

    fun resolve(rel: String): File {
        val f = File(docs, rel).canonicalFile
        require(f.path.startsWith(docs.canonicalPath + File.separator)) { "path outside the app folder" }
        return f
    }

    /** Before a new recording: names its destination. The caller must have rescued any older partial first. */
    fun begin(outRel: String, rate: Int) {
        docs.mkdirs()
        val p = Properties().apply { setProperty("out", outRel); setProperty("rate", rate.toString()) }
        val tmp = File(docs, "$SIDECAR.tmp")
        tmp.outputStream().use { p.store(it, null) }
        if (!tmp.renameTo(sidecar)) { sidecar.delete(); tmp.renameTo(sidecar) }
    }

    /** The session's file is closed: move it to its destination. */
    fun finish(outRel: String, frames: Long, rate: Int, peak: Int, by: StopReason): RecordingResult {
        val dest = resolve(outRel)
        moveInto(partial, dest)
        sidecar.delete()
        return RecordingResult(outRel, frames * 1000 / rate, RecordSession.isSilent(peak), by)
    }

    fun discard() {
        partial.delete(); sidecar.delete()
    }

    /** A partial left by a killed process → repaired + moved + remembered. Returns true if one was rescued. */
    fun rescue(): Boolean {
        val pf = partial
        if (!pf.isFile) { sidecar.delete(); return false }
        val out = readSidecar()?.getProperty("out")
        val frames = runCatching { Wav.repair(pf) }.getOrDefault(-1)
        if (out == null || frames < 0) { discard(); return false }
        val info = runCatching { Wav.info(pf) }.getOrNull()
        if (info == null || info.durationMs < RecordSession.MIN_CLIP_MS) { discard(); return false }
        val peak = scanPeak(pf, info)
        val dest = runCatching { resolve(out) }.getOrNull() ?: run { discard(); return false }
        moveInto(pf, dest)
        sidecar.delete()
        val r = Properties().apply {
            setProperty("file", out); setProperty("durationMs", info.durationMs.toString())
            setProperty("silent", RecordSession.isSilent(peak).toString())
        }
        recovered.outputStream().use { r.store(it, null) }
        return true
    }

    /** The rescued recording not yet handed to the app (once), or null. */
    fun takeRecovered(): RecordingResult? {
        val f = recovered
        if (!f.isFile) return null
        val p = Properties()
        runCatching { f.inputStream().use { p.load(it) } }
        f.delete()
        val file = p.getProperty("file") ?: return null
        if (!runCatching { resolve(file).isFile }.getOrDefault(false)) return null
        return RecordingResult(file, p.getProperty("durationMs")?.toLongOrNull() ?: 0, p.getProperty("silent") == "true", StopReason.BACKGROUND)
    }

    private fun readSidecar(): Properties? = runCatching {
        Properties().apply { sidecar.inputStream().use { load(it) } }
    }.getOrNull()

    private fun moveInto(src: File, dest: File) {
        dest.parentFile?.mkdirs()
        if (dest.exists()) dest.delete()
        if (!src.renameTo(dest)) {
            src.copyTo(dest, overwrite = true)
            src.delete()
        }
    }

    companion object {
        const val PARTIAL = "recording.partial.wav"
        const val SIDECAR = "recording.partial.properties"
        const val RECOVERED = "recording.recovered.properties"

        fun scanPeak(f: File, info: Wav.Info): Int {
            var peak = 0
            RandomAccessFile(f, "r").use { raf ->
                raf.seek(info.dataOffset)
                val b = ByteArray(65536)
                var left = info.dataBytes
                while (left > 0) {
                    val n = raf.read(b, 0, minOf(b.size.toLong(), left).toInt())
                    if (n <= 0) break
                    var i = 0
                    while (i + 1 < n) {
                        val s = abs(((b[i].toInt() and 0xFF) or (b[i + 1].toInt() shl 8)))
                        if (s > peak) peak = s
                        i += 2
                    }
                    left -= n
                }
            }
            return peak
        }
    }
}
