import AVFoundation
import Foundation
import os

/// Small lock-protected box (the render callback writes, the timer queue reads; critical sections are a few instructions).
final class Locked<T>: @unchecked Sendable {
  private var lock = os_unfair_lock()
  private var value: T
  init(_ v: T) { value = v }
  func get() -> T { os_unfair_lock_lock(&lock); defer { os_unfair_lock_unlock(&lock) }; return value }
  func set(_ v: T) { os_unfair_lock_lock(&lock); value = v; os_unfair_lock_unlock(&lock) }
  func update(_ f: (inout T) -> Void) { os_unfair_lock_lock(&lock); f(&value); os_unfair_lock_unlock(&lock) }
}

struct DspFailure: Error {
  let code: String
  let reason: String
}

/// engine.h WB_ERR_* → src/engine/types.ts EngineErrorCode (same table as Android DspLogic.errorCode).
func dspErrorCode(_ err: Int32) -> String {
  switch err {
  case 2: return "corrupt"
  case 3: return "no_space"
  case 4: return "cancelled"
  default: return "io"
  }
}

/// Owns the C strings a wb_settings points at.
final class NativeSettings {
  private var names: [UnsafeMutablePointer<CChar>] = []
  private var ambience: UnsafeMutablePointer<CChar>
  var raw = wb_settings()

  /// effects: 0–2 ids · params: pitch, speed, echo, volume per layer (clamped like Android DspLogic.settings).
  init(effects: [String], params: [Double], ambience amb: String, level: Double) throws {
    guard effects.count <= 2, params.count == effects.count * 4 else {
      throw DspFailure(code: "io", reason: "malformed settings")
    }
    ambience = strdup(amb)
    raw.layer_count = Int32(effects.count)
    raw.ambience = UnsafePointer(ambience)
    raw.ambience_level = Float(min(max(level, 0), 1))
    var layers: [wb_layer] = []
    for (i, e) in effects.enumerated() {
      let n = strdup(e)!
      names.append(n)
      layers.append(wb_layer(
        effect: UnsafePointer(n),
        pitch: Float(min(max(params[4 * i], -12), 12)),
        speed: Float(min(max(params[4 * i + 1], 0.5), 2)),
        echo: Float(min(max(params[4 * i + 2], 0), 1)),
        volume: Float(min(max(params[4 * i + 3], 0), 2))))
    }
    if layers.count > 0 { raw.layers.0 = layers[0] }
    if layers.count > 1 { raw.layers.1 = layers[1] }
  }

  static func original() -> NativeSettings {
    // swiftlint:disable:next force_try
    return try! NativeSettings(effects: [], params: [], ambience: "none", level: 0)
  }

  deinit {
    names.forEach { free($0) }
    free(ambience)
  }
}

/// Studio preview (product.md §3.4): the native player renders in chunks on its own thread; an AVAudioSourceNode pulls what
/// is ready (silence while the next chunk is still rendering). One preview at a time; start() replaces it.
/// Headphones / Bluetooth going away (route change oldDeviceUnavailable) pauses it and reports `interrupted`; resume()
/// goes on from there (B-700, same as Android).
final class PreviewPlayer: @unchecked Sendable {
  struct Events {
    var progress: (_ positionMs: Double, _ renderedMs: Double, _ durationMs: Double) -> Void
    var ended: () -> Void
    var error: (_ code: String) -> Void
    var interrupted: () -> Void = {}
  }

  private let cacheDir: URL
  private let events: Events
  private let queue = DispatchQueue(label: "warble.preview")
  private var session: Session?
  private var counter = 0
  private(set) var lastFirstAudioMs = Locked<Double>(-1)
  private(set) var lastFirstChunkMs: Double = -1

  private var routeObserver: NSObjectProtocol?

  init(cacheDir: URL, events: Events) {
    self.cacheDir = cacheDir
    self.events = events
    // Main queue: start() runs off the main thread and the sync Functions on the JS thread, so queue.sync cannot wait on us.
    routeObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
    ) { [weak self] n in
      guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
      self?.interrupt()
    }
  }

  deinit { if let o = routeObserver { NotificationCenter.default.removeObserver(o) } }

  private func interrupt() {
    let paused: Bool = queue.sync {
      guard let s = session, !s.isPaused else { return false }
      s.pause()
      return true
    }
    if paused { events.interrupted() }
  }

  /// Returns the output length in ms.
  func start(src: String, settings: NativeSettings, fromMs: Double) throws -> Double {
    let t0 = DispatchTime.now().uptimeNanoseconds
    return try queue.sync {
      retire()
      try? FileManager.default.createDirectory(at: cacheDir, withIntermediateDirectories: true)
      counter += 1
      let cache = cacheDir.appendingPathComponent("preview-\(counter).pcm").path
      var rate: Int32 = 0
      var err: Int32 = 0
      let full = wb_output_frames(src, &settings.raw, &rate, &err)
      if err != 0 { throw DspFailure(code: dspErrorCode(err), reason: "open \(src)") }
      let start = min(Int64((max(fromMs, 0) * Double(rate) / 1000).rounded()), full)
      guard let h = wb_player_open(src, &settings.raw, start, cache, &err), err == 0 else {
        throw DspFailure(code: dspErrorCode(err), reason: "open \(src)")
      }
      lastFirstAudioMs.set(-1)
      let s = Session(handle: h, t0: t0, events: events, firstAudio: lastFirstAudioMs) { [weak self] ms in
        self?.lastFirstChunkMs = ms
      }
      try s.begin()
      session = s
      return Double(s.total) * 1000 / Double(s.rate)
    }
  }

  func pause() { queue.sync { session?.pause() } }
  func resume() { queue.sync { session?.resume() } }
  func seek(ms: Double) { queue.sync { session?.seek(ms: ms) } }
  func stop() { queue.sync { retire() } }

  /// The old preview goes quiet at once; its engine / native player are torn down off this queue so the next preview's first
  /// sound does not wait for them (same as Android PreviewPlayer.stopLocked).
  private func retire() {
    guard let old = session else { return }
    session = nil
    old.pause()
    DispatchQueue.global(qos: .utility).async { old.end() }
  }

  private final class Session: @unchecked Sendable {
    let h: OpaquePointer
    let rate: Int
    let total: Int64
    private let t0: UInt64
    private let events: Events
    private let firstAudio: Locked<Double>
    private let onFirstChunk: (Double) -> Void
    private let engine = AVAudioEngine()
    private var node: AVAudioSourceNode?
    private var timer: DispatchSourceTimer?
    private let timerQueue = DispatchQueue(label: "warble.preview.timer")
    // played = base + delivered; reset on seek
    private let state = Locked<(base: Int64, delivered: Int64, ended: Bool, failed: Int32)>((0, 0, false, 0))
    private var paused = false
    var isPaused: Bool { paused }
    private var endReported = false
    private let scratch = UnsafeMutablePointer<Int16>.allocate(capacity: 4096)

    init(handle: OpaquePointer, t0: UInt64, events: Events, firstAudio: Locked<Double>, onFirstChunk: @escaping (Double) -> Void) {
      h = handle
      rate = Int(wb_player_rate(handle))
      total = wb_player_total(handle)
      self.t0 = t0
      self.events = events
      self.firstAudio = firstAudio
      self.onFirstChunk = onFirstChunk
      state.set((wb_player_position(handle), 0, false, 0))
    }

    func begin() throws {
      let audio = AVAudioSession.sharedInstance()
      if audio.category != .playAndRecord { try? audio.setCategory(.playback, mode: .default) }
      try? audio.setActive(true)
      guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(rate), channels: 1, interleaved: false) else {
        throw DspFailure(code: "io", reason: "audio format")
      }
      let src = AVAudioSourceNode(format: format) { [unowned self] _, _, frameCount, abl -> OSStatus in
        self.render(frameCount: Int(frameCount), abl: abl)
        return noErr
      }
      node = src
      engine.attach(src)
      engine.connect(src, to: engine.mainMixerNode, format: format)
      do { try engine.start() } catch { throw DspFailure(code: "io", reason: "audio engine: \(error)") }
      let t = DispatchSource.makeTimerSource(queue: timerQueue)
      t.schedule(deadline: .now() + .milliseconds(100), repeating: .milliseconds(100))
      t.setEventHandler { [weak self] in self?.tick() }
      t.resume()
      timer = t
    }

    /// Audio thread: never blocks (wb_player_pull uses try_lock + pread of rendered data).
    private func render(frameCount: Int, abl: UnsafeMutablePointer<AudioBufferList>) {
      let buffers = UnsafeMutableAudioBufferListPointer(abl)
      guard let out = buffers[0].mData?.assumingMemoryBound(to: Float.self) else { return }
      var done = 0
      var got = 0
      while done < frameCount {
        let k = Int(wb_player_pull(h, scratch, Int32(min(4096, frameCount - done))))
        if k <= 0 {
          if k == -1 { state.update { $0.ended = true } }
          if k == -2 { state.update { $0.failed = 1 } }
          break
        }
        for i in 0..<k { out[done + i] = Float(scratch[i]) / 32768 }
        done += k
        got += k
      }
      for i in done..<frameCount { out[i] = 0 }
      if got > 0 {
        state.update { $0.delivered += Int64(got) }
        if firstAudio.get() < 0 {
          firstAudio.set(Double(DispatchTime.now().uptimeNanoseconds - t0) / 1e6)
        }
      }
    }

    private func tick() {
      let s = state.get()
      if s.failed != 0 {
        timer?.cancel()
        events.error(dspErrorCode(wb_player_error(h)))
        return
      }
      let chunk = wb_player_first_chunk_ms(h)
      if chunk >= 0 { onFirstChunk(chunk) }
      let pos = min(s.base + s.delivered, total)
      events.progress(Double(pos) * 1000 / Double(rate), Double(wb_player_rendered(h)) * 1000 / Double(rate), Double(total) * 1000 / Double(rate))
      if s.ended && !endReported {
        endReported = true
        events.ended()
      }
    }

    func pause() {
      paused = true
      engine.pause()
    }

    func resume() {
      paused = false
      try? engine.start()
    }

    func seek(ms: Double) {
      let frame = min(Int64((max(ms, 0) * Double(rate) / 1000).rounded()), total)
      wb_player_seek(h, frame)
      state.set((wb_player_position(h), 0, false, 0))
      timerQueue.async { self.endReported = false }
    }

    func end() {
      timer?.cancel()
      timer = nil
      engine.stop()
      if let n = node { engine.detach(n) }
      wb_player_close(h)
      scratch.deallocate()
    }
  }
}
