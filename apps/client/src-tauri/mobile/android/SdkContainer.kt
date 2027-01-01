package com.hbut.mini.appcenter

import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.os.Build
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.Window
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.annotation.Keep
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream

/** 普通应用专用。每次启动独立存储，无 Tauri、脚本桥、外部 Intent 或游戏能力。 */
@Keep
object SdkContainer {
    private const val PREFIX = "hbut-sdk-"
    private var current: Surface? = null

    @JvmStatic
    private external fun nativeEvent(id: String, action: String, url: String): Boolean

    @JvmStatic
    fun dispatch(activity: Activity, id: String, action: String, url: String): Boolean {
        val old = current
        if (action == "close") {
            if (old?.id == id) old.close()
            return true
        }
        if (activity.isFinishing || activity.isDestroyed) return false
        return try {
            when (action) {
                "show" -> old != null && old.id == id && old.resume()
                "open" -> {
                    if (old != null || Build.VERSION.SDK_INT < 24 ||
                        !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) ||
                        !nativeEvent(id, "page", url)) return false
                    // 仅清理此容器自己留下的失活临时配置，不触碰默认资料或其他容器。
                    val profiles = ProfileStore.getInstance()
                    profiles.allProfileNames.filter { it.matches(Regex("hbut-sdk-[a-f0-9]{32}")) }.forEach {
                        runCatching { profiles.deleteProfile(it) }
                    }
                    val surface = Surface(activity, id)
                    current = surface
                    surface.open(url)
                    true
                }
                else -> false
            }
        } catch (_: RuntimeException) {
            current?.takeIf { it.id == id }?.close()
            false
        }
    }

    private class Surface(private val activity: Activity, val id: String) {
        private val dialog = Dialog(activity, android.R.style.Theme_Material_Light_NoActionBar)
        private val page = WebView(activity)
        private val profile = PREFIX + id
        private val host = TextView(activity)
        private val progress = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal)
        private var waiting = false
        private var forwardedThisPage = false
        private var closed = false

        fun open(url: String) {
            WebViewCompat.setProfile(page, profile)
            with(page.settings) {
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(true)
                javaScriptEnabled = true
                domStorageEnabled = true
                // 仅提示授权页触发原有跳转，不作为信任依据。
                userAgentString += " MiniHBUT-AppCenter/1.0"
            }
            page.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (closed || !request.isForMainFrame) return true
                    val target = request.url.toString()
                    if (request.url.scheme == "minihbut") {
                        // 每个顶层授权页只转发一次。重新导航后仍须重新核验来源。
                        if (!waiting && !forwardedThisPage && nativeEvent(id, "issuer", view.url.orEmpty())) {
                            forwardedThisPage = true
                            waiting = true
                            if (nativeEvent(id, "login", target)) dialog.hide() else close()
                        }
                        return true
                    }
                    return !nativeEvent(id, "page", target)
                }

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    val kind = if (request.isForMainFrame) "page" else "resource"
                    if (nativeEvent(id, kind, request.url.toString())) return null
                    return WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(ByteArray(0)))
                }

                override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                    if (!nativeEvent(id, "page", url)) {
                        view.stopLoading()
                        close()
                        return
                    }
                    forwardedThisPage = false
                    host.text = android.net.Uri.parse(url).authority
                    progress.visibility = android.view.View.VISIBLE
                }

                override fun onPageFinished(view: WebView, url: String) {
                    progress.visibility = android.view.View.GONE
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame && !waiting) close()
                }

                override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
                    close()
                    return true
                }
            }
            val layout = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(Color.WHITE)
            }
            val bar = LinearLayout(activity).apply { gravity = Gravity.CENTER_VERTICAL }
            val exit = Button(activity).apply {
                text = "关闭"
                setOnClickListener { close() }
            }
            host.setSingleLine()
            host.setTextColor(Color.DKGRAY)
            host.text = "正在打开…"
            bar.addView(exit)
            bar.addView(host, LinearLayout.LayoutParams(0, -2, 1f))
            layout.addView(bar)
            progress.isIndeterminate = true
            layout.addView(progress)
            layout.addView(page, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
            dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
            dialog.setContentView(layout)
            layout.addOnAttachStateChangeListener(object : android.view.View.OnAttachStateChangeListener {
                override fun onViewAttachedToWindow(view: android.view.View) = Unit
                override fun onViewDetachedFromWindow(view: android.view.View) = close()
            })
            dialog.setOnDismissListener { close() }
            dialog.show()
            dialog.window?.setLayout(MATCH_PARENT, MATCH_PARENT)
            page.loadUrl(url)
        }

        fun resume(): Boolean {
            if (closed || !waiting || activity.isDestroyed || activity.isFinishing) return false
            waiting = false
            dialog.show()
            page.requestFocus()
            return true
        }

        fun close() {
            if (closed) return
            closed = true
            if (current === this) current = null
            nativeEvent(id, "close", "")
            dialog.setOnDismissListener(null)
            runCatching { dialog.dismiss() }
            runCatching { page.stopLoading() }
            (page.parent as? android.view.ViewGroup)?.removeView(page)
            page.destroy()
            runCatching { ProfileStore.getInstance().deleteProfile(profile) }
        }
    }
}
