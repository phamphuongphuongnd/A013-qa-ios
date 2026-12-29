import ExpoModulesCore
import UIKit

struct VideoOptionsRecord: Record {
  @Field var audio: String = ""
  @Field var out: String = ""
  @Field var style: String = "bars"
  @Field var palette: String = "sunset"
  @Field var title: String? = nil
  @Field var voiceLabel: String? = nil
  @Field var watermark: Bool = true
}

/// Sound-wave video (product.md §3.7). Same contract as Android (WarbleVideoModule.kt): one render at a time, rejects
/// ERR_CANCELLED · ERR_NO_SPACE · ERR_IO · ERR_BUSY, events onProgress {fraction} / onPausedChange {paused}.
/// The encoder may not run in the background on iOS, so the render pauses as soon as the app resigns active.
public class WarbleVideoModule: Module {
  private var control: RenderControl?
  private var inactive = false
  private var observers: [NSObjectProtocol] = []
  private let lock = NSLock()
  private var lastSent = -1.0

  private var tmpDir: URL {
    FileManager.default.temporaryDirectory.appendingPathComponent("warble-video", isDirectory: true)
  }

  private func url(_ p: String) -> URL {
    if p.hasPrefix("file://"), let u = URL(string: p) { return u }
    return URL(fileURLWithPath: p)
  }

  public func definition() -> ModuleDefinition {
    Name("WarbleVideo")
    Events("onProgress", "onPausedChange")

    OnCreate {
      // A render cut short by a killed app left its partial MP4 in tmp (never next to the clip): drop it.
      try? FileManager.default.removeItem(at: self.tmpDir)
      let nc = NotificationCenter.default
      self.observers.append(
        nc.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
          self?.setInactive(true)
        })
      self.observers.append(
        nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
          self?.setInactive(false)
        })
    }

    OnDestroy {
      self.observers.forEach { NotificationCenter.default.removeObserver($0) }
      self.observers.removeAll()
      self.current()?.cancel()
    }

    AsyncFunction("createVideo") { (opts: VideoOptionsRecord, promise: Promise) in
      guard let style = WVStyle(rawValue: opts.style), let palette = WVPalette.of(opts.palette) else {
        promise.reject("ERR_IO", "bad style or palette")
        return
      }
      let c = RenderControl()
      self.lock.lock()
      if self.control != nil {
        self.lock.unlock()
        promise.reject("ERR_BUSY", "A video is already being made")
        return
      }
      self.control = c
      if self.inactive { c.pause() }
      self.lastSent = -1
      self.lock.unlock()

      let spec = VideoSpec(
        audio: self.url(opts.audio), out: self.url(opts.out), style: style, palette: palette, title: opts.title,
        voiceLabel: opts.voiceLabel, watermark: opts.watermark)
      DispatchQueue.global(qos: .userInitiated).async {
        defer {
          self.lock.lock()
          self.control = nil
          self.lock.unlock()
        }
        do {
          let r = try VideoMaker(spec: spec, tmpDir: self.tmpDir, control: c) { f in self.progress(f) }.run()
          promise.resolve([
            "bytes": Double(r.bytes), "durationMs": Double(r.durationMs), "renderMs": Double(r.renderMs),
          ])
        } catch VideoMakerError.cancelled {
          promise.reject("ERR_CANCELLED", "Video cancelled")
        } catch VideoMakerError.noSpace(let m) {
          promise.reject("ERR_NO_SPACE", m)
        } catch VideoMakerError.io(let m) {
          promise.reject("ERR_IO", m)
        } catch {
          promise.reject("ERR_IO", error.localizedDescription)
        }
      }
    }

    Function("cancelVideo") {
      self.current()?.cancel()
    }

    Function("isRendering") { () -> Bool in
      self.current() != nil
    }
  }

  private func current() -> RenderControl? {
    lock.lock()
    defer { lock.unlock() }
    return control
  }

  private func progress(_ f: Double) {
    lock.lock()
    let send = (f >= 1 && lastSent < 1) || f - lastSent >= 0.005
    if send { lastSent = f }
    lock.unlock()
    if send { sendEvent("onProgress", ["fraction": f]) }
  }

  private func setInactive(_ v: Bool) {
    lock.lock()
    inactive = v
    let c = control
    lock.unlock()
    guard let c = c else { return }
    if v { c.pause() } else { c.resume() }
    sendEvent("onPausedChange", ["paused": v])
  }
}
