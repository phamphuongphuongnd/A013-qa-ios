package com.mandaglobalvn.warblebox.video

import android.graphics.Bitmap
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.opengl.GLUtils
import android.view.Surface
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer

/**
 * EGL window on the encoder's input Surface + one 720 × 1280 texture holding the frame. Strips are updated with
 * texSubImage2D, then one textured quad is drawn and stamped with its presentation time (eglPresentationTimeANDROID),
 * so the encoder gets exact 30 fps timestamps however fast we render.
 *
 * [rotated]: the encoder only takes landscape sizes → the surface is 1280 × 720, the portrait frame is drawn turned
 * 90° counter-clockwise and the muxer's orientation hint 90 turns it back on playback.
 */
class GlFrame(surface: Surface, private val texW: Int, private val texH: Int, rotated: Boolean) {
  private val display: EGLDisplay
  private val context: EGLContext
  private val eglSurface: EGLSurface
  private val program: Int
  private val texture: Int
  private val aPos: Int
  private val aTex: Int
  private val quad: FloatBuffer

  init {
    display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    if (display == EGL14.EGL_NO_DISPLAY) throw IllegalStateException("No EGL display")
    val ver = IntArray(2)
    if (!EGL14.eglInitialize(display, ver, 0, ver, 1)) throw IllegalStateException("eglInitialize failed")
    val attribs = intArrayOf(
      EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
      EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL_RECORDABLE_ANDROID, 1, EGL14.EGL_NONE,
    )
    val configs = arrayOfNulls<EGLConfig>(1)
    val num = IntArray(1)
    if (!EGL14.eglChooseConfig(display, attribs, 0, configs, 0, 1, num, 0) || num[0] == 0) {
      throw IllegalStateException("No recordable EGL config")
    }
    context = EGL14.eglCreateContext(
      display, configs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0,
    )
    check(context != EGL14.EGL_NO_CONTEXT) { "eglCreateContext failed" }
    eglSurface = EGL14.eglCreateWindowSurface(display, configs[0], surface, intArrayOf(EGL14.EGL_NONE), 0)
    check(eglSurface != EGL14.EGL_NO_SURFACE) { "eglCreateWindowSurface failed" }
    check(EGL14.eglMakeCurrent(display, eglSurface, eglSurface, context)) { "eglMakeCurrent failed" }

    program = link(VERTEX, FRAGMENT)
    aPos = GLES20.glGetAttribLocation(program, "aPos")
    aTex = GLES20.glGetAttribLocation(program, "aTex")
    // x, y, s, t per corner (strip order: BL, BR, TL, TR). Texture t = 0 is the bitmap's top row.
    val v = if (rotated) {
      floatArrayOf(-1f, -1f, 0f, 0f, 1f, -1f, 0f, 1f, -1f, 1f, 1f, 0f, 1f, 1f, 1f, 1f)
    } else {
      floatArrayOf(-1f, -1f, 0f, 1f, 1f, -1f, 1f, 1f, -1f, 1f, 0f, 0f, 1f, 1f, 1f, 0f)
    }
    quad = ByteBuffer.allocateDirect(v.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply { put(v); position(0) }

    val t = IntArray(1)
    GLES20.glGenTextures(1, t, 0)
    texture = t[0]
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glPixelStorei(GLES20.GL_UNPACK_ALIGNMENT, 4)
  }

  /** The full frame, once (the still parts). */
  fun uploadFull(bmp: Bitmap) {
    require(bmp.width == texW && bmp.height == texH)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture)
    GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bmp, 0)
    checkGl("texImage2D")
  }

  /** A full-width strip starting at row [top]. */
  fun uploadStrip(bmp: Bitmap, top: Int) {
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture)
    GLUtils.texSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, top, bmp)
    checkGl("texSubImage2D")
  }

  /** Draws the texture and hands the frame to the encoder with presentation time [ptsNs]. */
  fun present(ptsNs: Long, viewW: Int, viewH: Int) {
    GLES20.glViewport(0, 0, viewW, viewH)
    GLES20.glUseProgram(program)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture)
    quad.position(0)
    GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 16, quad)
    GLES20.glEnableVertexAttribArray(aPos)
    quad.position(2)
    GLES20.glVertexAttribPointer(aTex, 2, GLES20.GL_FLOAT, false, 16, quad)
    GLES20.glEnableVertexAttribArray(aTex)
    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    checkGl("draw")
    EGLExt.eglPresentationTimeANDROID(display, eglSurface, ptsNs)
    if (!EGL14.eglSwapBuffers(display, eglSurface)) throw IllegalStateException("eglSwapBuffers 0x${Integer.toHexString(EGL14.eglGetError())}")
  }

  fun release() {
    try {
      GLES20.glDeleteTextures(1, intArrayOf(texture), 0)
      GLES20.glDeleteProgram(program)
    } catch (_: Throwable) {}
    EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
    EGL14.eglDestroySurface(display, eglSurface)
    EGL14.eglDestroyContext(display, context)
    EGL14.eglReleaseThread()
    EGL14.eglTerminate(display)
  }

  private fun checkGl(op: String) {
    val e = GLES20.glGetError()
    if (e != GLES20.GL_NO_ERROR) throw IllegalStateException("$op: GL error 0x${Integer.toHexString(e)}")
  }

  private fun compile(type: Int, src: String): Int {
    val s = GLES20.glCreateShader(type)
    GLES20.glShaderSource(s, src)
    GLES20.glCompileShader(s)
    val ok = IntArray(1)
    GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0)
    if (ok[0] == 0) throw IllegalStateException("shader: ${GLES20.glGetShaderInfoLog(s)}")
    return s
  }

  private fun link(vs: String, fs: String): Int {
    val p = GLES20.glCreateProgram()
    GLES20.glAttachShader(p, compile(GLES20.GL_VERTEX_SHADER, vs))
    GLES20.glAttachShader(p, compile(GLES20.GL_FRAGMENT_SHADER, fs))
    GLES20.glLinkProgram(p)
    val ok = IntArray(1)
    GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, ok, 0)
    if (ok[0] == 0) throw IllegalStateException("program: ${GLES20.glGetProgramInfoLog(p)}")
    return p
  }

  private companion object {
    const val EGL_RECORDABLE_ANDROID = 0x3142
    const val VERTEX = """
      attribute vec4 aPos;
      attribute vec2 aTex;
      varying vec2 vTex;
      void main() { gl_Position = aPos; vTex = aTex; }
    """
    const val FRAGMENT = """
      #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
      #else
      precision mediump float;
      #endif
      varying vec2 vTex;
      uniform sampler2D uTex;
      void main() { gl_FragColor = texture2D(uTex, vTex); }
    """
  }
}
