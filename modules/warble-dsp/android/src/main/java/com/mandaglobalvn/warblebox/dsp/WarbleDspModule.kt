package com.mandaglobalvn.warblebox.dsp

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File

/** VoiceSettings flattened by src/engine/dsp.ts (toNative). */
class SettingsRecord : Record {
  @Field var effects: List<String> = emptyList()
  @Field var params: List<Double> = emptyList()
  @Field var ambience: String = "none"
  @Field var ambienceLevel: Double = 0.0
}

/** JS face of the DSP core. Only src/engine/dsp.ts calls this (CONTRACTS.md). */
class WarbleDspModule : Module() {
  private val context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val documentDir get() = context.filesDir // = expo-file-system Paths.document on Android
  private val cacheDir get() = File(context.cacheDir, "warble-dsp")

  private val player: PreviewPlayer by lazy {
    PreviewPlayer(cacheDir, context = context, events = object : PreviewPlayer.Events {
      override fun progress(positionMs: Double, renderedMs: Double, durationMs: Double) =
        sendEvent("onPreviewProgress", mapOf("positionMs" to positionMs, "renderedMs" to renderedMs, "durationMs" to durationMs))
      override fun ended() = sendEvent("onPreviewEnd", mapOf<String, Any>())
      override fun error(code: String) = sendEvent("onPreviewError", mapOf("code" to code))
      override fun interrupted() = sendEvent("onPreviewInterrupted", mapOf<String, Any>())
    })
  }

  private fun path(p: String) = DspLogic.resolvePath(p, documentDir)
  private fun settings(r: SettingsRecord?) =
    if (r == null) NativeSettings.ORIGINAL else DspLogic.settings(r.effects, r.params, r.ambience, r.ambienceLevel)
  private fun fail(err: Long, what: String): Nothing = throw CodedException(DspLogic.errorCode(err.toInt()), what, null)

  override fun definition() = ModuleDefinition {
    Name("WarbleDsp")
    Events("onPreviewProgress", "onPreviewEnd", "onPreviewError", "onPreviewInterrupted", "onRenderProgress")

    OnCreate {
      // Left-over preview buffers of a killed process (product.md §3.5: the render cache is temporary).
      runCatching { cacheDir.listFiles()?.forEach { it.delete() } }
    }
    OnDestroy { runCatching { if (player.isActive()) player.stop() } }

    AsyncFunction("startPreview") { source: String, s: SettingsRecord?, fromMs: Double ->
      try {
        mapOf("durationMs" to player.start(path(source), settings(s), fromMs))
      } catch (e: DspException) {
        throw CodedException(e.code, e.message, null)
      }
    }
    Function("pausePreview") { player.pause() }
    Function("resumePreview") { player.resume() }
    Function("seekPreview") { ms: Double -> player.seek(ms) }
    Function("stopPreview") { player.stop() }
    Function("previewStats") {
      mapOf("firstAudioMs" to player.lastFirstAudioMs, "firstChunkMs" to player.lastFirstChunkMs)
    }

    AsyncFunction("renderToWav") { source: String, s: SettingsRecord, out: String, jobId: Int ->
      val outPath = path(out)
      File(outPath).parentFile?.mkdirs()
      val r = WarbleNative.renderWav(path(source), settings(s), outPath) { f ->
        sendEvent("onRenderProgress", mapOf("jobId" to jobId, "fraction" to f))
      }
      if (r[0] != 0L) fail(r[0], "renderToWav")
      mapOf("durationMs" to DspLogic.framesToMs(r[1], r[2].toInt()))
    }
    Function("cancelRender") { WarbleNative.cancelRenders() }

    AsyncFunction("peaks") { source: String, buckets: Int ->
      val err = IntArray(1)
      val v = WarbleNative.peaks(path(source), buckets.coerceIn(0, 100_000), err) ?: fail(err[0].toLong(), "peaks")
      v.map { it.toDouble() }
    }

    AsyncFunction("outputDurationMs") { source: String, s: SettingsRecord? ->
      val r = WarbleNative.outputFrames(path(source), settings(s))
      if (r[2] != 0L) fail(r[2], "outputDurationMs")
      DspLogic.framesToMs(r[0], r[1].toInt())
    }
  }
}
