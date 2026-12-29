package com.mandaglobalvn.warblebox.audioio

import java.io.File

/**
 * QA builds only (BuildConfig.QA_AUDIO, set when the app is built with EXPO_PUBLIC_DEV_BENCH=1; R8 drops this class from
 * store builds): emulators have no real microphone, so a tester queues WAVs that the next recording plays instead of the
 * mic, in real time (one per recording). Copied from playbook/templates/android-native-lock (A011).
 *
 * [dir]/queue.txt: one WAV per line (absolute, or relative to [dir]); blank lines and lines starting with '#' are skipped.
 * [next] takes the first entry and rewrites the file without it. Empty / missing queue or a missing WAV → null (the mic).
 *   adb push x.wav /sdcard/Android/data/<pkg>/files/qa-audio/ && adb shell "echo x.wav >> …/qa-audio/queue.txt"
 */
class QaAudioQueue(private val dir: File) {
    val queueFile get() = File(dir, QUEUE)

    @Synchronized
    fun next(): File? {
        val q = queueFile
        if (!q.isFile) return null
        val lines = try { q.readLines() } catch (_: Exception) { return null }
        val i = lines.indexOfFirst { it.isNotBlank() && !it.trimStart().startsWith("#") }
        if (i < 0) return null
        val rest = lines.subList(i + 1, lines.size)
        try { q.writeText(if (rest.isEmpty()) "" else rest.joinToString("\n", postfix = "\n")) } catch (_: Exception) { return null }
        val name = lines[i].trim()
        val f = File(name).let { if (it.isAbsolute) it else File(dir, name) }
        return f.takeIf { it.isFile }
    }

    /** Entries still waiting. */
    @Synchronized
    fun pending(): Int = if (!queueFile.isFile) 0 else queueFile.readLines().count { it.isNotBlank() && !it.trimStart().startsWith("#") }

    companion object {
        const val DIR = "qa-audio"
        const val QUEUE = "queue.txt"
    }
}
