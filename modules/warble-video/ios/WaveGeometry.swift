import CoreGraphics
import Foundation

/// Same layout + wave maths as Android (core/WaveGeometry.kt, core/Palettes.kt): mockup S-08 `vart()` 180 × 320 × 4.
enum WVLayout {
  static let W = 720
  static let H = 1280
  static let fps: Int32 = 30
  static let cx: CGFloat = 360
  static let cy: CGFloat = 600

  static let titleBaseline: CGFloat = 184
  static let titleSize: CGFloat = 52
  static let titleMaxW: CGFloat = 600

  static let pillTop: CGFloat = 944
  static let pillH: CGFloat = 88
  static let pillTextBaseline: CGFloat = 1004
  static let pillTextSize: CGFloat = 44
  static let pillPadX: CGFloat = 40
  static let pillMinW: CGFloat = 240
  static let pillMaxW: CGFloat = 640

  static let markBaseline: CGFloat = 1184
  static let markSize: CGFloat = 34
  static let markText = "Made with Warblebox"

  static let barTop: CGFloat = 1264
  static let barH: CGFloat = 16
  static let barTrackAlpha: CGFloat = 0.3
  static let waveMaxReach: CGFloat = 340
}

struct WVPalette {
  let background: CGColor
  let wave: CGColor
  let text: CGColor

  private static func c(_ hex: UInt32) -> CGColor {
    CGColor(
      srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
      blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
  }

  /// [background, wave, text] — mockup `PAL` (design/DOI-CHIEU.md).
  static func of(_ name: String) -> WVPalette? {
    switch name {
    case "sunset": return WVPalette(background: c(0xF2603A), wave: c(0xFFE7C2), text: c(0x3A1208))
    case "ocean": return WVPalette(background: c(0x0C4A63), wave: c(0xBFEEE4), text: c(0xFFFFFF))
    case "neon": return WVPalette(background: c(0x0F1012), wave: c(0xC9FF3B), text: c(0xFFFFFF))
    case "mono": return WVPalette(background: c(0xF3F0EA), wave: c(0x1D1916), text: c(0x1D1916))
    case "candy": return WVPalette(background: c(0xFFD0E2), wave: c(0xC81F62), text: c(0x4A0B25))
    case "forest": return WVPalette(background: c(0x1E3A2B), wave: c(0xF2C14E), text: c(0xFDF6E3))
    default: return nil
    }
  }
}

enum WVStyle: String {
  case bars, line, circle, blob
}

enum WVGeometry {
  // Bars
  static let bars = 29
  static let barW: CGFloat = 12
  static let barStep: CGFloat = 20
  static let barX0: CGFloat = 72
  static let playheadBar = 11
  static let framesPerBar = 3
  static let barMinH: CGFloat = 16
  static let barMaxH: CGFloat = 440
  static let futureAlpha: CGFloat = 0.4

  static func level(_ levels: [Float], _ i: Int) -> CGFloat {
    i >= 0 && i < levels.count ? CGFloat(levels[i]) : 0
  }

  static func bucketLevel(_ levels: [Float], _ b: Int) -> CGFloat {
    var m: CGFloat = 0
    for i in (b * framesPerBar)..<((b + 1) * framesPerBar) { m = max(m, level(levels, i)) }
    return m
  }

  struct Bar { let x: CGFloat; let height: CGFloat; let alpha: CGFloat }

  static func barList(_ levels: [Float], _ frame: Int) -> [Bar] {
    let cur = frame / framesPerBar
    let frac = CGFloat(frame % framesPerBar) / CGFloat(framesPerBar)
    let right = barX0 + CGFloat(bars - 1) * barStep
    var out: [Bar] = []
    for k in 0...bars {
      let x = barX0 + CGFloat(k) * barStep - frac * barStep
      let fade: CGFloat = x < barX0 ? 1 - (barX0 - x) / barStep : (x > right ? 1 - (x - right) / barStep : 1)
      if fade <= 0.001 { continue }
      let b = cur + k - playheadBar
      let h = max(barMinH, bucketLevel(levels, b) * barMaxH)
      out.append(Bar(x: x, height: h, alpha: fade * (b <= cur ? 1 : futureAlpha)))
    }
    return out
  }

  // Line
  static let lineX0: CGFloat = 56
  static let lineX1: CGFloat = 664
  static let lineAmp: CGFloat = 184
  static let lineCycles: CGFloat = 8.5
  static let lineStroke: CGFloat = 16
  static let linePoints = 160

  static func lineY(_ f: CGFloat, _ level: CGFloat, _ t: CGFloat) -> CGFloat {
    let env = sin(.pi * f) * (0.45 + 0.55 * abs(sin(f * 7 + t * 1.7)))
    let amp = lineAmp * (0.06 + 0.94 * level)
    return WVLayout.cy + amp * env * sin(2 * .pi * (lineCycles * f) - t * 6)
  }

  // Circle
  static let spokes = 48
  static let spokeR: CGFloat = 144
  static let spokeMin: CGFloat = 16
  static let spokeRange: CGFloat = 104
  static let spokeStroke: CGFloat = 12
  static let spokeLagFrames = 2

  static func spokeLength(_ levels: [Float], _ frame: Int, _ k: Int) -> CGFloat {
    let lag = min(k, spokes - k)
    let texture: CGFloat = 0.75 + 0.25 * abs(sin(CGFloat(k) * 12.9898 + 4.1414))
    return spokeMin + spokeRange * level(levels, frame - lag * spokeLagFrames) * texture
  }

  // Blob
  static let blobPoints = 120
  static let blobOuterR: CGFloat = 200
  static let blobInnerR: CGFloat = 164
  static let blobOuterAlpha: CGFloat = 0.3

  static func blobRadius(outer: Bool, _ a: CGFloat, _ level: CGFloat, _ t: CGFloat) -> CGFloat {
    let base = outer ? blobOuterR : blobInnerR
    let lobes: CGFloat = outer ? 9 : 8
    let dir: CGFloat = outer ? 1 : -1
    let r = base * (0.78 + 0.3 * level)
      + (6 + 30 * level) * sin(lobes * a + dir * t * 1.3)
      + (3 + 12 * level) * sin((lobes - 3) * a - dir * t * 0.9 + 1.1)
    return min(r, WVLayout.waveMaxReach)
  }
}

/// Loudness per video frame (Android core/Envelope.kt).
struct WVEnvelope {
  private let sampleRate: Int
  private let channels: Int
  private let fps: Int
  private(set) var values: [Float] = []
  private var sum: Double = 0
  private var count = 0
  private(set) var consumed: Int64 = 0
  private var nextBoundary: Int64

  init(sampleRate: Int, channels: Int, fps: Int) {
    self.sampleRate = sampleRate
    self.channels = channels
    self.fps = fps
    nextBoundary = (Int64(sampleRate) + Int64(fps / 2)) / Int64(fps)
  }

  mutating func add(_ p: UnsafePointer<Int16>, _ n: Int) {
    var i = 0
    while i + channels <= n {
      var mix = 0.0
      for c in 0..<channels { mix += Double(p[i + c]) }
      mix /= Double(channels) * 32768.0
      sum += mix * mix
      count += 1
      consumed += 1
      i += channels
      if consumed >= nextBoundary { push() }
    }
  }

  private mutating func push() {
    values.append(count > 0 ? Float((sum / Double(count)).squareRoot()) : 0)
    sum = 0
    count = 0
    nextBoundary = (Int64(values.count + 1) * Int64(sampleRate) + Int64(fps / 2)) / Int64(fps)
  }

  mutating func finish() -> [Float] {
    if count > 0 { push() }
    return values
  }

  static let silence: Float = 3.2e-4
  static let rangeDb: Float = 36
  static let release: Float = 0.82

  static func levels(_ rms: [Float]) -> [Float] {
    var out = [Float](repeating: 0, count: rms.count)
    let voiced = rms.filter { $0 > silence }.sorted()
    if voiced.isEmpty { return out }
    let ref = voiced[Int(Float(voiced.count - 1) * 0.95)]
    var prev: Float = 0
    for i in 0..<rms.count {
      let r = rms[i]
      let v: Float = r <= silence ? 0 : min(1, max(0, (20 * log10(r / ref) + rangeDb) / rangeDb))
      prev = max(v, prev * release)
      out[i] = prev
    }
    return out
  }
}
