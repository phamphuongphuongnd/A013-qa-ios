import AVFoundation
import Foundation

/**
 * iOS recorder (product.md §3.2 / §3.3), same rules as the Android Recorder.kt + RecordSession.kt:
 * AVAudioEngine input tap → converted to mono Float32 at the recording's rate → PCM 16-bit WAV (partial file, header
 * flushed ~once a second and on pause). Elapsed = recorded frames. Interruption began (call, Siri, alarm, another app)
 * → paused 'other_app'; headset / Bluetooth added or removed → paused 'route_changed' (the engine is stopped while
 * paused: the mic is free). 10:00 / < 20 MB / permission gone → stopped + saved; app to background while recording →
 * stopped + saved ('background'); a paused recording stays paused. Logs: none with audio or names.
 */
final class WarbleRecorder {
  static let maxMs = 10 * 60 * 1000
  static let minClipMs = 500
  static let startFreeBytes: Int64 = 60 * 1024 * 1024
  static let stopFreeBytes: Int64 = 20 * 1024 * 1024
  static let silentPeak = 184 // −45 dBFS

  enum State { case idle, recording, paused }

  var onProgress: ((Double, Double) -> Void)?
  var onInterrupted: ((String) -> Void)?
  var onAutoStop: (([String: Any]) -> Void)?

  let store: WarblePartialStore
  private let queue = DispatchQueue(label: "warble.recorder")
  private var engine: AVAudioEngine?
  private var converter: AVAudioConverter?
  private var writer: WarbleWavWriter?
  private var outRel: String?
  private(set) var state: State = .idle
  private var peak = 0
  private var sinceCheck = 0
  private var lastResult: [String: Any]?
  private var observers: [NSObjectProtocol] = []
  private var rate = 44100

  init(docs: URL) { store = WarblePartialStore(docs: docs) }

  static func freeBytes(_ docs: URL) -> Int64 {
    let v = try? docs.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
    return v?.volumeAvailableCapacityForImportantUsage ?? Int64.max
  }

  static var permissionGranted: Bool {
    if #available(iOS 17.0, *) { return AVAudioApplication.shared.recordPermission == .granted }
    return AVAudioSession.sharedInstance().recordPermission == .granted
  }

  private var targetFormat: AVAudioFormat {
    AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(rate), channels: 1, interleaved: false)!
  }

  // MARK: commands (serialised on `queue`)

  func start(out: String) throws {
    try queue.sync {
      if state != .idle { throw WarbleError("io", "already recording") }
      _ = try store.resolve(out)
      if !Self.permissionGranted { throw WarbleError("mic_denied") }
      if Self.freeBytes(store.docs) < Self.startFreeBytes { throw WarbleError("no_space") }
      let session = AVAudioSession.sharedInstance()
      store.rescue()
      do {
        try session.setCategory(.record, mode: .default, options: [.allowBluetooth])
        try? session.setPreferredSampleRate(44100)
        try session.setActive(true, options: [])
      } catch {
        throw WarbleError("mic_busy", "session")
      }
      let hw = session.sampleRate
      rate = (hw > 0 && Int(hw) <= 48000) ? Int(hw.rounded()) : 44100
      try store.begin(out: out, rate: rate)
      writer = try WarbleWavWriter(url: store.partial, rate: rate)
      outRel = out; peak = 0; sinceCheck = 0; lastResult = nil
      do { try startEngine() } catch {
        writer?.close(); writer = nil; store.discard(); outRel = nil
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
        throw error
      }
      state = .recording
      observe()
    }
  }

  func pause() {
    queue.sync { pauseLocked() }
  }

  func resume() throws {
    try queue.sync {
      guard state == .paused else { if state == .idle { throw WarbleError("io", "not recording") }; return }
      if !Self.permissionGranted { throw WarbleError("mic_denied") }
      if Self.freeBytes(store.docs) < Self.stopFreeBytes { throw WarbleError("no_space") }
      do { try AVAudioSession.sharedInstance().setActive(true, options: []) } catch { throw WarbleError("mic_busy", "session") }
      try startEngine()
      state = .recording
    }
  }

  func stop() throws -> [String: Any] {
    try queue.sync {
      if state == .idle {
        if let r = lastResult { return r }
        throw WarbleError("io", "not recording")
      }
      return try endLocked(by: "user")
    }
  }

  func cancel() {
    queue.sync {
      guard state != .idle else { return }
      stopEngine(); writer?.close(); writer = nil
      store.discard()
      cleanupLocked()
    }
  }

  func recover() -> [String: Any]? {
    queue.sync {
      if state == .idle { store.rescue() }
      return store.takeRecovered()
    }
  }

  func onBackground() {
    let r: [String: Any]? = queue.sync {
      guard state == .recording else { return nil }
      return try? endLocked(by: "background")
    }
    if let r { onAutoStop?(r) }
  }

  func onDestroy() {
    queue.sync {
      guard state != .idle else { return }
      stopEngine(); writer?.close(); writer = nil // the partial stays for recover()
      cleanupLocked()
    }
  }

  // MARK: engine

  private func startEngine() throws {
    let e = AVAudioEngine()
    let input = e.inputNode
    let inFormat = input.outputFormat(forBus: 0)
    guard inFormat.sampleRate > 0, inFormat.channelCount > 0, let conv = AVAudioConverter(from: inFormat, to: targetFormat) else {
      throw WarbleError("mic_busy", "no input")
    }
    converter = conv
    input.installTap(onBus: 0, bufferSize: 1024, format: inFormat) { [weak self] buf, _ in
      self?.queue.async { self?.consume(buf) }
    }
    e.prepare()
    do { try e.start() } catch {
      input.removeTap(onBus: 0)
      throw WarbleError("mic_busy", "engine")
    }
    engine = e
  }

  private func stopEngine() {
    guard let e = engine else { return }
    e.inputNode.removeTap(onBus: 0)
    e.stop()
    engine = nil
    converter = nil
  }

  private func consume(_ buf: AVAudioPCMBuffer) {
    guard state == .recording, let conv = converter, let w = writer else { return }
    let ratio = targetFormat.sampleRate / buf.format.sampleRate
    let cap = AVAudioFrameCount(Double(buf.frameLength) * ratio) + 64
    guard let out = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: cap) else { return }
    var fed = false
    var err: NSError?
    conv.convert(to: out, error: &err) { _, status in
      if fed { status.pointee = .noDataNow; return nil }
      fed = true; status.pointee = .haveData; return buf
    }
    let maxFrames = Self.maxMs * rate / 1000
    let n = min(Int(out.frameLength), maxFrames - w.frames)
    guard n > 0, let ch = out.floatChannelData?[0] else { return }
    var pcm = [Int16](repeating: 0, count: n)
    var blockPeak = 0
    for i in 0..<n {
      let s = Int16(max(-1, min(1, ch[i])) * 32767)
      pcm[i] = s
      let a = abs(Int(s)); if a > blockPeak { blockPeak = a }
    }
    do { try pcm.withUnsafeBufferPointer { try w.write($0) } } catch {
      autoStop(Self.freeBytes(store.docs) < Self.stopFreeBytes ? "no_space" : "background"); return
    }
    if blockPeak > peak { peak = blockPeak }
    let db = blockPeak > 0 ? 20 * log10(Double(blockPeak) / 32768) : -120
    onProgress?(max(0, min(1, (db + 60) / 60)), Double(w.frames * 1000 / rate))
    if w.frames >= maxFrames { autoStop("limit"); return }
    sinceCheck += n
    if sinceCheck >= rate {
      sinceCheck = 0
      w.flushHeader()
      if !Self.permissionGranted { autoStop("mic_revoked"); return }
      if Self.freeBytes(store.docs) < Self.stopFreeBytes { autoStop("no_space"); return }
    }
  }

  /** On `queue`. */
  private func autoStop(_ reason: String) {
    guard let r = try? endLocked(by: reason) else { return }
    DispatchQueue.main.async { self.onAutoStop?(r) }
  }

  private func pauseLocked() {
    guard state == .recording else { return }
    stopEngine()
    writer?.flushHeader()
    state = .paused
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func endLocked(by: String) throws -> [String: Any] {
    stopEngine()
    let w = writer
    w?.close(); writer = nil
    let out = outRel ?? ""
    defer { cleanupLocked() }
    let r = try store.finish(out: out, frames: w?.frames ?? 0, rate: rate, peak: peak, by: by)
    lastResult = r
    return r
  }

  private func cleanupLocked() {
    state = .idle; outRel = nil
    for o in observers { NotificationCenter.default.removeObserver(o) }
    observers = []
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  // MARK: interruptions

  private func observe() {
    let nc = NotificationCenter.default
    observers.append(nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
      guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
      self?.interrupt("other_app")
    })
    observers.append(nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] n in
      guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return }
      if reason == .newDeviceAvailable || reason == .oldDeviceUnavailable { self?.interrupt("route_changed") }
    })
    observers.append(nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      self?.interrupt("other_app")
    })
  }

  private func interrupt(_ reason: String) {
    let paused: Bool = queue.sync {
      guard state == .recording else { return false }
      pauseLocked(); return true
    }
    if paused { onInterrupted?(reason) }
  }
}
