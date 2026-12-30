package com.mandaglobalvn.warblebox.audioio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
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
 * pauses while a clip plays); losing it (call, another app) or headphones / Bluetooth going away (B-700) pauses, sends the
 * position once more and reports [Events.interrupted]; play(file, fromMs) goes on from there. Progress ~10 per s.
 */
class FilePlayer(private val context: Context, private val events: Events) {
    interface Events {
        fun progress(positionMs: Int, durationMs: Int)
        fun ended()
        fun interrupted()
    }

    private val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val main = Handler(Looper.getMainLooper())
    private var mp: MediaPlayer? = null
    private var focus: AudioFocusRequest? = null
    private var noisyRegistered = false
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
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) interrupt()
    }

    /** Headphones / Bluetooth audio going away: sent before the sound switches to the loudspeaker → pause (B-700). */
    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (i.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) interrupt()
        }
    }

    private fun interrupt() {
        val p = mp ?: return
        if (!runCatching { p.isPlaying }.getOrDefault(false)) return
        p.pause()
        main.removeCallbacks(ticker)
        abandonFocus()
        events.progress(p.currentPosition, p.duration)
        events.interrupted()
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
        watchNoisy()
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
        requestFocus(); watchNoisy(); p.start(); main.post(ticker)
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

    private fun watchNoisy() {
        if (noisyRegistered) return
        runCatching {
            val f = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
            // A system broadcast still reaches a not-exported receiver (Android 13+ wants the flag said), as in Recorder.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) context.registerReceiver(noisyReceiver, f, null, main, Context.RECEIVER_NOT_EXPORTED)
            else context.registerReceiver(noisyReceiver, f, null, main)
            noisyRegistered = true
        }
    }

    private fun unwatchNoisy() {
        if (!noisyRegistered) return
        noisyRegistered = false
        runCatching { context.unregisterReceiver(noisyReceiver) }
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

    /** Every way out of playing (pause, stop, end, interruption) passes here: the noisy receiver goes with the focus. */
    private fun abandonFocus() {
        unwatchNoisy()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) { focus?.let { am.abandonAudioFocusRequest(it) }; focus = null }
        else @Suppress("DEPRECATION") am.abandonAudioFocus(focusListener)
    }
}
