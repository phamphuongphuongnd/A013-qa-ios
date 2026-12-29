package com.mandaglobalvn.warblebox.video

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.text.TextPaint
import android.text.TextUtils
import com.mandaglobalvn.warblebox.video.core.Layout
import com.mandaglobalvn.warblebox.video.core.Palette
import com.mandaglobalvn.warblebox.video.core.Palettes
import com.mandaglobalvn.warblebox.video.core.WaveGeometry
import com.mandaglobalvn.warblebox.video.core.WaveStyle
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Draws the frame with Canvas (mockup S-08 `vart()` × 4). The still parts (background, title, voice pill, watermark,
 * empty progress track) are drawn once into [base]; each frame only redraws the wave band ([wave], rows
 * Layout.WAVE_TOP…+WAVE_H) and the progress bar ([bar]) — the GL side uploads just those two strips.
 */
class FrameRenderer(
  private val style: WaveStyle,
  private val palette: Palette,
  private val title: String?,
  private val voiceLabel: String?,
  private val watermark: Boolean,
  private val bold: Typeface,
  private val semiBold: Typeface,
) {
  val base: Bitmap = Bitmap.createBitmap(Layout.W, Layout.H, Bitmap.Config.ARGB_8888)
  val wave: Bitmap = Bitmap.createBitmap(Layout.W, Layout.WAVE_H, Bitmap.Config.ARGB_8888)
  val bar: Bitmap = Bitmap.createBitmap(Layout.W, Layout.BAR_H, Bitmap.Config.ARGB_8888)

  private val waveCanvas = Canvas(wave)
  private val barCanvas = Canvas(bar)
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = palette.wave }
  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    color = palette.wave
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val plain = Paint()
  private val path = Path()
  private val rect = RectF()
  private val trackColor = Palettes.blend(palette.background, palette.wave, Layout.BAR_TRACK_ALPHA)

  init {
    drawBase()
  }

  private fun drawBase() {
    val c = Canvas(base)
    c.drawColor(palette.background)
    val text = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    if (!title.isNullOrBlank()) {
      text.typeface = bold
      text.textSize = Layout.TITLE_SIZE
      text.color = palette.text
      val t = TextUtils.ellipsize(title, text, Layout.TITLE_MAX_W, TextUtils.TruncateAt.END).toString()
      c.drawText(t, Layout.CX, Layout.TITLE_BASELINE, text)
    }
    if (!voiceLabel.isNullOrBlank()) {
      text.typeface = semiBold
      text.textSize = Layout.PILL_TEXT_SIZE
      val t = TextUtils.ellipsize(voiceLabel, text, Layout.PILL_MAX_W - 2 * Layout.PILL_PAD_X, TextUtils.TruncateAt.END)
        .toString()
      val w = (text.measureText(t) + 2 * Layout.PILL_PAD_X).coerceIn(Layout.PILL_MIN_W, Layout.PILL_MAX_W)
      rect.set(Layout.CX - w / 2, Layout.PILL_TOP, Layout.CX + w / 2, Layout.PILL_TOP + Layout.PILL_H)
      c.drawRoundRect(rect, Layout.PILL_H / 2, Layout.PILL_H / 2, fill)
      text.color = palette.background
      c.drawText(t, Layout.CX, Layout.PILL_TEXT_BASELINE, text)
    }
    if (watermark) {
      text.typeface = semiBold
      text.textSize = Layout.MARK_SIZE
      text.color = palette.text
      c.drawText(Layout.MARK_TEXT, Layout.CX, Layout.MARK_BASELINE, text)
    }
    plain.color = trackColor
    c.drawRect(0f, Layout.BAR_TOP.toFloat(), Layout.W.toFloat(), Layout.H.toFloat(), plain)
  }

  /** Wave band for video frame [frame] (levels: one per frame, 0…1). */
  fun drawWave(levels: FloatArray, frame: Int) {
    val c = waveCanvas
    c.drawColor(palette.background)
    c.save()
    c.translate(0f, -Layout.WAVE_TOP.toFloat()) // draw in frame coordinates
    val t = frame.toFloat() / Layout.FPS
    val level = if (frame in levels.indices) levels[frame] else 0f
    when (style) {
      WaveStyle.BARS -> {
        val r = WaveGeometry.BAR_W / 2
        for (b in WaveGeometry.bars(levels, frame)) {
          fill.alpha = (b.alpha * 255f + 0.5f).toInt()
          rect.set(b.x, Layout.CY - b.height / 2, b.x + WaveGeometry.BAR_W, Layout.CY + b.height / 2)
          c.drawRoundRect(rect, r, r, fill)
        }
        fill.alpha = 255
      }
      WaveStyle.LINE -> {
        path.rewind()
        val n = WaveGeometry.LINE_POINTS
        for (i in 0..n) {
          val f = i.toFloat() / n
          val x = WaveGeometry.LINE_X0 + (WaveGeometry.LINE_X1 - WaveGeometry.LINE_X0) * f
          val y = WaveGeometry.lineY(f, level, t)
          if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        stroke.strokeWidth = WaveGeometry.LINE_STROKE
        c.drawPath(path, stroke)
      }
      WaveStyle.CIRCLE -> {
        stroke.strokeWidth = WaveGeometry.SPOKE_STROKE
        val n = WaveGeometry.SPOKES
        val r0 = WaveGeometry.SPOKE_R
        for (k in 0 until n) {
          val a = k.toFloat() / n * 2f * PI.toFloat() - PI.toFloat() / 2f
          val e = r0 + WaveGeometry.spokeLength(levels, frame, k)
          val ca = cos(a)
          val sa = sin(a)
          c.drawLine(Layout.CX + r0 * ca, Layout.CY + r0 * sa, Layout.CX + e * ca, Layout.CY + e * sa, stroke)
        }
      }
      WaveStyle.BLOB -> {
        drawBlob(c, true, level, t)
        drawBlob(c, false, level, t)
      }
    }
    c.restore()
  }

  private fun drawBlob(c: Canvas, outer: Boolean, level: Float, t: Float) {
    path.rewind()
    val n = WaveGeometry.BLOB_POINTS
    for (i in 0 until n) {
      val a = i.toFloat() / n * 2f * PI.toFloat()
      val r = WaveGeometry.blobRadius(outer, a, level, t)
      val x = Layout.CX + r * cos(a)
      val y = Layout.CY + r * sin(a)
      if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
    }
    path.close()
    fill.alpha = if (outer) (WaveGeometry.BLOB_OUTER_ALPHA * 255f + 0.5f).toInt() else 255
    c.drawPath(path, fill)
    fill.alpha = 255
  }

  /** Progress bar strip: track (wave colour at 30 %) + played part. */
  fun drawBar(fraction: Float) {
    barCanvas.drawColor(trackColor)
    plain.color = palette.wave
    barCanvas.drawRect(0f, 0f, Layout.W * fraction.coerceIn(0f, 1f), Layout.BAR_H.toFloat(), plain)
  }

  fun release() {
    base.recycle()
    wave.recycle()
    bar.recycle()
  }
}
