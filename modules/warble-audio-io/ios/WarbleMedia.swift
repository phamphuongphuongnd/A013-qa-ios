import AVFoundation
import Foundation
import UIKit
import UniformTypeIdentifiers

/**
 * Import (product.md §3.6) with AVAssetReader: audio file or the sound track of a video → mono 44.1 kHz PCM 16-bit WAV,
 * cut at maxMs, via a `.part` file. OGG / Opus: AVFoundation does not read them → 'unsupported' on iOS.
 */
final class WarbleImporter {
  static let outRate = 44100
  private static let knownExts: Set<String> = ["mp3", "m4a", "aac", "wav", "wave", "mp4", "mov", "m4v", "caf", "aif", "aiff", "3gp"]
  private var cancelled = false
  private let lock = NSLock()

  func cancel() { lock.lock(); cancelled = true; lock.unlock() }
  private var isCancelled: Bool { lock.lock(); defer { lock.unlock() }; return cancelled }

  private func url(_ s: String) -> URL { URL(string: s).flatMap { $0.scheme == nil ? nil : $0 } ?? URL(fileURLWithPath: s) }

  private func classify(_ u: URL) -> WarbleError {
    if !FileManager.default.fileExists(atPath: u.path) { return WarbleError("corrupt", "missing") }
    return Self.knownExts.contains(u.pathExtension.lowercased()) ? WarbleError("corrupt", "unreadable") : WarbleError("unsupported")
  }

  private func audioTrack(_ asset: AVURLAsset, _ u: URL) throws -> AVAssetTrack {
    if let t = asset.tracks(withMediaType: .audio).first { return t }
    if !asset.tracks(withMediaType: .video).isEmpty { throw WarbleError("no_audio") }
    throw classify(u)
  }

  func probe(_ uri: String) throws -> [String: Any] {
    let u = url(uri)
    let asset = AVURLAsset(url: u)
    guard asset.isReadable || !asset.tracks.isEmpty else { throw classify(u) }
    _ = try audioTrack(asset, u)
    let ms = CMTimeGetSeconds(asset.duration) * 1000
    guard ms.isFinite, ms > 0 else { throw WarbleError("corrupt", "no duration") }
    let name = u.deletingPathExtension().lastPathComponent.removingPercentEncoding ?? u.deletingPathExtension().lastPathComponent
    return ["durationMs": ms.rounded(), "hasAudio": true, "name": name]
  }

  func importMedia(_ uri: String, out: URL, maxMs: Int, progress: (Double) -> Void) throws -> [String: Any] {
    lock.lock(); cancelled = false; lock.unlock()
    let u = url(uri)
    let asset = AVURLAsset(url: u)
    let track = try audioTrack(asset, u)
    let srcMs = CMTimeGetSeconds(asset.duration) * 1000
    let wantMs = srcMs.isFinite && srcMs > 0 ? min(srcMs, Double(maxMs)) : Double(maxMs)
    let need = Int64(wantMs / 1000 * Double(Self.outRate) * 2) + WarbleRecorder.stopFreeBytes
    if WarbleRecorder.freeBytes(out.deletingLastPathComponent()) < need { throw WarbleError("no_space") }
    let reader: AVAssetReader
    do { reader = try AVAssetReader(asset: asset) } catch { throw classify(u) }
    let settings: [String: Any] = [
      AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: Self.outRate, AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
    ]
    let output = AVAssetReaderAudioMixOutput(audioTracks: [track], audioSettings: settings)
    guard reader.canAdd(output) else { throw WarbleError("unsupported") }
    reader.add(output)
    guard reader.startReading() else { throw classify(u) }
    try FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
    let part = out.appendingPathExtension("part")
    let writer = try WarbleWavWriter(url: part, rate: Self.outRate)
    var ok = false
    defer {
      if reader.status == .reading { reader.cancelReading() }
      if !ok { try? FileManager.default.removeItem(at: part) }
    }
    let maxFrames = maxMs * Self.outRate / 1000
    var full = false
    var last = -1.0
    while !full, let sb = output.copyNextSampleBuffer() {
      if isCancelled { writer.close(); throw WarbleError("cancelled") }
      guard let block = CMSampleBufferGetDataBuffer(sb) else { continue }
      var length = 0
      var ptr: UnsafeMutablePointer<CChar>?
      guard CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &length, dataPointerOut: &ptr) == noErr,
            let p = ptr else { continue }
      let frames = length / 2
      let take = min(frames, maxFrames - writer.frames)
      if take > 0 {
        do {
          try p.withMemoryRebound(to: Int16.self, capacity: frames) { try writer.write(UnsafeBufferPointer(start: $0, count: take)) }
        } catch {
          writer.close()
          throw WarbleRecorder.freeBytes(out.deletingLastPathComponent()) < WarbleRecorder.stopFreeBytes ? WarbleError("no_space") : WarbleError("io", "write")
        }
      }
      if take < frames || writer.frames >= maxFrames { full = true }
      let t = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sb)) * 1000
      if wantMs > 0, t.isFinite {
        let f = max(0, min(1, t / wantMs))
        if f - last >= 0.01 { last = f; progress(f) }
      }
    }
    if reader.status == .failed { writer.close(); throw WarbleError("corrupt", "read failed") }
    writer.close()
    let ms = writer.frames * 1000 / Self.outRate
    if ms < WarbleRecorder.minClipMs { throw WarbleError(ms == 0 ? "corrupt" : "too_short") }
    if FileManager.default.fileExists(atPath: out.path) { try FileManager.default.removeItem(at: out) }
    try FileManager.default.moveItem(at: part, to: out)
    ok = true
    progress(1)
    return ["durationMs": Double(ms), "truncated": full || srcMs > Double(maxMs) + 50]
  }
}

/** WAV → M4A, AAC-LC mono 128 kbps at the WAV's rate. */
enum WarbleEncoder {
  static func encode(wav: URL, out: URL) throws -> Double {
    let input: AVAudioFile
    do { input = try AVAudioFile(forReading: wav) } catch { throw WarbleError("corrupt", "wav") }
    let rate = input.processingFormat.sampleRate
    let settings: [String: Any] = [
      AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 128_000,
    ]
    try FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
    let part = out.deletingPathExtension().appendingPathExtension("part.m4a")
    try? FileManager.default.removeItem(at: part)
    var ok = false
    defer { if !ok { try? FileManager.default.removeItem(at: part) } }
    let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false)!
    do {
      let output = try AVAudioFile(forWriting: part, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
      guard let buf = AVAudioPCMBuffer(pcmFormat: input.processingFormat, frameCapacity: 8192),
            let mbuf = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: 8192) else { throw WarbleError("io", "buffer") }
      while input.framePosition < input.length {
        try input.read(into: buf)
        if buf.frameLength == 0 { break }
        let ch = Int(buf.format.channelCount)
        mbuf.frameLength = buf.frameLength
        for i in 0..<Int(buf.frameLength) {
          var s: Float = 0
          for c in 0..<ch { s += buf.floatChannelData![c][i] }
          mbuf.floatChannelData![0][i] = s / Float(ch)
        }
        try output.write(from: mbuf)
      }
    } catch let e as WarbleError { throw e } catch {
      throw WarbleError("io", "encode")
    }
    if FileManager.default.fileExists(atPath: out.path) { try FileManager.default.removeItem(at: out) }
    try FileManager.default.moveItem(at: part, to: out)
    ok = true
    let attrs = try? FileManager.default.attributesOfItem(atPath: out.path)
    return (attrs?[.size] as? NSNumber)?.doubleValue ?? 0
  }
}

/**
 * Library player (AVAudioPlayer): progress ~10/s, end, interrupted (call / other app, or headphones / Bluetooth going away:
 * route change oldDeviceUnavailable, B-700 — the position is sent once more first). Main thread.
 */
final class WarblePlayer: NSObject, AVAudioPlayerDelegate {
  var onProgress: ((Double, Double) -> Void)?
  var onEnd: (() -> Void)?
  var onInterrupted: (() -> Void)?
  private var player: AVAudioPlayer?
  private var timer: Timer?
  private var observers: [NSObjectProtocol] = []

  override init() {
    super.init()
    let nc = NotificationCenter.default
    observers.append(nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
      guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
      self?.interrupt()
    })
    observers.append(nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] n in
      guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
      self?.interrupt()
    })
  }

  deinit { observers.forEach { NotificationCenter.default.removeObserver($0) } }

  private func interrupt() {
    guard let p = player, p.isPlaying else { return }
    p.pause(); stopTimer()
    onProgress?((p.currentTime * 1000).rounded(), (p.duration * 1000).rounded())
    onInterrupted?()
  }

  func play(_ url: URL, fromMs: Double) throws -> Double {
    stop()
    guard FileManager.default.fileExists(atPath: url.path) else { throw WarbleError("io", "missing file") }
    let p: AVAudioPlayer
    do { p = try AVAudioPlayer(contentsOf: url) } catch { throw WarbleError("corrupt", "player") }
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [])
    try? AVAudioSession.sharedInstance().setActive(true, options: [])
    p.delegate = self
    p.prepareToPlay()
    if fromMs > 0 { p.currentTime = min(fromMs / 1000, max(p.duration - 0.001, 0)) }
    p.play()
    player = p
    startTimer()
    return (p.duration * 1000).rounded()
  }

  func pause() { player?.pause(); stopTimer() }

  func stop() {
    stopTimer()
    player?.stop(); player = nil
  }

  func seek(_ ms: Double) {
    guard let p = player else { return }
    p.currentTime = max(0, min(ms / 1000, p.duration))
    onProgress?((p.currentTime * 1000).rounded(), (p.duration * 1000).rounded())
  }

  func audioPlayerDidFinishPlaying(_ p: AVAudioPlayer, successfully _: Bool) {
    stopTimer()
    onProgress?((p.duration * 1000).rounded(), (p.duration * 1000).rounded())
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    onEnd?()
  }

  private func startTimer() {
    stopTimer()
    timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
      guard let p = self?.player, p.isPlaying else { return }
      self?.onProgress?((p.currentTime * 1000).rounded(), (p.duration * 1000).rounded())
    }
  }

  private func stopTimer() { timer?.invalidate(); timer = nil }
}

/** System "Save to Files" sheet (export a copy). Resolves true when saved, false when cancelled. */
final class WarbleFilesExporter: NSObject, UIDocumentPickerDelegate {
  private var done: ((Bool) -> Void)?
  private var temp: URL?

  func present(file: URL, name: String, from vc: UIViewController, done: @escaping (Bool) -> Void) throws {
    guard FileManager.default.fileExists(atPath: file.path) else { throw WarbleError("io", "missing file") }
    let safe = name.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_").trimmingCharacters(in: .whitespaces)
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("save-to-files-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let copy = dir.appendingPathComponent((safe.isEmpty ? "Warblebox" : safe) + "." + file.pathExtension)
    try FileManager.default.copyItem(at: file, to: copy)
    temp = dir
    self.done = done
    let picker = UIDocumentPickerViewController(forExporting: [copy], asCopy: true)
    picker.delegate = self
    vc.present(picker, animated: true)
  }

  func documentPicker(_: UIDocumentPickerViewController, didPickDocumentsAt _: [URL]) { finish(true) }
  func documentPickerWasCancelled(_: UIDocumentPickerViewController) { finish(false) }

  private func finish(_ saved: Bool) {
    if let t = temp { try? FileManager.default.removeItem(at: t) }
    temp = nil
    let d = done; done = nil
    d?(saved)
  }
}
