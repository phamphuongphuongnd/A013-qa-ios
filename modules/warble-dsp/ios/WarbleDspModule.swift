import ExpoModulesCore

/// VoiceSettings flattened by src/engine/dsp.ts (toNative).
struct SettingsRecord: Record {
  @Field var effects: [String] = []
  @Field var params: [Double] = []
  @Field var ambience: String = "none"
  @Field var ambienceLevel: Double = 0
}

private func dspException(_ code: String, _ reason: String) -> Exception {
  Exception(name: "WarbleDspError", description: reason, code: code)
}

/// JS face of the DSP core (same surface as android/…/WarbleDspModule.kt). Only src/engine/dsp.ts calls this.
public final class WarbleDspModule: Module {
  private lazy var cacheDir: URL = FileManager.default.temporaryDirectory.appendingPathComponent("warble-dsp", isDirectory: true)
  private lazy var documentDir: URL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

  private lazy var player = PreviewPlayer(
    cacheDir: cacheDir,
    events: PreviewPlayer.Events(
      progress: { [weak self] pos, rendered, dur in
        self?.sendEvent("onPreviewProgress", ["positionMs": pos, "renderedMs": rendered, "durationMs": dur])
      },
      ended: { [weak self] in self?.sendEvent("onPreviewEnd", [:]) },
      error: { [weak self] code in self?.sendEvent("onPreviewError", ["code": code]) },
      interrupted: { [weak self] in self?.sendEvent("onPreviewInterrupted", [:]) }))

  /// RelPath (app document dir, src/db/schema.ts rule) or an absolute path / file:// URI.
  private func path(_ p: String) -> String {
    if p.hasPrefix("file://"), let u = URL(string: p) { return u.path }
    if p.hasPrefix("/") { return p }
    return documentDir.appendingPathComponent(p).path
  }

  private func settings(_ r: SettingsRecord?) throws -> NativeSettings {
    guard let r else { return NativeSettings.original() }
    do {
      return try NativeSettings(effects: r.effects, params: r.params, ambience: r.ambience, level: r.ambienceLevel)
    } catch let f as DspFailure {
      throw dspException(f.code, f.reason)
    }
  }

  public func definition() -> ModuleDefinition {
    Name("WarbleDsp")
    Events("onPreviewProgress", "onPreviewEnd", "onPreviewError", "onPreviewInterrupted", "onRenderProgress")

    OnCreate {
      // Left-over preview buffers of a killed process (product.md §3.5: the render cache is temporary).
      try? FileManager.default.removeItem(at: self.cacheDir)
    }
    OnDestroy { self.player.stop() }

    AsyncFunction("startPreview") { (source: String, s: SettingsRecord?, fromMs: Double) -> [String: Double] in
      do {
        return ["durationMs": try self.player.start(src: self.path(source), settings: try self.settings(s), fromMs: fromMs)]
      } catch let f as DspFailure {
        throw dspException(f.code, f.reason)
      }
    }
    Function("pausePreview") { self.player.pause() }
    Function("resumePreview") { self.player.resume() }
    Function("seekPreview") { (ms: Double) in self.player.seek(ms: ms) }
    Function("stopPreview") { self.player.stop() }
    Function("previewStats") { () -> [String: Double] in
      ["firstAudioMs": self.player.lastFirstAudioMs.get(), "firstChunkMs": self.player.lastFirstChunkMs]
    }

    AsyncFunction("renderToWav") { (source: String, s: SettingsRecord, out: String, jobId: Int) -> [String: Double] in
      let outPath = self.path(out)
      try? FileManager.default.createDirectory(
        at: URL(fileURLWithPath: outPath).deletingLastPathComponent(), withIntermediateDirectories: true)
      let ns = try self.settings(s)
      final class Ctx { let send: (Double) -> Void; init(_ s: @escaping (Double) -> Void) { send = s } }
      let ctx = Ctx { [weak self] f in self?.sendEvent("onRenderProgress", ["jobId": jobId, "fraction": f]) }
      var frames: Int64 = 0
      var rate: Int32 = 0
      let err = wb_render_wav(self.path(source), &ns.raw, outPath, { c, f in
        Unmanaged<Ctx>.fromOpaque(c!).takeUnretainedValue().send(f)
      }, Unmanaged.passUnretained(ctx).toOpaque(), &frames, &rate)
      withExtendedLifetime(ctx) {}
      if err != 0 { throw dspException(dspErrorCode(err), "renderToWav") }
      return ["durationMs": Double(frames) * 1000 / Double(max(rate, 1))]
    }
    Function("cancelRender") { wb_cancel_renders() }

    AsyncFunction("peaks") { (source: String, buckets: Int) -> [Double] in
      let n = min(max(buckets, 0), 100_000)
      var v = [Float](repeating: 0, count: n)
      let err = wb_peaks(self.path(source), Int32(n), &v)
      if err != 0 { throw dspException(dspErrorCode(err), "peaks") }
      return v.map { Double($0) }
    }

    AsyncFunction("outputDurationMs") { (source: String, s: SettingsRecord?) -> Double in
      let ns = try self.settings(s)
      var rate: Int32 = 0
      var err: Int32 = 0
      let f = wb_output_frames(self.path(source), &ns.raw, &rate, &err)
      if err != 0 { throw dspException(dspErrorCode(err), "outputDurationMs") }
      return Double(f) * 1000 / Double(max(rate, 1))
    }
  }
}
