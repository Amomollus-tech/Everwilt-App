package expo.modules.everwiltwheel

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.util.Log
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject

/**
 * Shows only the page bundled in this module's assets.
 * - The network is blocked and every navigation is refused, so nothing can be loaded or sent.
 * - Game text reaches the page as JSON from the app and is never written to a file or a log.
 * - The page can do two things: post a short message to the app, and ask for a touch tick.
 */
class WheelView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onMessage by EventDispatcher()
  private var web: WebView? = null
  private var ready = false
  private var active = true
  private var destroyed = false
  private var state: String? = null

  init {
    open()
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun open() {
    ready = false
    val view = WebView(context)
    view.layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    view.setBackgroundColor(Color.rgb(42, 6, 19))
    view.isVerticalScrollBarEnabled = false
    view.isHorizontalScrollBarEnabled = false
    view.overScrollMode = View.OVER_SCROLL_NEVER
    view.isLongClickable = false
    view.setOnLongClickListener { true }
    view.settings.apply {
      javaScriptEnabled = true
      blockNetworkLoads = true
      allowFileAccess = false
      allowContentAccess = false
      domStorageEnabled = false
      setGeolocationEnabled(false)
      mediaPlaybackRequiresUserGesture = false
      setSupportZoom(false)
      // Follows the phone's text size, up to what the layout can hold.
      textZoom = (resources.configuration.fontScale * 100).toInt().coerceIn(85, 120)
    }
    view.addJavascriptInterface(Host(), "EverwiltHost")
    view.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean = true

      override fun onPageFinished(v: WebView, url: String) {
        if (v !== web) return
        ready = true
        push()
      }

      // Without this, Android ends the whole app when it reclaims the page's process.
      override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
        Log.w("EverwiltWheel", "page process ended, crashed=${detail.didCrash()}")
        if (v === web) {
          web = null
          removeView(v)
          v.destroy()
          if (!destroyed) open()
        }
        return true
      }
    }
    web = view
    addView(view)
    view.loadUrl("file:///android_asset/wheel/index.html")
    if (!active) view.onPause()
  }

  private fun push() {
    val s = state ?: return
    if (!ready) return
    // JSONObject.quote makes a safe string literal; the page parses it as data.
    val literal = JSONObject.quote(s).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    web?.evaluateJavascript("window.everwilt&&window.everwilt.set($literal)", null)
  }

  fun setState(next: String) {
    state = next
    push()
  }

  fun setActive(next: Boolean) {
    if (active == next) return
    active = next
    web?.let { if (next) it.onResume() else it.onPause() }
  }

  fun destroy() {
    destroyed = true
    ready = false
    web?.let {
      web = null
      removeView(it)
      it.removeJavascriptInterface("EverwiltHost")
      it.destroy()
    }
  }

  private inner class Host {
    @JavascriptInterface
    fun post(message: String) {
      if (message.length > 2000) return
      this@WheelView.post { if (!destroyed) onMessage(mapOf("data" to message)) }
    }

    /** 0: a light tick, 1: a firm click, 2: a heavy one. Uses the phone's own touch feedback, so no permission. */
    @JavascriptInterface
    fun haptic(kind: Int) {
      this@WheelView.post {
        performHapticFeedback(
          when (kind) {
            0 -> HapticFeedbackConstants.CLOCK_TICK
            1 -> HapticFeedbackConstants.KEYBOARD_TAP
            else -> HapticFeedbackConstants.LONG_PRESS
          },
        )
      }
    }
  }
}
