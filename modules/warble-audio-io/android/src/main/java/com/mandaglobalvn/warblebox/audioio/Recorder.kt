package com.mandaglobalvn.warblebox.audioio

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import android.util.Log
import java.io.File

/** The real microphone (AudioRecord, mono PCM 16-bit). */
class MicSource private constructor(val record: AudioRecord, override val sampleRate: Int) : PcmSource {
    override fun read(buf: ShortArray): Int = record.read(buf, 0, buf.size)
    override fun close() {
        runCatching { record.stop() }
        record.release()
    }

    companion object {
        /** 44.1 kHz, else the first rate the phone takes (product.md §3.2 "or the phone's own rate"). */
        fun pickRate(): Int = intArrayOf(44100, 48000, 32000, 22050, 16000).firstOrNull {
            AudioRecord.getMinBufferSize(it, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT) > 0
        } ?: 44100

        /** Opened AND recording, or null (mic taken by another app / no permission / no mic). */
        @SuppressLint("MissingPermission") // checked by the caller
        fun open(rate: Int): MicSource? {
            val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            if (min <= 0) return null
            val rec = try {
                AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min * 2, rate / 5 * 2))
            } catch (e: Exception) { return null }
            if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return null }
            try { rec.startRecording() } catch (e: Exception) { rec.release(); return null }
            if (rec.recordingState != AudioRecord.RECORDSTATE_RECORDING) { rec.release(); return null }
            return MicSource(rec, rate)
        }
    }
}

class EngineException(val code: String, message: String = code) : Exception(message)

/**
 * Android recorder: one [RecordSession] at a time + everything around it — permission / storage / busy checks, the partial
 * file ([PartialStore]) and the interruption table of product.md §3.3:
 * - audio focus lost (incoming call ringing, alarm, another app that takes focus), the call / VoIP mode starting (API 31+),
 *   or our capture silenced by a privileged one (API 29+) → paused, 'other_app';
 * - a headset / USB / Bluetooth audio device added or removed → paused, 'route_changed';
 * - permission gone / < 20 MB / 10:00 → stopped + saved (the session decides), app left while recording → stopped + saved.
 * A paused recording that goes to the background stays paused (nothing is recording; the call screen covers the app).
 * Logs carry numbers and states only — never audio or file names (lessons A011 #6).
 */
class Recorder(private val context: Context, private val docs: File, private val events: Events) {
    interface Events {
        fun progress(level: Float, elapsedMs: Long)
        fun interrupted(reason: String)
        fun autoStop(r: RecordingResult)
    }

    private val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val main = Handler(Looper.getMainLooper())
    val store = PartialStore(docs)
    private var session: RecordSession? = null
    private var outRel: String? = null
    private var mic: MicSource? = null
    private var lastResult: RecordingResult? = null
    private var routeBaseline: Set<Int> = emptySet()
    private var focusRequest: AudioFocusRequest? = null
    private var listening = false

    val isRecording @Synchronized get() = session?.state == RecordSession.State.RECORDING
    val isActive @Synchronized get() = session != null

    fun freeBytes(): Long = runCatching { StatFs(docs.apply { mkdirs() }.path).availableBytes }.getOrDefault(Long.MAX_VALUE)

    private fun hasPermission() = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun inCall() = am.mode == AudioManager.MODE_IN_CALL || am.mode == AudioManager.MODE_IN_COMMUNICATION || am.mode == AudioManager.MODE_RINGTONE

    @Synchronized
    fun start(out: String) {
        if (session != null) throw EngineException("io", "already recording")
        store.resolve(out) // rejects paths outside the app folder
        if (!hasPermission()) throw EngineException("mic_denied")
        if (freeBytes() < RecordSession.START_FREE_BYTES) throw EngineException("no_space")
        if (inCall()) throw EngineException("mic_busy")
        store.rescue() // an older partial from a killed app is kept, never overwritten
        val rate = MicSource.pickRate()
        val src = openSource(rate) ?: throw EngineException("mic_busy")
        store.begin(out, rate)
        val s = try {
            RecordSession(store.partial, rate, sessionListener(), freeBytes = ::freeBytes, stillAllowed = ::hasPermission)
        } catch (e: Exception) { src.close(); store.discard(); throw EngineException("io", "open partial failed") }
        session = s; outRel = out; lastResult = null
        s.run(src)
        startListening()
        Log.i(TAG, "record start rate=$rate qa=${src !is MicSource}")
    }

    @Synchronized
    fun pause() {
        val s = session ?: return
        s.pause(); mic = null
        abandonFocus()
    }

    @Synchronized
    fun resume() {
        val s = session ?: throw EngineException("io", "not recording")
        if (s.state != RecordSession.State.PAUSED) return
        if (!hasPermission()) throw EngineException("mic_denied")
        if (inCall()) throw EngineException("mic_busy")
        if (freeBytes() < RecordSession.STOP_FREE_BYTES) throw EngineException("no_space")
        val src = openSource(s.sampleRate) ?: throw EngineException("mic_busy")
        s.run(src)
        routeBaseline = routeDevices()
        requestFocus()
    }

    @Synchronized
    fun stop(): RecordingResult {
        session ?: return lastResult ?: throw EngineException("io", "not recording")
        return end(StopReason.USER)
    }

    @Synchronized
    fun cancel() {
        val s = session ?: return
        s.finish()
        store.discard()
        cleanup()
    }

    /** App left (screen off / home / another app on top). */
    @Synchronized
    fun onBackground() {
        if (session?.state == RecordSession.State.RECORDING) {
            val r = end(StopReason.BACKGROUND)
            events.autoStop(r)
        }
    }

    /** Module going away (JS reload / app closing): close the file, keep the partial for [recover]. */
    @Synchronized
    fun onDestroy() {
        session?.finish()
        cleanup()
    }

    @Synchronized
    fun recover(): RecordingResult? {
        if (session == null) store.rescue()
        return store.takeRecovered()
    }

    private fun end(by: StopReason): RecordingResult {
        val s = session!!
        s.finish()
        val r = store.finish(outRel!!, s.frames, s.sampleRate, s.peak, by)
        cleanup()
        lastResult = r
        Log.i(TAG, "record end by=${by.js} ms=${r.durationMs} silent=${r.silent}")
        return r
    }

    private fun cleanup() {
        session = null; outRel = null; mic = null
        stopListening()
    }

    private fun openSource(rate: Int): PcmSource? {
        if (BuildConfig.QA_AUDIO) {
            val qa = runCatching { QaAudioQueue(File(context.getExternalFilesDir(null), QaAudioQueue.DIR).apply { mkdirs() }).next() }.getOrNull()
            if (qa != null) return runCatching { QaWavSource(qa, rate) }.getOrNull()
        }
        return MicSource.open(rate)?.also { mic = it }
    }

    private fun sessionListener() = object : RecordSession.Listener {
        override fun onLevel(level: Float, elapsedMs: Long) = events.progress(level, elapsedMs)
        override fun onSourceLost() {
            main.post {
                // A read that failed because the headset came or went is a microphone change, not another app (B-330).
                val reason = synchronized(this@Recorder) {
                    if (session != null) { mic = null; abandonFocus() }
                    val now = routeDevices()
                    if (now != routeBaseline) { routeBaseline = now; "route_changed" } else "other_app"
                }
                Log.i(TAG, "record source lost → $reason")
                events.interrupted(reason)
            }
        }
        override fun onAutoStop(reason: StopReason) {
            val me = session
            main.post {
                val r = synchronized(this@Recorder) { if (session === me && me != null) end(reason) else null }
                if (r != null) events.autoStop(r)
            }
        }
    }

    /** Pause on an interruption (main thread). */
    private fun interrupt(reason: String) {
        val paused = synchronized(this) {
            val s = session
            if (s?.state == RecordSession.State.RECORDING) { s.pause(); mic = null; abandonFocus(); true } else false
        }
        if (paused) {
            Log.i(TAG, "record interrupted $reason")
            events.interrupted(reason)
        }
    }

    // ── interruption sources ──────────────────────────────────────────────────
    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) interrupt("other_app")
    }

    /** Headphones / Bluetooth audio going away (sent before the route switches back to the phone) → paused (B-330). */
    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (i.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                synchronized(this@Recorder) { routeBaseline = routeDevices() }
                interrupt("route_changed")
            }
        }
    }

    private val deviceCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = routeCheck()
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = routeCheck()
    }

    private fun routeCheck() {
        val now = routeDevices()
        val changed = synchronized(this) { val c = now != routeBaseline; routeBaseline = now; c }
        if (changed) interrupt("route_changed")
    }

    private val recordingCallback: Any? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) object : AudioManager.AudioRecordingCallback() {
        override fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>) {
            val sid = synchronized(this@Recorder) { mic?.record?.audioSessionId } ?: return
            if (configs.any { it.clientAudioSessionId == sid && it.isClientSilenced }) interrupt("other_app")
        }
    } else null

    private val modeListener: Any? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) AudioManager.OnModeChangedListener { mode ->
        if (mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION || mode == AudioManager.MODE_RINGTONE) interrupt("other_app")
    } else null

    private fun routeDevices(): Set<Int> =
        am.getDevices(AudioManager.GET_DEVICES_ALL).filter { it.type in ROUTE_TYPES }.map { it.id }.toSet()

    private fun startListening() {
        if (listening) return
        listening = true
        routeBaseline = routeDevices()
        requestFocus()
        // The first callback after registering lists the devices already there: same set as the baseline → ignored.
        am.registerAudioDeviceCallback(deviceCallback, main)
        runCatching {
            val f = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
            // A system broadcast still reaches a not-exported receiver (Android 13+ wants the flag said).
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) context.registerReceiver(noisyReceiver, f, null, main, Context.RECEIVER_NOT_EXPORTED)
            else context.registerReceiver(noisyReceiver, f, null, main)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) am.registerAudioRecordingCallback(recordingCallback as AudioManager.AudioRecordingCallback, main)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) am.addOnModeChangedListener({ main.post(it) }, modeListener as AudioManager.OnModeChangedListener)
    }

    private fun stopListening() {
        if (!listening) return
        listening = false
        abandonFocus()
        runCatching { am.unregisterAudioDeviceCallback(deviceCallback) }
        runCatching { context.unregisterReceiver(noisyReceiver) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) runCatching { am.unregisterAudioRecordingCallback(recordingCallback as AudioManager.AudioRecordingCallback) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) runCatching { am.removeOnModeChangedListener(modeListener as AudioManager.OnModeChangedListener) }
    }

    private fun requestFocus() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setOnAudioFocusChangeListener(focusListener, main)
                .build()
            focusRequest = req
            am.requestAudioFocus(req)
        } else {
            @Suppress("DEPRECATION")
            am.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
        }
    }

    private fun abandonFocus() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest?.let { am.abandonAudioFocusRequest(it) }
            focusRequest = null
        } else {
            @Suppress("DEPRECATION")
            am.abandonAudioFocus(focusListener)
        }
    }

    companion object {
        private const val TAG = "WarbleAudioIo"
        private val ROUTE_TYPES: Set<Int> = buildSet {
            addAll(listOf(
                AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            ))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) add(AudioDeviceInfo.TYPE_HEARING_AID)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) { add(AudioDeviceInfo.TYPE_BLE_HEADSET); add(AudioDeviceInfo.TYPE_BLE_SPEAKER) }
        }
    }
}
