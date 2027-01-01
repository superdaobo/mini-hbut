package com.hbut.mini.appcenter

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.annotation.Keep
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

/**
 * 湖工游乐场 Android 原生全屏容器（#1547）。
 *
 * 直接叠放在主 Activity 的 DecorView 上，不创建新 Activity（避免 Tauri 多窗口依赖
 * AndroidManifest 未注册的额外 Activity）。右上角提供原生胶囊（更多 + 关闭），
 * 网页直接使用同源 HTTPS `fetch` 与原生 CookieManager 会话通信（纯浏览器模式），
 * 容器不注入任何 `addJavascriptInterface` 原生对象或 Tauri IPC，安全面最小。
 */
@Keep
object PlaygroundNativeContainer {
    private const val PLAYGROUND_HOST = "playground.xn--vhq74jc2fzpchter27a.com"
    private const val PLAYGROUND_UNICODE_HOST = "playground.湖北工业大学.com"
    private const val PLAYGROUND_ORIGIN = "https://playground.xn--vhq74jc2fzpchter27a.com"
    private const val AUTH_ISSUER_HOST = "mini.hbut.site"
    private const val MAX_BRIDGE_MESSAGE_CHARS = 64 * 1024
    private const val UI_TIMEOUT_MS = 5000L
    @Volatile
    private var containerView: FrameLayout? = null

    @Volatile
    private var webViewRef: WebView? = null

    @Volatile
    private var capsuleView: View? = null

    @Volatile
    private var backCallback: OnBackPressedCallback? = null

    @Volatile
    private var lastKnownUrl: String = ""

    @Volatile
    private var injectedSafeTopPx: Int = -1

    private val mainHandler: Handler by lazy { Handler(Looper.getMainLooper()) }

    private fun dp(context: Context, value: Int): Int =
        (value * context.resources.displayMetrics.density + 0.5f).toInt()

    private fun runOnUiThreadSync(block: () -> Boolean): Boolean {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return try {
                block()
            } catch (_: Throwable) {
                false
            }
        }
        val task = FutureTask<Boolean> {
            try {
                block()
            } catch (_: Throwable) {
                false
            }
        }
        mainHandler.post(task)
        return try {
            task.get(UI_TIMEOUT_MS, TimeUnit.MILLISECONDS) == true
        } catch (_: Exception) {
            false
        }
    }

    /**
     * 仅放行精确的游乐场 HTTPS 首页域名与授权服务器域名；
     * 桥脚本内部还会再次校验 origin，双端 fail closed。
     */
    internal fun isAllowedContainerNavigation(rawUrl: String): Boolean {
        val uri = Uri.parse(rawUrl)
        if (!"https".equals(uri.scheme, ignoreCase = true)) return false
        if (!uri.userInfo.isNullOrEmpty()) return false
        val port = uri.port
        if (port != -1 && port != 443) return false
        val host = (uri.host ?: "").lowercase()
        return host == PLAYGROUND_HOST || host == PLAYGROUND_UNICODE_HOST || host == AUTH_ISSUER_HOST
    }

    internal fun isPlaygroundOriginUrl(rawUrl: String): Boolean {
        val uri = Uri.parse(rawUrl)
        if (!"https".equals(uri.scheme, ignoreCase = true)) return false
        val host = (uri.host ?: "").lowercase()
        return (host == PLAYGROUND_HOST || host == PLAYGROUND_UNICODE_HOST) &&
            (uri.port == -1 || uri.port == 443) &&
            uri.userInfo.isNullOrEmpty()
    }

    internal fun shouldGoBackBeforeClose(currentUrl: String, canGoBack: Boolean): Boolean {
        if (!canGoBack) return false
        val uri = Uri.parse(currentUrl)
        val host = (uri.host ?: "").lowercase()
        val onPlaygroundOrigin = (host == PLAYGROUND_HOST || host == PLAYGROUND_UNICODE_HOST) &&
            (uri.port == -1 || uri.port == 443) &&
            uri.scheme == "https"
        val fragment = uri.fragment.orEmpty()
        // 游乐场游戏 hash 子路由（如 #/play/hbut_stack）先回退 history 回到总面板，不退出容器。
        val onPlaygroundGameRoute = onPlaygroundOrigin &&
            (fragment.startsWith("play/") || fragment.startsWith("/play/"))
        if (onPlaygroundGameRoute) return true
        val onPlaygroundRoot = onPlaygroundOrigin &&
            (uri.path.isNullOrEmpty() || uri.path == "/")
        return !onPlaygroundRoot
    }

    /**
     * 外层包一层 origin 守卫：只在游乐场精确 HTTPS origin 的主框架执行桥脚本，
     * 授权页（mini.hbut.site）绝不注入桥对象。内层脚本自身也有幂等守卫。
     */
    private fun wrapBridgeScript(bridgeScript: String): String {
        return buildString(bridgeScript.length + 320) {
            append("(function(){try{if(window.top!==window.self)return;")
            append("var h=((window.location&&window.location.hostname)||'').toLowerCase();")
            append("if(h!=='").append(PLAYGROUND_HOST).append("'&&h!=='")
            append(PLAYGROUND_UNICODE_HOST.lowercase()).append("')return;}catch(e){return;}\n")
            append(bridgeScript)
            append("\n})();")
        }
    }

    @Keep
    @JvmStatic
    @SuppressLint("SetJavaScriptEnabled")
    fun open(activity: Activity, url: String, bridgeScript: String): Boolean {
        if (activity.isFinishing || activity.isDestroyed) return false
        if (!isAllowedContainerNavigation(url)) return false
        return runOnUiThreadSync {
            closeInternal()
            try {
                val decor = activity.window.decorView as ViewGroup
                val root = FrameLayout(activity)
                root.tag = "hbut_playground_container"
                root.setBackgroundColor(Color.parseColor("#143C32"))
                root.isFocusable = true
                root.isFocusableInTouchMode = true
                root.elevation = dp(activity, 24).toFloat()

                val webView = WebView(activity)
                webView.layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                )
                val wrappedScript = wrapBridgeScript(bridgeScript)
                webView.settings.javaScriptEnabled = true
                webView.settings.domStorageEnabled = true
                webView.settings.mediaPlaybackRequiresUserGesture = false
                webView.settings.useWideViewPort = true
                webView.settings.loadWithOverviewMode = true
                webView.settings.builtInZoomControls = false
                webView.settings.displayZoomControls = false
                val currentUa = webView.settings.userAgentString.orEmpty()
                if (!currentUa.contains("MiniHBUT-AppCenter/")) {
                    webView.settings.userAgentString = "$currentUa MiniHBUT-AppCenter/1.0"
                }

                CookieManager.getInstance().setAcceptCookie(true)
                CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)

                if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                    WebViewCompat.addDocumentStartJavaScript(
                        webView,
                        wrappedScript,
                        setOf(PLAYGROUND_ORIGIN),
                    )
                }
                webView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        view: WebView,
                        request: WebResourceRequest,
                    ): Boolean {
                        if (!request.isForMainFrame) return false
                        return handleNavigation(activity, request.url.toString(), isAllowedContainerNavigation(view.url.orEmpty()))
                    }

                    @Deprecated("Deprecated in Java")
                    override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
                        return handleNavigation(activity, url)
                    }

                    private fun handleNavigation(act: Activity, rawUrl: String, controlled: Boolean = false): Boolean {
                        val uri = try {
                            Uri.parse(rawUrl)
                        } catch (_: Exception) {
                            return true
                        }
                        val scheme = uri.scheme?.lowercase().orEmpty()
                        if (scheme == "minihbut") {
                            // 旧回调无法确认主框架，仅允许显式确认。
                            safeNativeEvent(if (controlled) "school_login_deeplink" else "school_login_manual", rawUrl)
                            return true
                        }
                        if (scheme == "https" && isAllowedContainerNavigation(rawUrl)) {
                            return false
                        }
                        if (scheme == "http" || scheme == "https") {
                            openInExternalBrowser(act, rawUrl)
                        }
                        return true
                    }

                    override fun onPageStarted(
                        view: WebView?,
                        pageUrl: String?,
                        favicon: android.graphics.Bitmap?,
                    ) {
                        super.onPageStarted(view, pageUrl, favicon)
                        val current = pageUrl.orEmpty()
                        lastKnownUrl = current
                        view?.evaluateJavascript(wrappedScript, null)
                        safeNativeEvent("page_changed", current)
                    }

                    override fun onPageFinished(view: WebView?, pageUrl: String?) {
                        super.onPageFinished(view, pageUrl)
                        val current = pageUrl.orEmpty()
                        lastKnownUrl = current
                        view?.evaluateJavascript(wrappedScript, null)
                        if (injectedSafeTopPx >= 0) {
                            injectSafeTop(view, injectedSafeTopPx)
                        }
                    }
                }
                webView.webChromeClient = object : WebChromeClient() {
                    override fun onCreateWindow(
                        view: WebView,
                        isDialog: Boolean,
                        isUserGesture: Boolean,
                        resultMsg: android.os.Message,
                    ): Boolean {
                        return false
                    }
                }
                webView.loadUrl(url)
                lastKnownUrl = url

                val capsule = buildCapsule(activity, webView)
                root.addView(webView)
                root.addView(capsule.view)
                capsuleView = capsule.view

                ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
                    val topPx = insets.getInsets(WindowInsetsCompat.Type.statusBars()).top
                    val params = capsule.view.layoutParams as FrameLayout.LayoutParams
                    val newTop = topPx + dp(activity, 6)
                    if (params.topMargin != newTop) {
                        params.topMargin = newTop
                        capsule.view.layoutParams = params
                    }
                    if (topPx != injectedSafeTopPx) {
                        injectedSafeTopPx = topPx
                        injectSafeTop(webView, topPx)
                    }
                    insets
                }

                root.setOnKeyListener { _, keyCode, event ->
                    if (keyCode == KeyEvent.KEYCODE_BACK) {
                        if (event.action == KeyEvent.ACTION_UP) handleBack()
                        true
                    } else {
                        false
                    }
                }

                decor.addView(
                    root,
                    ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    ),
                )
                root.requestApplyInsets()
                root.requestFocus()

                if (activity is ComponentActivity) {
                    val callback = object : OnBackPressedCallback(true) {
                        override fun handleOnBackPressed() {
                            handleBack()
                        }
                    }
                    activity.onBackPressedDispatcher.addCallback(callback)
                    backCallback = callback
                }

                webViewRef = webView
                containerView = root
                true
            } catch (_: Throwable) {
                closeInternal()
                false
            }
        }
    }

    private data class CapsuleHolder(val view: View)

    private fun buildCapsule(activity: Activity, webView: WebView): CapsuleHolder {
        val bar = LinearLayout(activity)
        bar.orientation = LinearLayout.HORIZONTAL
        bar.gravity = Gravity.CENTER_VERTICAL
        val bg = GradientDrawable()
        bg.shape = GradientDrawable.RECTANGLE
        bg.cornerRadius = dp(activity, 17).toFloat()
        bg.setColor(Color.argb(0xEA, 0xFF, 0xFF, 0xFF))
        bg.setStroke(maxOf(1, dp(activity, 1)), Color.argb(0x3A, 0x00, 0x00, 0x00))
        bar.background = bg
        bar.elevation = dp(activity, 6).toFloat()

        val params = FrameLayout.LayoutParams(dp(activity, 96), dp(activity, 34))
        params.gravity = Gravity.TOP or Gravity.END
        params.topMargin = dp(activity, 40)
        params.marginEnd = dp(activity, 10)
        bar.layoutParams = params

        val more = TextView(activity)
        more.text = "•••"
        more.textSize = 15f
        more.typeface = Typeface.DEFAULT_BOLD
        more.gravity = Gravity.CENTER
        more.setTextColor(Color.parseColor("#1F2D28"))
        more.setPadding(0, 0, 0, dp(activity, 4))
        more.layoutParams = LinearLayout.LayoutParams(
            dp(activity, 58),
            LinearLayout.LayoutParams.MATCH_PARENT,
        )
        more.contentDescription = "更多"
        more.isClickable = true
        more.setOnClickListener { anchor -> showMoreMenu(activity, anchor, webView) }

        val divider = View(activity)
        divider.setBackgroundColor(Color.argb(0x22, 0x00, 0x00, 0x00))
        divider.layoutParams = LinearLayout.LayoutParams(maxOf(1, dp(activity, 1)), dp(activity, 18))

        val closeBtn = TextView(activity)
        closeBtn.text = "✕"
        closeBtn.textSize = 14f
        closeBtn.gravity = Gravity.CENTER
        closeBtn.setTextColor(Color.parseColor("#1F2D28"))
        closeBtn.layoutParams = LinearLayout.LayoutParams(
            dp(activity, 37),
            LinearLayout.LayoutParams.MATCH_PARENT,
        )
        closeBtn.contentDescription = "关闭"
        closeBtn.isClickable = true
        closeBtn.setOnClickListener { safeNativeEvent("close", "") }

        bar.addView(more)
        bar.addView(divider)
        bar.addView(closeBtn)
        return CapsuleHolder(bar)
    }

    private fun showMoreMenu(activity: Activity, anchor: View, webView: WebView) {
        try {
            val popup = PopupMenu(activity, anchor)
            popup.menu.add(0, 1, 0, "刷新页面")
            popup.menu.add(0, 2, 1, "在浏览器打开")
            popup.menu.add(0, 3, 2, "退出登录")
            popup.setOnMenuItemClickListener { item ->
                when (item.itemId) {
                    1 -> runOnUiThreadSync {
                        try {
                            webView.reload()
                            true
                        } catch (_: Throwable) {
                            false
                        }
                    }
                    2 -> openInExternalBrowser(activity, PLAYGROUND_ORIGIN)
                    3 -> safeNativeEvent("logout", "")
                }
                true
            }
            popup.show()
        } catch (_: Throwable) {
            // Activity 状态异常时不弹出菜单。
        }
    }

    private fun openInExternalBrowser(activity: Activity, url: String): Boolean {
        return try {
            val uri = Uri.parse(url)
            if (uri.scheme != "https") return false
            activity.startActivity(Intent(Intent.ACTION_VIEW, uri))
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun injectSafeTop(view: WebView?, topPx: Int) {
        view ?: return
        val density = view.context.resources.displayMetrics.density
        val cssPx = (topPx / density).coerceAtLeast(0f)
        view.evaluateJavascript(
            "document.documentElement.style.setProperty('--android-safe-top','${cssPx}px');",
            null,
        )
    }

    private fun handleBack() {
        runOnUiThreadSync {
            val webView = webViewRef
            if (webView == null) {
                safeNativeEvent("back", "")
                return@runOnUiThreadSync true
            }
            val current = try {
                webView.url ?: lastKnownUrl
            } catch (_: Throwable) {
                lastKnownUrl
            }
            val canBack = try {
                webView.canGoBack()
            } catch (_: Throwable) {
                false
            }
            if (shouldGoBackBeforeClose(current, canBack)) {
                webView.goBack()
            } else {
                safeNativeEvent("back", "")
            }
            true
        }
    }

    @Keep
    @JvmStatic
    fun close(activity: Activity): Boolean {
        return runOnUiThreadSync { closeInternal() }
    }

    private fun closeInternal(): Boolean {
        backCallback?.let { callback ->
            try {
                callback.remove()
            } catch (_: Throwable) {
            }
        }
        backCallback = null

        val root = containerView
        val webView = webViewRef
        containerView = null
        webViewRef = null
        capsuleView = null

        try {
            webView?.stopLoading()
            webView?.webViewClient = WebViewClient()
            webView?.webChromeClient = null
            (webView?.parent as? ViewGroup)?.removeView(webView)
            webView?.destroy()
        } catch (_: Throwable) {
        }
        try {
            (root?.parent as? ViewGroup)?.removeView(root)
        } catch (_: Throwable) {
        }
        return true
    }

    @Keep
    @JvmStatic
    fun isOpen(): Boolean {
        val root = containerView ?: return false
        return root.parent != null
    }

    @Keep
    @JvmStatic
    fun navigate(activity: Activity, url: String): Boolean {
        if (!isAllowedContainerNavigation(url)) return false
        return runOnUiThreadSync {
            val webView = webViewRef ?: return@runOnUiThreadSync false
            webView.loadUrl(url)
            lastKnownUrl = url
            true
        }
    }

    @Keep
    @JvmStatic
    fun reload(activity: Activity): Boolean {
        return runOnUiThreadSync {
            val webView = webViewRef ?: return@runOnUiThreadSync false
            webView.reload()
            true
        }
    }

    @Keep
    @JvmStatic
    fun evalJs(activity: Activity, script: String): Boolean {
        if (script.isEmpty() || script.length > MAX_BRIDGE_MESSAGE_CHARS) return false
        return runOnUiThreadSync {
            val webView = webViewRef ?: return@runOnUiThreadSync false
            webView.evaluateJavascript(script, null)
            true
        }
    }

    @Keep
    @JvmStatic
    fun currentUrl(): String {
        return lastKnownUrl
    }

    /**
     * 只清除游乐场域名的 Cookie（会话与事务 Cookie），绝不清除全 App 的 CookieManager。
     */
    @Keep
    @JvmStatic
    fun clearCookies(): Boolean {
        return try {
            val manager = CookieManager.getInstance()
            val raw = manager.getCookie(PLAYGROUND_ORIGIN).orEmpty()
            for (part in raw.split(';')) {
                val trimmed = part.trim()
                if (trimmed.isEmpty()) continue
                val name = trimmed.substringBefore('=').trim()
                if (name.isEmpty()) continue
                manager.setCookie(
                    PLAYGROUND_ORIGIN,
                    "$name=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; Secure; HttpOnly",
                )
            }
            manager.flush()
            true
        } catch (_: Throwable) {
            false
        }
    }

    @Keep
    @JvmStatic
    fun setVisible(activity: Activity, visible: Boolean): Boolean {
        return runOnUiThreadSync {
            val root = containerView ?: return@runOnUiThreadSync false
            root.visibility = if (visible) View.VISIBLE else View.GONE
            backCallback?.isEnabled = visible
            true
        }
    }

    @Keep
    external fun nativeOnEvent(action: String, detail: String)

    private fun safeNativeEvent(action: String, detail: String) {
        try {
            nativeOnEvent(action, detail)
        } catch (_: Throwable) {
        }
    }
}
