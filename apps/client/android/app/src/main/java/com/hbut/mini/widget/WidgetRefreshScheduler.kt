package com.hbut.mini.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.Calendar
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/**
 * Widget 刷新调度器。
 * 主 App 写入快照后立即刷新；后台使用 WorkManager 15 分钟兜底重绘，避开
 * AppWidgetProvider updatePeriodMillis 至少 30 分钟的系统限制。
 */
object WidgetRefreshScheduler {
    private const val PERIODIC_WORK_NAME = "mini_hbut_widget_periodic_refresh"
    private const val ONESHOT_WORK_NAME = "mini_hbut_widget_immediate_refresh"
    private const val MIDNIGHT_ALARM_REQUEST_CODE = 42001

    /**
     * 计算亚洲/上海时区次日 00:00:05 的触发时间戳（毫秒），避免紧贴零点系统时钟抖动。
     */
    internal fun computeNextMidnightTriggerMillis(nowMillis: Long = System.currentTimeMillis()): Long {
        val cal = Calendar.getInstance(TimeZone.getTimeZone("Asia/Shanghai")).apply {
            timeInMillis = nowMillis
            add(Calendar.DAY_OF_YEAR, 1)
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 5)
            set(Calendar.MILLISECOND, 0)
        }
        return cal.timeInMillis
    }

    private fun buildMidnightPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context.applicationContext, TodayCoursesProvider::class.java).apply {
            action = TodayCoursesProvider.ACTION_REFRESH
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getBroadcast(
            context.applicationContext,
            MIDNIGHT_ALARM_REQUEST_CODE,
            intent,
            flags
        )
    }

    /**
     * #1439：调度次日零点跨天刷新（显式广播不受 Android 8+ 隐式广播限制）。
     * 使用 setAndAllowWhileIdle 兼顾 Doze 唤醒且无需 SCHEDULE_EXACT_ALARM 特殊权限，异常安全回退。
     */
    fun scheduleMidnightRefresh(context: Context) {
        if (!hasPinnedInstance(context)) return
        try {
            val alarmManager = context.applicationContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
                ?: return
            val triggerAt = computeNextMidnightTriggerMillis()
            val pendingIntent = buildMidnightPendingIntent(context)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC, triggerAt, pendingIntent)
            } else {
                alarmManager.set(AlarmManager.RTC, triggerAt, pendingIntent)
            }
        } catch (_: Throwable) {
            // 系统受限或厂商 ROM 拦截时静默回退到 WorkManager 15 分钟周期任务
        }
    }

    fun cancelMidnightRefresh(context: Context) {
        try {
            val alarmManager = context.applicationContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
                ?: return
            alarmManager.cancel(buildMidnightPendingIntent(context))
        } catch (_: Throwable) {
            // 忽略取消异常
        }
    }

    /**
     * 注册周期刷新与次日零点跨天刷新。在第一个 widget 实例被添加、App 启动或系统重启后调用。
     */
    fun ensurePeriodic(context: Context) {
        if (!hasPinnedInstance(context)) return
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.NOT_REQUIRED)
            .build()
        val request = PeriodicWorkRequestBuilder<WidgetRefreshWorker>(15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .build()
        WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
            PERIODIC_WORK_NAME,
            ExistingPeriodicWorkPolicy.UPDATE,
            request
        )
        scheduleMidnightRefresh(context)
    }

    /**
     * 取消周期刷新与零点闹钟。
     * 在最后一个 widget 实例被移除时调用。
     */
    fun cancelPeriodic(context: Context) {
        WorkManager.getInstance(context.applicationContext).cancelUniqueWork(PERIODIC_WORK_NAME)
        WorkManager.getInstance(context.applicationContext).cancelUniqueWork(ONESHOT_WORK_NAME)
        cancelMidnightRefresh(context)
    }

    /**
     * 请求 WorkManager 尽快补一次刷新，防止部分桌面启动器忽略直接 updateAppWidget。
     */
    fun enqueueImmediate(context: Context) {
        if (!hasPinnedInstance(context)) return
        val request = OneTimeWorkRequestBuilder<WidgetRefreshWorker>().build()
        WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
            ONESHOT_WORK_NAME,
            ExistingWorkPolicy.REPLACE,
            request
        )
    }

    /**
     * 立即触发一次 widget 刷新：重新渲染 RemoteViews 并通知列表数据变更。
     */
    fun triggerImmediate(context: Context) {
        val mgr = AppWidgetManager.getInstance(context)
        val ids = mgr.getAppWidgetIds(ComponentName(context, TodayCoursesProvider::class.java))
        if (ids.isNotEmpty()) {
            WidgetRenderer.updateWidgets(context, mgr, ids)
            mgr.notifyAppWidgetViewDataChanged(
                ids,
                context.resources.getIdentifier("widget_list", "id", context.packageName)
            )
        }
    }

    fun triggerElectricityImmediate(context: Context) {
        val mgr = AppWidgetManager.getInstance(context)
        val ids = mgr.getAppWidgetIds(ComponentName(context, ElectricityWidgetProvider::class.java))
        ids.forEach { id ->
            ElectricityWidgetRenderer.updateWidget(context, mgr, id)
        }
    }

    fun triggerExamImmediate(context: Context) {
        val mgr = AppWidgetManager.getInstance(context)
        val ids = mgr.getAppWidgetIds(ComponentName(context, ExamWidgetProvider::class.java))
        ids.forEach { id ->
            ExamWidgetRenderer.updateWidget(context, mgr, id)
        }
    }

    fun triggerAllImmediate(context: Context) {
        triggerImmediate(context)
        triggerElectricityImmediate(context)
        triggerExamImmediate(context)
    }

    /**
     * 检查是否存在已添加的 widget 实例。
     */
    fun hasPinnedInstance(context: Context): Boolean {
        val mgr = AppWidgetManager.getInstance(context)
        return mgr.getAppWidgetIds(ComponentName(context, TodayCoursesProvider::class.java)).isNotEmpty() ||
            mgr.getAppWidgetIds(ComponentName(context, ElectricityWidgetProvider::class.java)).isNotEmpty() ||
            mgr.getAppWidgetIds(ComponentName(context, ExamWidgetProvider::class.java)).isNotEmpty()
    }
}
