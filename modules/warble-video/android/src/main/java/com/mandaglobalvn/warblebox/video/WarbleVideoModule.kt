package com.mandaglobalvn.warblebox.video

import android.graphics.Typeface
import android.net.Uri
import android.util.Log
import com.mandaglobalvn.warblebox.video.core.Palettes
import com.mandaglobalvn.warblebox.video.core.ProgressGate
import com.mandaglobalvn.warblebox.video.core.WaveStyle
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import kotlin.concurrent.thread

class VideoOptionsRecord : Record {
  @Field val audio: String = ""
  @Field val out: String = ""
  @Field val style: String = "bars"
  @Field val palette: String = "sunset"
  @Field val title: String? = null
  @Field val voiceLabel: String? = null
  @Field val watermark: Boolean = true
}

/**
 * Sound-wave video (product.md §3.7). One render at a time. Rejects with ERR_CANCELLED · ERR_NO_SPACE · ERR_IO ·
 * ERR_BUSY (the JS facade maps them to EngineError codes). Pauses by itself while the app is in the background and goes
 * on when it is back (events onProgress {fraction}, onPausedChange {paused}).
 */
class WarbleVideoModule : Module() {
  @Volatile private var control: RenderControl? = null
  @Volatile private var inBackground = false

  private fun tmpDir(): File {
    val ctx = appContext.reactContext ?: throw IllegalStateException("No React context")
    return File(ctx.cacheDir, "warble-video")
  }

  override fun definition() = ModuleDefinition {
    Name("WarbleVideo")
    Events("onProgress", "onPausedChange")

    OnCreate {
      // A render cut short by a killed process left its partial MP4 here (never next to the clip): drop it.
      try { tmpDir().deleteRecursively() } catch (_: Throwable) {}
    }

    OnActivityEntersBackground {
      inBackground = true
      control?.let {
        it.pause()
        sendEvent("onPausedChange", mapOf("paused" to true))
      }
    }

    OnActivityEntersForeground {
      inBackground = false
      control?.let {
        it.resume()
        sendEvent("onPausedChange", mapOf("paused" to false))
      }
    }

    AsyncFunction("createVideo") { opts: VideoOptionsRecord, promise: Promise ->
      if (control != null) {
        promise.reject("ERR_BUSY", "A video is already being made", null)
        return@AsyncFunction
      }
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.reject("ERR_IO", "No React context", null)
        return@AsyncFunction
      }
      val spec = try {
        VideoSpec(
          audio = File(stripScheme(opts.audio)),
          out = File(stripScheme(opts.out)),
          style = WaveStyle.of(opts.style),
          palette = Palettes.of(opts.palette),
          title = opts.title,
          voiceLabel = opts.voiceLabel,
          watermark = opts.watermark,
        )
      } catch (e: Throwable) {
        promise.reject("ERR_IO", e.message ?: "bad options", e)
        return@AsyncFunction
      }
      val c = RenderControl()
      if (inBackground) c.pause()
      control = c
      val gate = ProgressGate()
      thread(name = "warble-video", isDaemon = true) {
        try {
          val bold = Typeface.createFromAsset(ctx.assets, "warble-video/Figtree-Bold.ttf")
          val semi = Typeface.createFromAsset(ctx.assets, "warble-video/Figtree-SemiBold.ttf")
          val r = VideoMaker(spec, tmpDir(), bold, semi, c) { f ->
            if (gate.pass(f)) sendEvent("onProgress", mapOf("fraction" to f))
          }.run()
          Log.i(TAG, "video ${r.frames} frames ${r.durationMs} ms audio → ${r.bytes} B in ${r.renderMs} ms (rotated=${r.rotated})")
          promise.resolve(
            mapOf("bytes" to r.bytes.toDouble(), "durationMs" to r.durationMs.toDouble(), "renderMs" to r.renderMs.toDouble()),
          )
        } catch (e: VideoMaker.Cancelled) {
          promise.reject("ERR_CANCELLED", "Video cancelled", null)
        } catch (e: VideoMaker.NoSpace) {
          promise.reject("ERR_NO_SPACE", e.message ?: "no space", null)
        } catch (e: Throwable) {
          Log.w(TAG, "video failed", e)
          promise.reject("ERR_IO", e.message ?: e.javaClass.simpleName, e)
        } finally {
          control = null
        }
      }
    }

    /** Plain Function (JS thread), so it is not queued behind the running render. */
    Function("cancelVideo") {
      control?.cancel()
    }

    Function("isRendering") { control != null }
  }

  private fun stripScheme(p: String): String =
    if (p.startsWith("file://")) Uri.decode(p.removePrefix("file://")) else p

  private companion object {
    const val TAG = "WarbleVideo"
  }
}
