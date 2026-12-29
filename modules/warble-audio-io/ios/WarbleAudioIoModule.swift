import AVFoundation
import ExpoModulesCore

/**
 * Expo bridge for src/engine/audioIO.ts (iOS). Paths are relative to the Documents folder (= expo-file-system
 * Paths.document). Rejections carry the EngineErrorCode of src/engine/types.ts as `code`.
 */
public class WarbleAudioIoModule: Module {
  private lazy var docs: URL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
  private lazy var recorder: WarbleRecorder = {
    let r = WarbleRecorder(docs: docs)
    r.onProgress = { [weak self] level, ms in self?.sendEvent("progress", ["level": level, "elapsedMs": ms]) }
    r.onInterrupted = { [weak self] reason in self?.sendEvent("interrupted", ["reason": reason]) }
    r.onAutoStop = { [weak self] result in self?.sendEvent("autoStop", result) }
    return r
  }()
  private let importer = WarbleImporter()
  private lazy var player: WarblePlayer = {
    let p = WarblePlayer()
    p.onProgress = { [weak self] pos, dur in self?.sendEvent("playProgress", ["positionMs": pos, "durationMs": dur]) }
    p.onEnd = { [weak self] in self?.sendEvent("playEnd", [:]) }
    p.onInterrupted = { [weak self] in self?.sendEvent("playInterrupted", [:]) }
    return p
  }()
  private var exporter: WarbleFilesExporter?
  private let work = DispatchQueue(label: "warble.audio-io.work", qos: .userInitiated, attributes: .concurrent)

  private static func coded(_ e: Error) -> Exception {
    if let w = e as? WarbleError { return Exception(name: "WarbleAudioIoError", description: w.message, code: w.code) }
    return Exception(name: "WarbleAudioIoError", description: String(describing: type(of: e)), code: "io")
  }

  private func engine<T>(_ body: () throws -> T) throws -> T {
    do { return try body() } catch { throw Self.coded(error) }
  }

  /** Long jobs off the shared module queue (import / encode / rescue scan). */
  private func background(_ promise: Promise, _ body: @escaping () throws -> Any?) {
    work.async {
      do { promise.resolve(try body()) } catch { promise.reject(Self.coded(error)) }
    }
  }

  private func permission() -> [String: Any] {
    let status: String
    if #available(iOS 17.0, *) {
      switch AVAudioApplication.shared.recordPermission {
      case .granted: status = "granted"
      case .denied: status = "denied"
      default: status = "undetermined"
      }
    } else {
      switch AVAudioSession.sharedInstance().recordPermission {
      case .granted: status = "granted"
      case .denied: status = "denied"
      default: status = "undetermined"
      }
    }
    return ["status": status, "canAskAgain": status != "denied"]
  }

  public func definition() -> ModuleDefinition {
    Name("WarbleAudioIo")

    Events("progress", "interrupted", "autoStop", "importProgress", "playProgress", "playEnd", "playInterrupted")

    AsyncFunction("getMicPermission") { () -> [String: Any] in self.permission() }
    AsyncFunction("requestMicPermission") { (promise: Promise) in
      let done: (Bool) -> Void = { _ in promise.resolve(self.permission()) }
      if #available(iOS 17.0, *) { AVAudioApplication.requestRecordPermission(completionHandler: done) }
      else { AVAudioSession.sharedInstance().requestRecordPermission(done) }
    }

    AsyncFunction("startRecording") { (out: String) in try self.engine { try self.recorder.start(out: out) } }
    AsyncFunction("pauseRecording") { self.recorder.pause() }
    AsyncFunction("resumeRecording") { try self.engine { try self.recorder.resume() } }
    AsyncFunction("stopRecording") { () -> [String: Any] in try self.engine { try self.recorder.stop() } }
    AsyncFunction("cancelRecording") { self.recorder.cancel() }
    AsyncFunction("recoverPartial") { (promise: Promise) in self.background(promise) { self.recorder.recover() } }

    OnAppEntersBackground { self.recorder.onBackground() }
    OnDestroy {
      self.recorder.onDestroy()
      self.importer.cancel()
    }

    AsyncFunction("probeMedia") { (uri: String, promise: Promise) in self.background(promise) { try self.importer.probe(uri) } }
    AsyncFunction("importMedia") { (uri: String, out: String, maxMs: Double, promise: Promise) in
      self.background(promise) {
        let dest = try self.recorder.store.resolve(out)
        return try self.importer.importMedia(uri, out: dest, maxMs: Int(maxMs)) { f in self.sendEvent("importProgress", ["fraction": f]) }
      }
    }
    Function("cancelImport") { self.importer.cancel() }

    AsyncFunction("encodeM4a") { (wav: String, out: String, promise: Promise) in
      self.background(promise) {
        if WarbleRecorder.freeBytes(self.docs) < WarbleRecorder.stopFreeBytes { throw WarbleError("no_space") }
        let bytes = try WarbleEncoder.encode(wav: try self.recorder.store.resolve(wav), out: try self.recorder.store.resolve(out))
        return ["bytes": bytes]
      }
    }

    AsyncFunction("play") { (file: String, fromMs: Double) -> [String: Any] in
      try self.engine { ["durationMs": try self.player.play(try self.recorder.store.resolve(file), fromMs: fromMs)] }
    }.runOnQueue(.main)
    AsyncFunction("pause") { self.player.pause() }.runOnQueue(.main)
    AsyncFunction("stop") { self.player.stop() }.runOnQueue(.main)
    AsyncFunction("seek") { (ms: Double) in self.player.seek(ms) }.runOnQueue(.main)

    Function("canSaveAsSound") { false }
    AsyncFunction("saveAsSound") { (_: String, _: String, _: String) in
      throw Exception(name: "WarbleAudioIoError", description: "Ringtones are Android only", code: "unsupported")
    }
    Function("openSoundSettings") {}
    AsyncFunction("saveToFiles") { (file: String, name: String, promise: Promise) in
      do {
        guard let vc = self.appContext?.utilities?.currentViewController() else { throw WarbleError("io", "no view controller") }
        let ex = WarbleFilesExporter()
        self.exporter = ex
        try ex.present(file: try self.recorder.store.resolve(file), name: name, from: vc) { saved in
          self.exporter = nil
          promise.resolve(saved)
        }
      } catch {
        promise.reject(Self.coded(error))
      }
    }.runOnQueue(.main)

    AsyncFunction("freeBytes") { () -> Double in Double(WarbleRecorder.freeBytes(self.docs)) }
  }
}
