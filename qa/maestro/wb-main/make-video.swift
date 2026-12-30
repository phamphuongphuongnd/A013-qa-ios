// A 320x240 H.264 MP4 of <seconds> s (moving gradient); with an AAC file as 3rd argument the audio is muxed in.
//   xcrun swift make-video.swift <out.mp4> <seconds> [audio.m4a [frames per second, default 30]]
// (A002's make-clip.swift + a passthrough mux with AVMutableComposition; the older synchronous track APIs on purpose:
//  they work in a plain script without async / main-actor traps.)
import AVFoundation
import CoreVideo
import Foundation

let args = CommandLine.arguments
let finalURL = URL(fileURLWithPath: args[1])
let seconds = Int(args[2]) ?? 2
let audioURL: URL? = args.count > 3 ? URL(fileURLWithPath: args[3]) : nil
let videoURL = audioURL == nil ? finalURL : finalURL.deletingLastPathComponent().appendingPathComponent("video-only-\(UUID().uuidString).mp4")
try? FileManager.default.removeItem(at: finalURL)
try? FileManager.default.removeItem(at: videoURL)

let w = 320, h = 240, fps: Int32 = args.count > 4 ? Int32(args[4]) ?? 30 : 30, frames = seconds * Int(fps)
let writer = try AVAssetWriter(outputURL: videoURL, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
  kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h,
])
writer.add(input)
guard writer.startWriting() else { fatalError("startWriting: \(String(describing: writer.error))") }
writer.startSession(atSourceTime: .zero)
for i in 0..<frames {
  while !input.isReadyForMoreMediaData { usleep(1000) }
  var made: CVPixelBuffer?
  guard let pool = adaptor.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made) == kCVReturnSuccess, let buf = made else { fatalError("pixel buffer") }
  CVPixelBufferLockBaseAddress(buf, [])
  let base = CVPixelBufferGetBaseAddress(buf)!.assumingMemoryBound(to: UInt8.self)
  let row = CVPixelBufferGetBytesPerRow(buf)
  for y in 0..<h {
    for x in 0..<w {
      let p = base + y * row + x * 4
      p[0] = UInt8((x + i * 6) & 255); p[1] = UInt8((y + i * 3) & 255); p[2] = 190; p[3] = 255
    }
  }
  CVPixelBufferUnlockBaseAddress(buf, [])
  if !adaptor.append(buf, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: fps)) { fatalError("append: \(String(describing: writer.error))") }
}
input.markAsFinished()
let written = DispatchSemaphore(value: 0)
writer.finishWriting { written.signal() }
written.wait()
guard writer.status == .completed else { fatalError("finishWriting: \(String(describing: writer.error))") }

if let audioURL = audioURL {
  let va = AVURLAsset(url: videoURL), aa = AVURLAsset(url: audioURL)
  guard let vt = va.tracks(withMediaType: .video).first, let at = aa.tracks(withMediaType: .audio).first else { fatalError("no tracks to mux") }
  let comp = AVMutableComposition()
  let cv = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
  try cv.insertTimeRange(CMTimeRange(start: .zero, duration: va.duration), of: vt, at: .zero)
  let ca = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
  try ca.insertTimeRange(CMTimeRange(start: .zero, duration: CMTimeMinimum(va.duration, aa.duration)), of: at, at: .zero)
  guard let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough) else { fatalError("export session") }
  ex.outputURL = finalURL
  ex.outputFileType = .mp4
  let exported = DispatchSemaphore(value: 0)
  ex.exportAsynchronously { exported.signal() }
  exported.wait()
  try? FileManager.default.removeItem(at: videoURL)
  guard ex.status == .completed else { fatalError("export: \(String(describing: ex.error))") }
}
print("made \(finalURL.path) (\(seconds) s, audio: \(audioURL != nil))")
