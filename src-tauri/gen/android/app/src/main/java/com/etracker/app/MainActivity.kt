package com.etracker.app

import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import java.util.Locale

class MainActivity : TauriActivity() {
  private val windowInsets = WindowInsetsBridge()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(windowInsets, "ETrackerWindowInsets")

    val insetTarget = webView.parent as? View ?: webView
    ViewCompat.setOnApplyWindowInsetsListener(insetTarget) { _, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val density = resources.displayMetrics.density
      windowInsets.update(
        bars.top / density,
        bars.right / density,
        bars.bottom / density,
        bars.left / density
      )
      webView.post {
        webView.evaluateJavascript(
          "window.dispatchEvent(new Event('etracker-window-insets'))",
          null
        )
      }
      insets
    }
    ViewCompat.requestApplyInsets(insetTarget)
  }
}

private class WindowInsetsBridge {
  @Volatile private var cssInsets = "[0,0,0,0]"

  fun update(top: Float, right: Float, bottom: Float, left: Float) {
    cssInsets = JSONArray()
      .put(String.format(Locale.US, "%.2f", top).toDouble())
      .put(String.format(Locale.US, "%.2f", right).toDouble())
      .put(String.format(Locale.US, "%.2f", bottom).toDouble())
      .put(String.format(Locale.US, "%.2f", left).toDouble())
      .toString()
  }

  @JavascriptInterface
  fun readCssInsets(): String = cssInsets
}
