import CoreGraphics
import CoreText
import CoreVideo
import UIKit

/// Draws one frame into a BGRA pixel buffer. Still parts (background, title, voice pill, watermark) are drawn once
/// with UIKit into [stillImage]; each frame draws that image, then the wave and the progress bar on top.
final class WaveRenderer {
  private let style: WVStyle
  private let palette: WVPalette
  private let stillImage: CGImage
  private let trackColor: CGColor

  init(style: WVStyle, palette: WVPalette, title: String?, voiceLabel: String?, watermark: Bool) {
    self.style = style
    self.palette = palette
    trackColor = palette.wave.copy(alpha: WVLayout.barTrackAlpha) ?? palette.wave
    stillImage = WaveRenderer.drawStill(palette: palette, title: title, voiceLabel: voiceLabel, watermark: watermark)
  }

  // MARK: fonts

  private static func font(_ file: String, _ size: CGFloat, fallback: UIFont.Weight) -> UIFont {
    let bundle = Bundle(for: WaveRenderer.self)
    let fontsBundle = bundle.url(forResource: "WarbleVideoFonts", withExtension: "bundle").flatMap { Bundle(url: $0) } ?? bundle
    if let url = fontsBundle.url(forResource: file, withExtension: "ttf"),
      let provider = CGDataProvider(url: url as CFURL),
      let cg = CGFont(provider),
      let name = cg.postScriptName as String?
    {
      if UIFont(name: name, size: size) == nil {
        // Process-wide registration (already registered → harmless error).
        var error: Unmanaged<CFError>?
        CTFontManagerRegisterGraphicsFont(cg, &error)
      }
      if let f = UIFont(name: name, size: size) { return f }
    }
    return UIFont.systemFont(ofSize: size, weight: fallback)
  }

  // MARK: still layer

  private static func drawStill(palette: WVPalette, title: String?, voiceLabel: String?, watermark: Bool) -> CGImage {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let size = CGSize(width: WVLayout.W, height: WVLayout.H)
    let image = UIGraphicsImageRenderer(size: size, format: format).image { rc in
      let c = rc.cgContext
      c.setFillColor(palette.background)
      c.fill(CGRect(origin: .zero, size: size))

      func draw(_ text: String, font: UIFont, color: CGColor, baseline: CGFloat, maxWidth: CGFloat) -> CGFloat {
        let para = NSMutableParagraphStyle()
        para.lineBreakMode = .byTruncatingTail
        para.alignment = .center
        let attrs: [NSAttributedString.Key: Any] = [
          .font: font, .foregroundColor: UIColor(cgColor: color), .paragraphStyle: para,
        ]
        let s = NSAttributedString(string: text, attributes: attrs)
        let w = min(maxWidth, ceil(s.size().width))
        // UIKit draws from the line's top: baseline − ascender.
        let rect = CGRect(x: WVLayout.cx - w / 2, y: baseline - font.ascender, width: w, height: font.lineHeight)
        s.draw(with: rect, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], context: nil)
        return w
      }

      if let t = title, !t.isEmpty {
        _ = draw(
          t, font: font("Figtree-Bold", WVLayout.titleSize, fallback: .bold), color: palette.text,
          baseline: WVLayout.titleBaseline, maxWidth: WVLayout.titleMaxW)
      }
      if let v = voiceLabel, !v.isEmpty {
        let f = font("Figtree-SemiBold", WVLayout.pillTextSize, fallback: .semibold)
        let textW = min(
          WVLayout.pillMaxW - 2 * WVLayout.pillPadX,
          ceil(NSAttributedString(string: v, attributes: [.font: f]).size().width))
        let w = min(WVLayout.pillMaxW, max(WVLayout.pillMinW, textW + 2 * WVLayout.pillPadX))
        let pill = CGRect(x: WVLayout.cx - w / 2, y: WVLayout.pillTop, width: w, height: WVLayout.pillH)
        c.setFillColor(palette.wave)
        c.addPath(CGPath(roundedRect: pill, cornerWidth: WVLayout.pillH / 2, cornerHeight: WVLayout.pillH / 2, transform: nil))
        c.fillPath()
        _ = draw(
          v, font: f, color: palette.background, baseline: WVLayout.pillTextBaseline,
          maxWidth: WVLayout.pillMaxW - 2 * WVLayout.pillPadX)
      }
      if watermark {
        _ = draw(
          WVLayout.markText, font: font("Figtree-SemiBold", WVLayout.markSize, fallback: .semibold),
          color: palette.text, baseline: WVLayout.markBaseline, maxWidth: CGFloat(WVLayout.W))
      }
    }
    return image.cgImage!
  }

  // MARK: per frame

  /// Draws frame [frame] (progress [fraction]) into [pb] (32BGRA, 720 × 1280).
  func render(into pb: CVPixelBuffer, levels: [Float], frame: Int, fraction: CGFloat) -> Bool {
    CVPixelBufferLockBaseAddress(pb, [])
    defer { CVPixelBufferUnlockBaseAddress(pb, []) }
    guard
      let c = CGContext(
        data: CVPixelBufferGetBaseAddress(pb), width: WVLayout.W, height: WVLayout.H, bitsPerComponent: 8,
        bytesPerRow: CVPixelBufferGetBytesPerRow(pb), space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { return false }
    let full = CGRect(x: 0, y: 0, width: WVLayout.W, height: WVLayout.H)
    // Unflipped context: a CGImage draws upright.
    c.draw(stillImage, in: full)
    // From here top-left origin, same numbers as the Android renderer.
    c.translateBy(x: 0, y: CGFloat(WVLayout.H))
    c.scaleBy(x: 1, y: -1)
    let t = CGFloat(frame) / CGFloat(WVLayout.fps)
    let level = WVGeometry.level(levels, frame)
    c.setFillColor(palette.wave)
    c.setStrokeColor(palette.wave)
    c.setLineCap(.round)
    c.setLineJoin(.round)
    switch style {
    case .bars:
      let r = WVGeometry.barW / 2
      for b in WVGeometry.barList(levels, frame) {
        c.setAlpha(b.alpha)
        let rect = CGRect(x: b.x, y: WVLayout.cy - b.height / 2, width: WVGeometry.barW, height: b.height)
        c.addPath(CGPath(roundedRect: rect, cornerWidth: r, cornerHeight: r, transform: nil))
        c.fillPath()
      }
      c.setAlpha(1)
    case .line:
      let n = WVGeometry.linePoints
      for i in 0...n {
        let f = CGFloat(i) / CGFloat(n)
        let x = WVGeometry.lineX0 + (WVGeometry.lineX1 - WVGeometry.lineX0) * f
        let y = WVGeometry.lineY(f, level, t)
        if i == 0 { c.move(to: CGPoint(x: x, y: y)) } else { c.addLine(to: CGPoint(x: x, y: y)) }
      }
      c.setLineWidth(WVGeometry.lineStroke)
      c.strokePath()
    case .circle:
      c.setLineWidth(WVGeometry.spokeStroke)
      let n = WVGeometry.spokes
      for k in 0..<n {
        let a = CGFloat(k) / CGFloat(n) * 2 * .pi - .pi / 2
        let e = WVGeometry.spokeR + WVGeometry.spokeLength(levels, frame, k)
        c.move(to: CGPoint(x: WVLayout.cx + WVGeometry.spokeR * cos(a), y: WVLayout.cy + WVGeometry.spokeR * sin(a)))
        c.addLine(to: CGPoint(x: WVLayout.cx + e * cos(a), y: WVLayout.cy + e * sin(a)))
      }
      c.strokePath()
    case .blob:
      for outer in [true, false] {
        let n = WVGeometry.blobPoints
        for i in 0..<n {
          let a = CGFloat(i) / CGFloat(n) * 2 * .pi
          let r = WVGeometry.blobRadius(outer: outer, a, level, t)
          let p = CGPoint(x: WVLayout.cx + r * cos(a), y: WVLayout.cy + r * sin(a))
          if i == 0 { c.move(to: p) } else { c.addLine(to: p) }
        }
        c.closePath()
        c.setAlpha(outer ? WVGeometry.blobOuterAlpha : 1)
        c.fillPath()
      }
      c.setAlpha(1)
    }
    // Progress bar: track (wave colour 30 %) is not in the still image — drawn here with the played part.
    c.setFillColor(palette.background)
    c.fill(CGRect(x: 0, y: WVLayout.barTop, width: CGFloat(WVLayout.W), height: WVLayout.barH))
    c.setFillColor(trackColor)
    c.fill(CGRect(x: 0, y: WVLayout.barTop, width: CGFloat(WVLayout.W), height: WVLayout.barH))
    c.setFillColor(palette.wave)
    c.fill(CGRect(x: 0, y: WVLayout.barTop, width: CGFloat(WVLayout.W) * min(1, max(0, fraction)), height: WVLayout.barH))
    return true
  }
}
