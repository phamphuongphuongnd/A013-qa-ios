import Foundation

/** Engine error with the EngineErrorCode of src/engine/types.ts (the module turns it into an Expo Exception). */
struct WarbleError: Error {
  let code: String
  let message: String
  init(_ code: String, _ message: String? = nil) {
    self.code = code
    self.message = message ?? code
  }
}

/** Canonical PCM 16-bit WAV, same layout as the Android side (Wav.kt). */
enum WarbleWav {
  static let headerBytes = 44

  static func header(rate: Int, channels: Int = 1, dataBytes: Int) -> Data {
    var d = Data()
    func u32(_ v: Int) { var x = UInt32(truncatingIfNeeded: v).littleEndian; d.append(Data(bytes: &x, count: 4)) }
    func u16(_ v: Int) { var x = UInt16(truncatingIfNeeded: v).littleEndian; d.append(Data(bytes: &x, count: 2)) }
    d.append("RIFF".data(using: .ascii)!); u32(36 + dataBytes); d.append("WAVE".data(using: .ascii)!)
    d.append("fmt ".data(using: .ascii)!); u32(16); u16(1); u16(channels); u32(rate); u32(rate * channels * 2); u16(channels * 2); u16(16)
    d.append("data".data(using: .ascii)!); u32(dataBytes)
    return d
  }

  /** Rate of one of our headers, or nil. */
  static func rate(of url: URL) -> Int? {
    guard let h = try? FileHandle(forReadingFrom: url) else { return nil }
    defer { try? h.close() }
    guard let d = try? h.read(upToCount: headerBytes), d.count == headerBytes,
          String(data: d[0..<4], encoding: .ascii) == "RIFF", String(data: d[36..<40], encoding: .ascii) == "data" else { return nil }
    return Int(d[24]) | Int(d[25]) << 8 | Int(d[26]) << 16 | Int(d[27]) << 24
  }

  /** Fixes the sizes of a WAV whose writer died. Returns frames, or -1 if not ours. */
  static func repair(_ url: URL) -> Int {
    guard let rate = rate(of: url), rate > 0, let h = try? FileHandle(forUpdating: url) else { return -1 }
    defer { try? h.close() }
    let len = Int((try? h.seekToEnd()) ?? 0)
    let data = max(0, (len - headerBytes) / 2 * 2)
    try? h.truncate(atOffset: UInt64(headerBytes + data))
    try? h.seek(toOffset: 0)
    h.write(header(rate: rate, dataBytes: data))
    return data / 2
  }

  /** Largest |sample| of a mono 16-bit WAV of ours. */
  static func peak(_ url: URL) -> Int {
    guard let h = try? FileHandle(forReadingFrom: url) else { return 0 }
    defer { try? h.close() }
    try? h.seek(toOffset: UInt64(headerBytes))
    var p = 0
    while let chunk = try? h.read(upToCount: 1 << 16), !chunk.isEmpty {
      chunk.withUnsafeBytes { raw in
        for s in raw.bindMemory(to: Int16.self) { let a = abs(Int(Int16(littleEndian: s))); if a > p { p = a } }
      }
    }
    return p
  }
}

/** Streaming mono PCM 16-bit WAV writer; header sizes rewritten on flushHeader (≈ once a second) and close. */
final class WarbleWavWriter {
  let url: URL
  let rate: Int
  private let handle: FileHandle
  private(set) var dataBytes = 0
  var frames: Int { dataBytes / 2 }

  init(url: URL, rate: Int) throws {
    self.url = url
    self.rate = rate
    FileManager.default.createFile(atPath: url.path, contents: WarbleWav.header(rate: rate, dataBytes: 0))
    guard let h = try? FileHandle(forUpdating: url) else { throw WarbleError("io", "open partial") }
    handle = h
    _ = try? handle.seekToEnd()
  }

  func write(_ samples: UnsafeBufferPointer<Int16>) throws {
    guard !samples.isEmpty else { return }
    let d = Data(buffer: samples)
    try handle.write(contentsOf: d)
    dataBytes += d.count
  }

  func flushHeader() {
    guard let end = try? handle.offset() else { return }
    try? handle.seek(toOffset: 0)
    handle.write(WarbleWav.header(rate: rate, dataBytes: dataBytes))
    try? handle.seek(toOffset: end)
  }

  func close() {
    flushHeader()
    try? handle.close()
  }
}

/** recording.partial.wav + sidecar + rescued result — same files and rules as PartialStore.kt. */
final class WarblePartialStore {
  let docs: URL
  init(docs: URL) { self.docs = docs }

  var partial: URL { docs.appendingPathComponent("recording.partial.wav") }
  private var sidecar: URL { docs.appendingPathComponent("recording.partial.json") }
  private var recovered: URL { docs.appendingPathComponent("recording.recovered.json") }

  func resolve(_ rel: String) throws -> URL {
    let u = docs.appendingPathComponent(rel).standardizedFileURL
    guard u.path.hasPrefix(docs.standardizedFileURL.path + "/") else { throw WarbleError("io", "path outside the app folder") }
    return u
  }

  func begin(out: String, rate: Int) throws {
    try FileManager.default.createDirectory(at: docs, withIntermediateDirectories: true)
    let d = try JSONSerialization.data(withJSONObject: ["out": out, "rate": rate])
    try d.write(to: sidecar, options: .atomic)
  }

  func finish(out: String, frames: Int, rate: Int, peak: Int, by: String) throws -> [String: Any] {
    try move(partial, to: resolve(out))
    try? FileManager.default.removeItem(at: sidecar)
    return ["file": out, "durationMs": Double(frames * 1000 / max(rate, 1)), "silent": peak < WarbleRecorder.silentPeak, "stoppedBy": by]
  }

  func discard() {
    try? FileManager.default.removeItem(at: partial)
    try? FileManager.default.removeItem(at: sidecar)
  }

  @discardableResult
  func rescue() -> Bool {
    let fm = FileManager.default
    guard fm.fileExists(atPath: partial.path) else { try? fm.removeItem(at: sidecar); return false }
    guard let d = try? Data(contentsOf: sidecar), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
          let out = o["out"] as? String else { discard(); return false }
    let frames = WarbleWav.repair(partial)
    guard frames >= 0, let rate = WarbleWav.rate(of: partial), rate > 0 else { discard(); return false }
    let ms = frames * 1000 / rate
    guard ms >= WarbleRecorder.minClipMs, let dest = try? resolve(out) else { discard(); return false }
    let peak = WarbleWav.peak(partial)
    guard (try? move(partial, to: dest)) != nil else { discard(); return false }
    try? fm.removeItem(at: sidecar)
    let r: [String: Any] = ["file": out, "durationMs": Double(ms), "silent": peak < WarbleRecorder.silentPeak, "stoppedBy": "background"]
    if let j = try? JSONSerialization.data(withJSONObject: r) { try? j.write(to: recovered, options: .atomic) }
    return true
  }

  func takeRecovered() -> [String: Any]? {
    guard let d = try? Data(contentsOf: recovered) else { return nil }
    try? FileManager.default.removeItem(at: recovered)
    guard let r = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let f = r["file"] as? String,
          let u = try? resolve(f), FileManager.default.fileExists(atPath: u.path) else { return nil }
    return r
  }

  func move(_ src: URL, to dest: URL) throws {
    let fm = FileManager.default
    try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
    if fm.fileExists(atPath: dest.path) { try fm.removeItem(at: dest) }
    try fm.moveItem(at: src, to: dest)
  }
}
