package com.mandaglobalvn.warblebox.audioio

import android.Manifest
import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import expo.modules.interfaces.permissions.Permissions
import expo.modules.interfaces.permissions.PermissionsResponse
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.Executors

/**
 * Expo bridge for src/engine/audioIO.ts (the only caller). Paths are relative to the app's document folder (filesDir =
 * expo-file-system Paths.document). Errors reject with the EngineErrorCode of src/engine/types.ts as `code`.
 */
class WarbleAudioIoModule : Module() {
    private val context: Context get() = appContext.reactContext ?: throw CodedException("io", "no context", null)
    private val docs: File get() = context.filesDir

    private var recorder: Recorder? = null
    private var importer: Importer? = null
    private var lifecycle: Application.ActivityLifecycleCallbacks? = null
    private val leaveWatch = LeaveWatch { recorder?.onBackground() }

    private fun watchLeaving() {
        val app = appContext.reactContext?.applicationContext as? Application ?: return
        val ours = { a: Activity -> appContext.currentActivity.let { it == null || it === a } }
        val cb = object : Application.ActivityLifecycleCallbacks {
            override fun onActivityPaused(a: Activity) { if (ours(a)) leaveWatch.activityPaused() }
            override fun onActivityResumed(a: Activity) { if (ours(a)) leaveWatch.activityResumed() }
            override fun onActivityStopped(a: Activity) = leaveWatch.activityStopped(ours(a), a.isChangingConfigurations)
            override fun onActivityCreated(a: Activity, b: Bundle?) {}
            override fun onActivityStarted(a: Activity) {}
            override fun onActivitySaveInstanceState(a: Activity, b: Bundle) {}
            override fun onActivityDestroyed(a: Activity) {}
        }
        app.registerActivityLifecycleCallbacks(cb)
        lifecycle = cb
    }
    private var player: FilePlayer? = null
    private val sounds by lazy { SoundSaver(context) }

    private fun rec(): Recorder = recorder ?: Recorder(context, docs, object : Recorder.Events {
        override fun progress(level: Float, elapsedMs: Long) = sendEvent("progress", mapOf("level" to level.toDouble(), "elapsedMs" to elapsedMs.toDouble()))
        override fun interrupted(reason: String) = sendEvent("interrupted", mapOf("reason" to reason))
        override fun autoStop(r: RecordingResult) = sendEvent("autoStop", r.toMap())
    }).also { recorder = it }

    private fun imp(): Importer = importer ?: Importer(context, rec().store) { rec().freeBytes() }.also { importer = it }

    private fun ply(): FilePlayer = player ?: FilePlayer(context, object : FilePlayer.Events {
        override fun progress(positionMs: Int, durationMs: Int) = sendEvent("playProgress", mapOf("positionMs" to positionMs, "durationMs" to durationMs))
        override fun ended() = sendEvent("playEnd", emptyMap<String, Any>())
        override fun interrupted() = sendEvent("playInterrupted", emptyMap<String, Any>())
    }).also { player = it }

    private inline fun <T> engine(block: () -> T): T = try {
        block()
    } catch (e: EngineException) {
        throw CodedException(e.code, e.message, null)
    } catch (e: CodedException) {
        throw e
    } catch (e: Exception) {
        throw CodedException("io", e.javaClass.simpleName, null)
    }

    /**
     * Long jobs (import, encode, rescue scan, ringtone copy) run on their own threads: Expo's AsyncFunction queue is ONE
     * thread shared by every module, so a 10-minute import there would stall expo-file-system, expo-sqlite… meanwhile.
     */
    private val workers = Executors.newCachedThreadPool { r -> Thread(r, "warble-audio-io").apply { isDaemon = true } }

    private fun work(promise: Promise, block: () -> Any?) {
        workers.execute {
            try {
                promise.resolve(engine(block))
            } catch (e: CodedException) {
                promise.reject(e)
            } catch (e: Throwable) {
                promise.reject(CodedException("io", e.javaClass.simpleName, null))
            }
        }
    }

    private fun permissionsOrThrow(): Permissions = appContext.permissions ?: throw CodedException("io", "no permissions module", null)

    private fun resolvePermission(promise: Promise, map: Map<String, PermissionsResponse>) {
        val r = map[Manifest.permission.RECORD_AUDIO]
        promise.resolve(mapOf("status" to (r?.status?.status ?: "undetermined"), "canAskAgain" to (r?.canAskAgain ?: true)))
    }

    override fun definition() = ModuleDefinition {
        Name("WarbleAudioIo")

        Events("progress", "interrupted", "autoStop", "importProgress", "playProgress", "playEnd", "playInterrupted")

        // ── permission ──
        AsyncFunction("getMicPermission") { promise: Promise ->
            permissionsOrThrow().getPermissions({ resolvePermission(promise, it) }, Manifest.permission.RECORD_AUDIO)
        }
        AsyncFunction("requestMicPermission") { promise: Promise ->
            permissionsOrThrow().askForPermissions({ resolvePermission(promise, it) }, Manifest.permission.RECORD_AUDIO)
        }

        // ── recording ──
        AsyncFunction("startRecording") { out: String -> engine { rec().start(out) } }
        AsyncFunction("pauseRecording") { engine { rec().pause() } }
        AsyncFunction("resumeRecording") { engine { rec().resume() } }
        AsyncFunction("stopRecording") { engine { rec().stop().toMap() } }
        AsyncFunction("cancelRecording") { engine { rec().cancel() } }
        AsyncFunction("recoverPartial") { promise: Promise -> work(promise) { rec().recover()?.toMap() } }

        // Leaving = the activity STOPS (LeaveWatch, B-330); onHostPause alone also fires under a system window.
        OnCreate { watchLeaving() }
        OnActivityEntersBackground { if (lifecycle == null) recorder?.onBackground() }
        OnDestroy {
            lifecycle?.let { cb -> (appContext.reactContext?.applicationContext as? Application)?.unregisterActivityLifecycleCallbacks(cb) }
            lifecycle = null
            recorder?.onDestroy()
            importer?.cancel()
            player?.let { p -> android.os.Handler(android.os.Looper.getMainLooper()).post { p.stop() } }
        }

        // ── import ──
        AsyncFunction("probeMedia") { uri: String, promise: Promise ->
            work(promise) { imp().probe(uri).let { mapOf("durationMs" to it.durationMs.toDouble(), "hasAudio" to it.hasAudio, "name" to it.name) } }
        }
        AsyncFunction("importMedia") { uri: String, out: String, maxMs: Double, promise: Promise ->
            work(promise) {
                val r = imp().import(uri, out, maxMs.toLong()) { f -> sendEvent("importProgress", mapOf("fraction" to f)) }
                mapOf("durationMs" to r.durationMs.toDouble(), "truncated" to r.truncated)
            }
        }
        Function("cancelImport") { importer?.cancel(); Unit }

        // ── encode ──
        AsyncFunction("encodeM4a") { wav: String, out: String, promise: Promise ->
            work(promise) {
                val store = rec().store
                if (rec().freeBytes() < RecordSession.STOP_FREE_BYTES) throw EngineException("no_space")
                mapOf("bytes" to AacEncoder.encode(store.resolve(wav), store.resolve(out)).toDouble())
            }
        }

        // ── player (main thread) ──
        AsyncFunction("play") { file: String, fromMs: Double ->
            engine { mapOf("durationMs" to ply().play(rec().store.resolve(file), fromMs.toInt()).toDouble()) }
        }.runOnQueue(Queues.MAIN)
        AsyncFunction("pause") { player?.pause(); Unit }.runOnQueue(Queues.MAIN)
        AsyncFunction("stop") { player?.stop(); Unit }.runOnQueue(Queues.MAIN)
        AsyncFunction("seek") { ms: Double -> player?.seek(ms.toInt()); Unit }.runOnQueue(Queues.MAIN)

        // ── ringtone / files ──
        Function("canSaveAsSound") { sounds.supported }
        AsyncFunction("saveAsSound") { m4a: String, kind: String, title: String, promise: Promise ->
            work(promise) { sounds.save(rec().store.resolve(m4a), kind, title); null }
        }
        Function("openSoundSettings") { sounds.openSettings() }
        AsyncFunction("saveToFiles") { _: String, _: String -> false }

        // ── storage ──
        AsyncFunction("freeBytes") { rec().freeBytes().toDouble() }
    }
}

private fun RecordingResult.toMap() = mapOf(
    "file" to file, "durationMs" to durationMs.toDouble(), "silent" to silent, "stoppedBy" to stoppedBy.js,
)
