package com.hbut.mini.background

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.hbut.mini.MainActivity

/** 只通过固定页面标识唤醒宿主，不携带账号、成绩、消息标题或认证材料。 */
internal enum class NotificationDestination(private val view: String, private val requestCode: Int) {
    GRADES("grades", 2101),
    EXAMS("exams", 2102),
    SCHOOL_INBOX("school_inbox", 2103);

    fun pendingIntent(context: Context): PendingIntent {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("minihbut://notification/$view"), context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }
}
