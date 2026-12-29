import AVFoundation
import CoreMedia
import Foundation

enum VideoMakerError: Error {
  case cancelled
  case noSpace(String)
  case io(String)
}

/// Cancel / pause shared between JS, the app lifecycle and the render queue.
final class RenderControl {
  private let cond = NSCondition()
  private(set) var cancelled = false
  private(set) var paused = false

  func cancel() { cond.lock(); cancelled = true; cond.broadcast(); cond.unlock() }
  func pause() { cond.lock(); paused = true; cond.unlock() }
  func resume() { cond.lock(); paused = false; cond.broadcast(); cond.unlock() }

  func checkpoint() throws {
    cond.lock()
    while paused && !cancelled { _ = cond.wait(until: Date().addingTimeInterval(0.5)) }
    let c = cancelled
    cond.unlock()
    if c { throw VideoMakerError.cancelled }
  }
}

struct VideoSpec {
  let audio: URL
  let out: URL
  let style: WVStyle
  let palette: WVPalette
  let title: String?
  let voiceLabel: String?
  let watermark: Bool
}

/// Clip audio → MP4 (H.264 720 × 1280 30 fps + AAC-LC 128 kbps) with AVAssetWriter. Pass 1 reads the audio for the
/// loudness per frame; pass 2 appends the decoded PCM (the writer encodes AAC) interleaved with the drawn frames.
/// Written to a temp file, moved to `out` only when complete.
final class VideoMaker {
  /// Same target as Android (core/Space.kt VIDEO_BPS); Apple's encoder keeps to its average.
  static let videoBps = 1_500_000
  static let audioBps = 128_000
  static let reserveBytes: Int64 = 20 * 1024 * 1024
  static let pass1Share = 0.05

  private let spec: VideoSpec
  private let tmpDir: URL
  private let control: RenderControl
  private let onProgress: (Double) -> Void

  init(spec: VideoSpec, tmpDir: URL, control: RenderControl, onProgress: @escaping (Double) -> Void) {
    self.spec = spec
    self.tmpDir = tmpDir
    self.control = control
    self.onProgress = onProgress
  }

  struct Result { let bytes: Int64; let durationMs: Int64; let renderMs: Int64 }

  static func estimateBytes(durationSec: Double) -> Int64 {
    Int64(durationSec * Double(videoBps + audioBps) / 8 * 1.15) + 1024 * 1024
  }

  private static func freeBytes(_ url: URL) -> Int64 {
    let v = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
    return v?.volumeAvailableCapacityForImportantUsage ?? Int64.max
  }

  private func pcmSettings(channels: Int) -> [String: Any] {
    [
      AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false,
      AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
      AVSampleRateKey: 44100, AVNumberOfChannelsKey: channels,
    ]
  }

  private func openReader(_ asset: AVURLAsset, channels: Int) throws -> (AVAssetReader, AVAssetReaderTrackOutput) {
    guard let track = asset.tracks(withMediaType: .audio).first else { throw VideoMakerError.io("no audio track") }
    let reader = try AVAssetReader(asset: asset)
    let out = AVAssetReaderTrackOutput(track: track, outputSettings: pcmSettings(channels: channels))
    out.alwaysCopiesSampleData = false
    reader.add(out)
    guard reader.startReading() else { throw VideoMakerError.io("reader: \(reader.error?.localizedDescription ?? "?")") }
    return (reader, out)
  }

  private func sourceChannels(_ asset: AVURLAsset) -> Int {
    guard let track = asset.tracks(withMediaType: .audio).first,
      let desc = track.formatDescriptions.first,
      let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(desc as! CMAudioFormatDescription)
    else { return 1 }
    return max(1, min(2, Int(asbd.pointee.mChannelsPerFrame)))
  }

  /// Interleaved Int16 samples of a sample buffer (copied out).
  private func samples(_ sb: CMSampleBuffer) -> [Int16] {
    guard let block = CMSampleBufferGetDataBuffer(sb) else { return [] }
    let len = CMBlockBufferGetDataLength(block)
    var out = [Int16](repeating: 0, count: len / 2)
    _ = out.withUnsafeMutableBytes { CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: len, destination: $0.baseAddress!) }
    return out
  }

  func run() throws -> Result {
    let t0 = Date()
    let fm = FileManager.default
    try? fm.removeItem(at: tmpDir)
    try fm.createDirectory(at: tmpDir, withIntermediateDirectories: true)
    let tmp = tmpDir.appendingPathComponent("render.mp4")
    var writer: AVAssetWriter?
    var ok = false
    defer {
      if !ok {
        writer?.cancelWriting()
        try? fm.removeItem(at: tmp)
      }
      try? fm.removeItem(at: tmpDir)
    }
    do {
      let asset = AVURLAsset(url: spec.audio)
      let channels = sourceChannels(asset)

      // ── Pass 1: loudness ────────────────────────────────────────────────
      var env = WVEnvelope(sampleRate: 44100, channels: channels, fps: Int(WVLayout.fps))
      let known = CMTimeGetSeconds(asset.duration)
      do {
        let (reader, out) = try openReader(asset, channels: channels)
        while let sb = out.copyNextSampleBuffer() {
          try control.checkpoint()
          let s = samples(sb)
          if !s.isEmpty { s.withUnsafeBufferPointer { env.add($0.baseAddress!, s.count) } }
          if known > 0 { onProgress(VideoMaker.pass1Share * min(1, Double(env.consumed) / 44100 / known)) }
        }
        if reader.status == .failed { throw VideoMakerError.io("read: \(reader.error?.localizedDescription ?? "?")") }
      }
      let sampleFrames = env.consumed
      if sampleFrames <= 0 { throw VideoMakerError.io("no audio samples") }
      let levels = WVEnvelope.levels(env.finish())
      let durationSec = Double(sampleFrames) / 44100
      let frames = max(1, Int(ceil(durationSec * Double(WVLayout.fps))))
      if VideoMaker.freeBytes(tmpDir) < VideoMaker.estimateBytes(durationSec: durationSec) + VideoMaker.reserveBytes {
        throw VideoMakerError.noSpace("not enough space for the video")
      }

      // ── Writer ──────────────────────────────────────────────────────────
      let w = try AVAssetWriter(outputURL: tmp, fileType: .mp4)
      writer = w
      let vIn = AVAssetWriterInput(
        mediaType: .video,
        outputSettings: [
          AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: WVLayout.W, AVVideoHeightKey: WVLayout.H,
          AVVideoCompressionPropertiesKey: [
            AVVideoAverageBitRateKey: VideoMaker.videoBps, AVVideoExpectedSourceFrameRateKey: Int(WVLayout.fps),
            AVVideoMaxKeyFrameIntervalKey: Int(WVLayout.fps) * 2,
            AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
          ],
        ])
      vIn.expectsMediaDataInRealTime = false
      let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: vIn,
        sourcePixelBufferAttributes: [
          kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
          kCVPixelBufferWidthKey as String: WVLayout.W, kCVPixelBufferHeightKey as String: WVLayout.H,
        ])
      let aIn = AVAssetWriterInput(
        mediaType: .audio,
        outputSettings: [
          AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: channels,
          AVEncoderBitRateKey: VideoMaker.audioBps,
        ])
      aIn.expectsMediaDataInRealTime = false
      guard w.canAdd(vIn), w.canAdd(aIn) else { throw VideoMakerError.io("writer refuses the inputs") }
      w.add(vIn)
      w.add(aIn)
      guard w.startWriting() else { throw writerError(w) }
      w.startSession(atSourceTime: .zero)

      let renderer = WaveRenderer(
        style: spec.style, palette: spec.palette, title: spec.title, voiceLabel: spec.voiceLabel,
        watermark: spec.watermark)

      // ── Pass 2 ──────────────────────────────────────────────────────────
      let (reader2, aOut) = try openReader(asset, channels: channels)
      var audioDone = false
      var audioPtsSec = 0.0
      /// Appends audio while the input takes it and it is not more than `lead` s ahead of `untilSec`.
      func feedAudio(untilSec: Double, lead: Double = 1.0) throws {
        while !audioDone && aIn.isReadyForMoreMediaData && audioPtsSec < untilSec + lead {
          guard let sb = aOut.copyNextSampleBuffer() else {
            if reader2.status == .failed { throw VideoMakerError.io("read: \(reader2.error?.localizedDescription ?? "?")") }
            audioDone = true
            aIn.markAsFinished()
            break
          }
          let end = CMTimeAdd(CMSampleBufferGetPresentationTimeStamp(sb), CMSampleBufferGetDuration(sb))
          audioPtsSec = CMTimeGetSeconds(end)
          if !aIn.append(sb) { throw writerError(w) }
        }
      }

      for i in 0..<frames {
        try control.checkpoint()
        let until = Double(i + 1) / Double(WVLayout.fps)
        try feedAudio(untilSec: until)
        // The writer interleaves: video may wait for audio — keep feeding audio while waiting.
        var spins = 0
        while !vIn.isReadyForMoreMediaData {
          if w.status == .failed { throw writerError(w) }
          try control.checkpoint()
          try feedAudio(untilSec: until, lead: 2.0)
          usleep(1000)
          spins += 1
          if spins > 20_000 { throw VideoMakerError.io("video input stuck") }
        }
        guard let pool = adaptor.pixelBufferPool else { throw writerError(w) }
        var pbOut: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pbOut)
        guard let pb = pbOut else { throw VideoMakerError.io("no pixel buffer") }
        _ = renderer.render(into: pb, levels: levels, frame: i, fraction: CGFloat(i + 1) / CGFloat(frames))
        if !adaptor.append(pb, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: WVLayout.fps)) {
          throw writerError(w)
        }
        onProgress(VideoMaker.pass1Share + (1 - VideoMaker.pass1Share - 0.01) * Double(i + 1) / Double(frames))
      }
      vIn.markAsFinished()
      var spins = 0
      while !audioDone {
        try control.checkpoint()
        try feedAudio(untilSec: .greatestFiniteMagnitude, lead: 0)
        if !audioDone {
          usleep(1000)
          spins += 1
          if spins > 20_000 { throw VideoMakerError.io("audio input stuck") }
        }
      }
      let done = DispatchSemaphore(value: 0)
      w.finishWriting { done.signal() }
      done.wait()
      guard w.status == .completed else { throw writerError(w) }

      try? fm.createDirectory(at: spec.out.deletingLastPathComponent(), withIntermediateDirectories: true)
      try? fm.removeItem(at: spec.out)
      try fm.moveItem(at: tmp, to: spec.out)
      ok = true
      onProgress(1)
      let bytes = (try? fm.attributesOfItem(atPath: spec.out.path)[.size] as? NSNumber)?.int64Value ?? 0
      return Result(
        bytes: bytes, durationMs: Int64(durationSec * 1000), renderMs: Int64(Date().timeIntervalSince(t0) * 1000))
    } catch VideoMakerError.cancelled {
      throw VideoMakerError.cancelled
    } catch let e as VideoMakerError {
      if control.cancelled { throw VideoMakerError.cancelled }
      throw e
    } catch {
      if control.cancelled { throw VideoMakerError.cancelled }
      throw classify(error)
    }
  }

  private func writerError(_ w: AVAssetWriter) -> VideoMakerError {
    if control.cancelled { return .cancelled }
    if let e = w.error { return classify(e) }
    return .io("writer status \(w.status.rawValue)")
  }

  private func classify(_ e: Error) -> VideoMakerError {
    let ns = e as NSError
    let underlying = ns.userInfo[NSUnderlyingErrorKey] as? NSError
    let full = (ns.domain == AVFoundationErrorDomain && ns.code == AVError.diskFull.rawValue)
      || (ns.domain == NSPOSIXErrorDomain && ns.code == Int(ENOSPC))
      || (ns.domain == NSCocoaErrorDomain && ns.code == NSFileWriteOutOfSpaceError)
      || (underlying?.domain == NSPOSIXErrorDomain && underlying?.code == Int(ENOSPC))
      || VideoMaker.freeBytes(tmpDir) < 2 * 1024 * 1024
    return full ? .noSpace(ns.localizedDescription) : .io(ns.localizedDescription)
  }
}
