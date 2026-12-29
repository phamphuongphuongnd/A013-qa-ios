package com.mandaglobalvn.warblebox.audioio

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.io.File

/**
 * Simple player for library rows and saved voices (WAV or M4A). Main thread only. Takes transient audio focus (music
 * pauses while a clip plays); losing it (call, another app) pauses and reports [Events.interrupted]. Progress ~10 per s.
 */
class FilePlayer(context: Context, private val events: Events) {
    interface Events {
        fun progress(positionMs: Int, durationMs: Int)
        fun ended()
        fun interrupted()
    }

    private val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val main = Handler(Looper.getMainLooper())
    private var mp: MediaPlayer? = null
    private var focus: AudioFocusRequest? = null
    private val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

    private val ticker = object : Runnable {
        override fun run() {
            val p = mp ?: return
            if (runCatching { p.isPlaying }.getOrDefault(false)) {
                events.progress(p.currentPosition, p.duration)
                main.postDelayed(this, 100)
            }
        }
    }

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            val p = mp
            if (p != null && runCatching { p.isPlaying }.getOrDefault(false)) {
                p.pause(); main.removeCallbacks(ticker); abandonFocus()
                events.interrupted()
            }
        }
    }

    fun play(file: File, fromMs: Int): Int {
        stop()
        if (!file.isFile) throw EngineException("io", "missing file")
        val p = MediaPlayer()
        try {
            p.setAudioAttributes(attrs)
            p.setDataSource(file.path)
            p.prepare()
        } catch (e: Exception) {
            p.release()
            throw EngineException("corrupt", "prepare ${e.javaClass.simpleName}")
        }
        p.setOnCompletionListener {
            main.removeCallbacks(ticker)
            events.progress(it.duration, it.duration)
            abandonFocus()
            events.ended()
        }
        mp = p
        val dur = p.duration
        if (fromMs > 0) p.seekTo(fromMs.coerceAtMost(maxOf(dur - 1, 0)))
        requestFocus()
        p.start()
        main.post(ticker)
        return dur
    }

    fun pause() {
        val p = mp ?: return
        if (runCatching { p.isPlaying }.getOrDefault(false)) p.pause()
        main.removeCallbacks(ticker)
        abandonFocus()
    }

    /** Continues after [pause] (not in the JS contract: play(file, fromMs) restarts; kept for the module). */
    fun resume() {
        val p = mp ?: return
        requestFocus(); p.start(); main.post(ticker)
    }

    fun stop() {
        main.removeCallbacks(ticker)
        mp?.let { runCatching { it.stop() }; it.release() }
        mp = null
        abandonFocus()
    }

    fun seek(ms: Int) {
        val p = mp ?: return
        p.seekTo(ms.coerceIn(0, maxOf(p.duration - 1, 0)))
        events.progress(ms.coerceIn(0, p.duration), p.duration)
    }

    private fun requestFocus() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val r = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(attrs)
                .setOnAudioFocusChangeListener(focusListener, main).build()
            focus = r; am.requestAudioFocus(r)
        } else {
            @Suppress("DEPRECATION") am.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        }
    }

    private fun abandonFocus() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) { focus?.let { am.abandonAudioFocusRequest(it) }; focus = null }
        else @Suppress("DEPRECATION") am.abandonAudioFocus(focusListener)
    }
}
