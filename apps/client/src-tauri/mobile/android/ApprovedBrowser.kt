package com.hbut.mini.appcenter

import android.app.Activity
import android.net.Uri
import androidx.annotation.Keep
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent

/** Invoked on the foreground Activity by the main-window-only Rust command. */
@Keep
object ApprovedBrowser {
    @JvmStatic
    fun launch(activity: Activity, address: String): Boolean {
        if (activity.isFinishing || activity.isDestroyed) return false
        val uri = Uri.parse(address)
        if (uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null) return false
        return try {
            // Pin the intent to a Custom Tabs provider. Never hand a reviewed URL
            // to an arbitrary app or fall back to a WebView with a Tauri bridge.
            val provider = CustomTabsClient.getPackageName(activity, emptyList()) ?: return false
            val builder = CustomTabsIntent.Builder()
                .setShowTitle(true)
                .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
            if (CustomTabsClient.isEphemeralBrowsingSupported(activity, provider)) {
                builder.setEphemeralBrowsingEnabled(true)
            }
            val tab = builder.build()
            tab.intent.setPackage(provider)
            tab.launchUrl(activity, uri)
            true
        } catch (_: RuntimeException) {
            // The provider can disappear between resolution and launch.
            false
        }
    }
}
