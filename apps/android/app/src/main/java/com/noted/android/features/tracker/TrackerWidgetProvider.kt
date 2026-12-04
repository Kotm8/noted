package com.noted.android.features.tracker

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.createBitmap
import androidx.core.graphics.toColorInt
import androidx.core.graphics.withClip
import androidx.core.net.toUri
import com.noted.android.MainActivity
import com.noted.android.R
import com.noted.android.data.text
import java.util.Locale

class TrackerWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        TrackerWidget.redraw(context, ids)
        TrackerWidget.startUpdates(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context, manager: AppWidgetManager, id: Int, options: Bundle,
    ) = TrackerWidget.redraw(context, intArrayOf(id))

    override fun onDisabled(context: Context) = TrackerWidget.stopUpdatesIfUnused(context)

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == CONTROL) {
            TrackerWidget.enqueueAction(
                context, intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1),
                intent.getStringExtra("token").orEmpty(), intent.getIntExtra("revision", 0),
                intent.getStringExtra("action").orEmpty(), intent.getStringExtra("activity"),
            )
        } else super.onReceive(context, intent)
    }

    internal enum class Size { SMALL, WIDE, LARGE }

    companion object {
        private const val CONTROL = "com.noted.android.widget.TRACKER_ACTION"
        private const val WIDE_WIDTH = 210
        private const val LARGE_HEIGHT = 174
        private const val LANE_WIDTH = 240
        private const val LANE_HEIGHT = 16
        private const val FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT

        internal fun render(context: Context, ids: IntArray, data: TrackerWidgetData?, signedIn: Boolean) {
            val manager = AppWidgetManager.getInstance(context)
            for (id in ids) {
                val views = if (Build.VERSION.SDK_INT >= 31) {
                    RemoteViews(mapOf(
                        SizeF(108f, 100f) to layout(context, id, Size.SMALL, data, signedIn),
                        SizeF(WIDE_WIDTH.toFloat(), 100f) to layout(context, id, Size.WIDE, data, signedIn),
                        SizeF(WIDE_WIDTH.toFloat(), LARGE_HEIGHT.toFloat()) to layout(context, id, Size.LARGE, data, signedIn),
                    ))
                } else {
                    val options = manager.getAppWidgetOptions(id)
                    val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, WIDE_WIDTH)
                    val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 100)
                    val size = when {
                        width < WIDE_WIDTH -> Size.SMALL
                        height >= LARGE_HEIGHT -> Size.LARGE
                        else -> Size.WIDE
                    }
                    layout(context, id, size, data, signedIn)
                }
                manager.updateAppWidget(id, views)
            }
        }

        internal fun layout(context: Context, id: Int, size: Size, data: TrackerWidgetData?, signedIn: Boolean): RemoteViews {
            val resource = if (size == Size.SMALL) R.layout.tracker_widget_small else R.layout.tracker_widget_wide
            val views = RemoteViews(context.packageName, resource)
            val requiresSignIn = !signedIn || data?.status == "signed-out"
            if (data?.tracker == null || requiresSignIn) {
                views.visible(R.id.widget_content, false)
                views.visible(R.id.widget_prompt, true)
                val prompt = when {
                    requiresSignIn -> context.getString(R.string.tracker_widget_sign_in)
                    data?.status == "offline" -> "Reconnect to load tracker"
                    else -> context.getString(R.string.tracker_widget_loading)
                }
                views.setTextViewText(R.id.widget_prompt, prompt)
                val intent = if (requiresSignIn) {
                    PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), FLAGS)
                } else picker(context, id)
                views.setOnClickPendingIntent(R.id.widget_prompt, intent)
                return views
            }

            views.visible(R.id.widget_content, true)
            views.visible(R.id.widget_prompt, false)
            val running = data.active != null
            val hasSession = running || data.paused != null
            val name = data.current?.name ?: if (hasSession) "Tracking" else context.getString(R.string.tracker_widget_choose)
            val picker = picker(context, id)
            views.setTextViewText(R.id.widget_activity, name)
            views.setTextColor(R.id.widget_activity, activityColor(context, data.current?.color, R.color.widget_text))
            views.setContentDescription(R.id.widget_picker,
                if (hasSession) "${context.getString(R.string.tracker_widget_choose)}, current $name"
                else context.getString(R.string.tracker_widget_choose))
            views.setOnClickPendingIntent(R.id.widget_picker, picker)

            val boot = TrackerWidget.boot(context)
            val elapsed = data.elapsedSeconds(boot)
            views.visible(R.id.widget_elapsed, !running)
            views.visible(R.id.widget_chronometer, running)
            views.setTextViewText(R.id.widget_elapsed, elapsedLabel(elapsed))
            views.setChronometer(R.id.widget_chronometer, SystemClock.elapsedRealtime() - elapsed * 1000, null, running)

            views.visible(R.id.widget_start, !hasSession)
            views.visible(R.id.widget_pause, hasSession)
            views.visible(R.id.widget_control_gap, hasSession && size != Size.SMALL)
            views.visible(R.id.widget_stop, hasSession)
            views.setOnClickPendingIntent(R.id.widget_start, picker)
            if (hasSession) {
                val toggle = if (running) "pause" else "resume"
                val description = if (running) R.string.tracker_widget_pause else R.string.tracker_widget_resume
                views.setContentDescription(R.id.widget_pause, context.getString(description))
                views.setImageViewResource(R.id.widget_pause, if (running) R.drawable.widget_tracker_pause else R.drawable.widget_tracker_play)
                views.setOnClickPendingIntent(R.id.widget_pause, control(context, id, data, toggle))
                views.setOnClickPendingIntent(R.id.widget_stop, control(context, id, data, "stop"))
            }

            val now = data.now(boot)
            val timeline = data.timeline(now)
            val next = timeline.next
            val summary = when {
                data.status == "offline" && size == Size.SMALL -> "Offline"
                data.status == "offline" -> "Offline · showing last update"
                !data.scheduleAvailable -> "Schedule unavailable"
                size == Size.SMALL && next != null -> "Next ${data.eventTime(next.start, now)}\n${next.name}"
                size != Size.WIDE && next != null -> "Next ${data.eventTime(next.start, now)}  ${next.name}"
                size == Size.SMALL && !hasSession -> "No upcoming plan"
                else -> ""
            }
            views.visible(R.id.widget_summary, summary.isNotEmpty())
            views.setTextViewText(R.id.widget_summary, summary)
            if (size != Size.SMALL) {
                val labels = intArrayOf(R.id.widget_time_start, R.id.widget_time_mid, R.id.widget_time_end)
                labels.zip(timeline.labels).forEach { (view, text) -> views.setTextViewText(view, text) }
                views.setImageViewBitmap(R.id.widget_plan, lane(timeline, timeline.planned, showNames = true))
                views.setImageViewBitmap(R.id.widget_actual, lane(timeline, timeline.actual))
                views.setContentDescription(R.id.widget_plan, description("Plan", timeline.planned))
                views.setContentDescription(R.id.widget_actual, description("Actual", timeline.actual))
                recent(context, views, id, data, size)
            }
            return views
        }

        private fun recent(context: Context, views: RemoteViews, id: Int, data: TrackerWidgetData, size: Size) {
            val activities = if (size == Size.LARGE) data.recent else emptyList()
            views.visible(R.id.widget_recents, activities.isNotEmpty())
            views.visible(R.id.widget_recent_gap, activities.size == 2)
            val buttons = intArrayOf(R.id.widget_recent_one, R.id.widget_recent_two)
            buttons.forEachIndexed { index, view ->
                val activity = activities.getOrNull(index)
                views.visible(view, activity != null)
                if (activity != null) {
                    views.setTextViewText(view, activity.name)
                    views.setTextColor(view, activityColor(context, activity.color, R.color.widget_text))
                    views.setOnClickPendingIntent(view, control(context, id, data, "start", activity.id))
                }
            }
        }

        private fun picker(context: Context, id: Int): PendingIntent {
            val target = Intent(context, TrackerWidgetPickerActivity::class.java)
                .setData("noted-widget://picker/$id".toUri())
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_HISTORY)
            return PendingIntent.getActivity(context, id, target, FLAGS)
        }

        private fun control(
            context: Context, id: Int, data: TrackerWidgetData, action: String, activity: String? = null,
        ): PendingIntent {
            val target = Intent(context, TrackerWidgetProvider::class.java)
                .setAction(CONTROL)
                .setData("noted-widget://control/$id/${data.token}/${data.revision}/$action/${activity.orEmpty()}".toUri())
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .putExtra("token", data.token)
                .putExtra("revision", data.revision)
                .putExtra("action", action)
                .putExtra("activity", activity)
            return PendingIntent.getBroadcast(context, id, target, FLAGS)
        }

        private fun lane(timeline: WidgetTimeline, segments: List<WidgetSegment>, showNames: Boolean = false): Bitmap {
            val bitmap = createBitmap(LANE_WIDTH, LANE_HEIGHT)
            val canvas = Canvas(bitmap)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xff494949.toInt() }
            for (line in listOf(0f, LANE_WIDTH / 2f, LANE_WIDTH - 1f)) {
                canvas.drawRect(line, 0f, line + 1, LANE_HEIGHT.toFloat(), paint)
            }
            for (segment in segments) {
                val left = timeline.fraction(segment.start) * LANE_WIDTH
                val right = (timeline.fraction(segment.end) * LANE_WIDTH).coerceAtLeast(left + 2)
                paint.color = runCatching { segment.color.toColorInt() }.getOrDefault(Color.GRAY)
                if (!showNames && !segment.active) paint.alpha = 148
                canvas.drawRoundRect(left, 1f, right, LANE_HEIGHT - 1f, 3f, 3f, paint)
                if (showNames && right - left >= 30) {
                    paint.color = Color.WHITE
                    paint.textSize = 12f
                    val length = paint.breakText(segment.name, true, right - left - 8, null)
                    val label = if (length < segment.name.length) segment.name.take((length - 1).coerceAtLeast(0)) + "…"
                        else segment.name
                    canvas.withClip(left, 0f, right, LANE_HEIGHT.toFloat()) {
                        drawText(label, left + 4, 12f, paint)
                    }
                }
            }
            return bitmap
        }

        private fun description(label: String, segments: List<WidgetSegment>): String =
            if (segments.isEmpty()) "$label, no entries" else "$label, " +
                segments.map { it.name }.filter(String::isNotBlank).distinct().take(5).joinToString()

        private fun elapsedLabel(seconds: Long): String {
            val minutes = seconds / 60 % 60
            return if (seconds < 3600) String.format(Locale.ROOT, "%02d:%02d", minutes, seconds % 60)
            else String.format(Locale.ROOT, "%d:%02d:%02d", seconds / 3600, minutes, seconds % 60)
        }

        private fun RemoteViews.visible(id: Int, show: Boolean) =
            setViewVisibility(id, if (show) View.VISIBLE else View.GONE)
    }
}

internal fun activityColor(context: Context, value: String?, fallback: Int): Int {
    if (value == null) return context.getColor(fallback)
    val color = runCatching { value.toColorInt() }.getOrElse { return context.getColor(fallback) }
    return if (ColorUtils.calculateContrast(color, context.getColor(R.color.widget_surface)) >= 4.5) color
    else context.getColor(fallback)
}
