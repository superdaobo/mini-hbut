package com.hbut.mini.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject

/**
 * Widget 渲染器 — 构建 RemoteViews 并推送到 AppWidgetManager。
 */
object WidgetRenderer {

    fun updateWidgets(context: Context, appWidgetManager: AppWidgetManager, ids: IntArray) {
        ids.forEach { id -> updateWidget(context, appWidgetManager, id) }
    }

    fun updateWidget(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int) {
        val packageName = context.packageName
        val options = appWidgetManager.getAppWidgetOptions(appWidgetId)
        val layoutName = WidgetLayoutHelper.resolveLayoutName(options)
        val layoutId = context.resources.getIdentifier(layoutName, "layout", packageName)
        if (layoutId == 0) return

        val views = RemoteViews(packageName, layoutId)
        val store = WidgetDataStore(context)
        val snapshotJson = store.readSnapshot()
        val themeColor = parseColor(store.readThemeColor())
        // #758：应用强制 light/dark 时覆盖背景与中性文字色；system 模式零干预
        val themeMode = WidgetThemeMode.resolve(context)
        val snapshot = WidgetScheduleResolver.resolveToday(snapshotJson)
        val date = snapshot?.optString("date", "") ?: ""
        val weekIndex = snapshot?.optInt("week_index", 0) ?: 0
        // 没有 schedule_index 时，旧日期快照绝不能当作今天的真实课程。
        val snapshotDate = try { java.time.LocalDate.parse(date) } catch (_: Exception) { null }
        val today = try {
            java.time.LocalDate.parse(WidgetScheduleResolver.todayDateString())
        } catch (_: Exception) {
            java.time.LocalDate.now()
        }
        val outdated = snapshot != null && snapshotDate != today
        val coverageMissing = snapshot?.optBoolean("coverage_missing") == true
        val courses = if (outdated) JSONArray() else snapshot?.optJSONArray("courses")
        val courseCount = courses?.length() ?: 0
        val emptyMessage = when {
            outdated -> "课程数据已过期，请打开应用刷新"
            coverageMissing -> WidgetLayoutHelper.emptyStateMessage(context, snapshot)
            snapshot != null && WidgetLayoutHelper.isStale(snapshot) && courseCount == 0 ->
                "课表可能已变化，请打开应用更新"
            else -> WidgetLayoutHelper.emptyStateMessage(context, snapshot)
        }
        val stale = (snapshot != null && WidgetLayoutHelper.isStale(snapshot)) || outdated

        val titleId = context.resources.getIdentifier("widget_title", "id", packageName)
        val overflowId = context.resources.getIdentifier("widget_overflow_tag", "id", packageName)
        val emptyId = context.resources.getIdentifier("widget_empty", "id", packageName)
        val listId = context.resources.getIdentifier("widget_list", "id", packageName)

        if (titleId != 0) {
            val titleText = when {
                weekIndex > 0 && date.isNotEmpty() -> {
                    // #759：快照过期时标题日期显示今天（列表内容仍为旧快照，由陈旧标记提示）
                    val displayDate = formatDateChinese(if (outdated) today.toString() else date)
                    "今日课程 · $displayDate"
                }
                emptyMessage.isNotEmpty() -> emptyMessage
                else -> "今日课程"
            }
            views.setTextViewText(titleId, titleText)
        }

        // #1029：周几徽章（毛玻璃头部的胶囊标签）。
        val weekBadgeId = context.resources.getIdentifier("widget_week_badge", "id", packageName)
        if (weekBadgeId != 0) {
            val weekday = snapshot?.optInt("weekday", 0) ?: 0
            val weekdayText = when (weekday) {
                1 -> "周一"; 2 -> "周二"; 3 -> "周三"; 4 -> "周四"
                5 -> "周五"; 6 -> "周六"; 7 -> "周日"
                else -> ""
            }
            if (weekdayText.isNotEmpty() && !outdated) {
                views.setTextViewText(weekBadgeId, weekdayText)
                views.setViewVisibility(weekBadgeId, View.VISIBLE)
            } else {
                views.setViewVisibility(weekBadgeId, View.GONE)
            }
        }

        // #1029：脚注——「更新于 HH:mm · N 节课」，让桌面直接看到数据新鲜度。
        // 陈旧/过期时交给 overflow 标签提示，避免同屏出现两条时效文案。
        val footerId = context.resources.getIdentifier("widget_footer", "id", packageName)
        if (footerId != 0) {
            val updated = formatUpdatedAt(snapshot?.optString("generated_at").orEmpty())
            val footerText = when {
                updated.isNotEmpty() && courseCount > 0 -> "$updated · ${courseCount} 节课"
                updated.isNotEmpty() -> updated
                else -> ""
            }
            if (footerText.isNotEmpty() && !stale) {
                views.setTextViewText(footerId, footerText)
                views.setViewVisibility(footerId, View.VISIBLE)
            } else {
                views.setViewVisibility(footerId, View.GONE)
            }
        }

        // #1029：今日日程（独立存储，按今天过滤后最多展示 2 条）。
        val eventsContainerId =
            context.resources.getIdentifier("widget_events_container", "id", packageName)
        if (eventsContainerId != 0) {
            val todayKey = if (outdated) {
                WidgetScheduleResolver.todayDateString()
            } else {
                date.ifEmpty { WidgetScheduleResolver.todayDateString() }
            }
            val todayEvents = readTodayEvents(context, todayKey)
            if (todayEvents.isNotEmpty()) {
                val line1Id = context.resources.getIdentifier("widget_event_line_1", "id", packageName)
                val line2Id = context.resources.getIdentifier("widget_event_line_2", "id", packageName)
                if (line1Id != 0) views.setTextViewText(line1Id, formatEventLine(todayEvents[0]))
                if (line2Id != 0) {
                    if (todayEvents.size > 1) {
                        views.setTextViewText(line2Id, formatEventLine(todayEvents[1]))
                        views.setViewVisibility(line2Id, View.VISIBLE)
                    } else {
                        views.setViewVisibility(line2Id, View.GONE)
                    }
                }
                views.setViewVisibility(eventsContainerId, View.VISIBLE)
            } else {
                views.setViewVisibility(eventsContainerId, View.GONE)
            }
        }

        if (overflowId != 0) {
            val capacity = WidgetLayoutHelper.listCapacity(layoutName)
            if (courseCount > capacity) {
                views.setTextViewText(overflowId, "+${courseCount - capacity} 节")
                views.setTextColor(overflowId, themeColor)
                views.setViewVisibility(overflowId, View.VISIBLE)
            } else if (stale && !coverageMissing) {
                // #759：跨天旧快照显示「数据更新于 X月X日」，其余陈旧沿用通用提示
                val staleText = if (outdated && date.isNotEmpty()) {
                    WidgetLayoutHelper.outdatedHint(context, date)
                } else {
                    WidgetLayoutHelper.staleHint(context)
                }
                views.setTextViewText(overflowId, staleText)
                views.setTextColor(overflowId, themeColor)
                views.setViewVisibility(overflowId, View.VISIBLE)
            } else {
                views.setViewVisibility(overflowId, View.GONE)
            }
        }

        val deepLinkDate = when {
            outdated -> today.toString()
            date.isNotEmpty() -> date
            else -> WidgetScheduleResolver.todayDateString()
        }
        val rootPendingIntent = WidgetDeepLink.pendingIntent(
            context,
            appWidgetId,
            WidgetDeepLink.scheduleUri(deepLinkDate)
        )

        val rootId = context.resources.getIdentifier("widget_root", "id", packageName)
        if (rootId != 0) {
            views.setOnClickPendingIntent(rootId, rootPendingIntent)
        }
        // #758：强制模式下覆盖背景（system 模式保持布局默认的 @drawable/widget_background）
        WidgetThemeMode.applyBackground(context, themeMode, views, rootId)
        // #758：强制模式下覆盖标题/空态文案的中性色
        WidgetThemeMode.bindTextColor(context, themeMode, views, titleId, "widget_text_primary")
        WidgetThemeMode.bindTextColor(context, themeMode, views, emptyId, "widget_text_secondary")

        if (WidgetLayoutHelper.isCompactLayout(layoutName)) {
            bindCompactCourse(context, views, courses, themeColor, themeMode)
            if (listId != 0) views.setViewVisibility(listId, View.GONE)
            if (emptyId != 0) views.setViewVisibility(emptyId, View.GONE)
        } else {
            bindListCourse(context, views, appWidgetId, appWidgetManager, listId, emptyId, courseCount, emptyMessage, rootPendingIntent)
        }

        appWidgetManager.updateAppWidget(appWidgetId, views)
        if (listId != 0 && courseCount > 0 && !WidgetLayoutHelper.isCompactLayout(layoutName)) {
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetId, listId)
        }
    }

    private fun bindCompactCourse(
        context: Context,
        views: RemoteViews,
        courses: JSONArray?,
        themeColor: Int,
        themeMode: String
    ) {
        val packageName = context.packageName
        val nameId = context.resources.getIdentifier("widget_next_course_name", "id", packageName)
        val timeId = context.resources.getIdentifier("widget_next_course_time", "id", packageName)
        val locationId = context.resources.getIdentifier("widget_next_course_location", "id", packageName)
        val locIconId = context.resources.getIdentifier("widget_next_loc_icon", "id", packageName)

        if (courses == null || courses.length() == 0) {
            if (nameId != 0) views.setTextViewText(nameId, "")
            if (timeId != 0) views.setTextViewText(timeId, "")
            if (locationId != 0) views.setViewVisibility(locationId, View.GONE)
            if (locIconId != 0) views.setViewVisibility(locIconId, View.GONE)
            return
        }

        val next = courses.getJSONObject(0)
        val periodStart = next.optInt("period_start", 0)
        val periodEnd = next.optInt("period_end", periodStart)
        val periodText = if (periodStart == periodEnd) "${periodStart}节" else "${periodStart}-${periodEnd}节"
        val timeStart = next.optString("time_start", "")
        val timeEnd = next.optString("time_end", "")
        val name = next.optString("name", "")
        val location = next.optString("location", "")

        if (nameId != 0) views.setTextViewText(nameId, name)
        if (timeId != 0) {
            views.setTextViewText(timeId, "$periodText $timeStart-$timeEnd")
            views.setTextColor(timeId, themeColor)
        }
        if (locationId != 0) {
            if (location.isNotEmpty()) {
                views.setTextViewText(locationId, location)
                views.setViewVisibility(locationId, View.VISIBLE)
            } else {
                views.setViewVisibility(locationId, View.GONE)
            }
        }
        // #1029：地点为空时连图标一起隐藏，避免只剩一个孤零零的定位图标。
        if (locIconId != 0) {
            views.setViewVisibility(
                locIconId,
                if (location.isNotEmpty()) View.VISIBLE else View.GONE
            )
        }
        // #758：强制模式下覆盖中性文字色（时间行沿用品牌主题色）
        WidgetThemeMode.bindTextColor(context, themeMode, views, nameId, "widget_text_primary")
        WidgetThemeMode.bindTextColor(context, themeMode, views, locationId, "widget_location_text")
    }

    private fun bindListCourse(
        context: Context,
        views: RemoteViews,
        appWidgetId: Int,
        appWidgetManager: AppWidgetManager,
        listId: Int,
        emptyId: Int,
        courseCount: Int,
        emptyMessage: String,
        rootPendingIntent: android.app.PendingIntent
    ) {
        if (listId == 0) return

        if (courseCount > 0) {
            val serviceIntent = Intent(context, TodayCoursesRemoteViewsService::class.java).apply {
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
                data = Uri.parse(toUri(Intent.URI_INTENT_SCHEME))
            }
            views.setRemoteAdapter(listId, serviceIntent)
            views.setPendingIntentTemplate(listId, rootPendingIntent)
            views.setViewVisibility(listId, View.VISIBLE)
            if (emptyId != 0) views.setViewVisibility(emptyId, View.GONE)
        } else {
            views.setViewVisibility(listId, View.GONE)
            if (emptyId != 0) {
                views.setTextViewText(emptyId, emptyMessage.ifEmpty { "今日无课" })
                views.setViewVisibility(emptyId, View.VISIBLE)
            }
        }
    }

    /**
     * #1029：把快照 generated_at（ISO-8601 UTC）转成北京时间「更新于 HH:mm」。
     * 解析失败返回空串（不展示误导性的时间）。
     */
    private fun formatUpdatedAt(raw: String): String {
        if (raw.isBlank()) return ""
        return try {
            val instant = java.time.Instant.parse(raw)
            val formatter = java.time.format.DateTimeFormatter
                .ofPattern("HH:mm", java.util.Locale.CHINA)
                .withZone(java.time.ZoneId.of("Asia/Shanghai"))
            "更新于 " + formatter.format(instant)
        } catch (_: Exception) {
            ""
        }
    }

    /**
     * #1029：读取「今天」的日程（按 date 字段过滤，按开始时间排序，最多 2 条）。
     * 数据来自前端 write_widget_events 写入的独立 JSON；解析失败视为无日程。
     */
    private fun readTodayEvents(context: Context, today: String): List<JSONObject> {
        val raw = WidgetDataStore(context).readEvents()
        if (raw.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length())
                .mapNotNull { index -> arr.optJSONObject(index) }
                .filter { it.optString("date") == today }
                .sortedBy { it.optString("start") }
                .take(2)
        } catch (_: Exception) {
            emptyList()
        }
    }

    /** 单条日程行文案：「📌 14:30-15:30 组会」。 */
    private fun formatEventLine(event: JSONObject): String {
        val start = event.optString("start")
        val end = event.optString("end")
        val time = when {
            start.isNotEmpty() && end.isNotEmpty() -> "$start-$end "
            start.isNotEmpty() -> "$start "
            else -> ""
        }
        return "📌 $time${event.optString("title")}"
    }

    private fun formatDateChinese(date: String): String {
        return try {
            val parts = date.split("-")
            if (parts.size == 3) {
                val month = parts[1].trimStart('0')
                val day = parts[2].trimStart('0')
                "${month}月${day}日"
            } else {
                date
            }
        } catch (_: Exception) {
            date
        }
    }

    private fun parseColor(hex: String): Int {
        return try {
            android.graphics.Color.parseColor(hex)
        } catch (_: Exception) {
            android.graphics.Color.parseColor("#2563eb")
        }
    }
}
