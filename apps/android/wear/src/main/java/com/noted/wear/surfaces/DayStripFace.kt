package com.noted.wear.surfaces

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.text.TextPaint
import android.text.TextUtils
import com.noted.wear.data.WatchData
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import org.json.JSONObject

internal class DayStripFace(
    snapshot: JSONObject?,
    private val now: Instant,
    private val staleAt: Instant?,
) {
    val base = Bitmap.createBitmap(304, 166, Bitmap.Config.ARGB_8888)
    val accent = Bitmap.createBitmap(304, 166, Bitmap.Config.ARGB_8888)
    private val canvas = Canvas(base)
    private val highlights = Canvas(accent)
    private val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG)
    private val visibleAt = staleAt ?: now
    private val hour = visibleAt.atZone(ZoneId.systemDefault()).truncatedTo(ChronoUnit.HOURS)
    private val board = snapshot?.optJSONObject("board")
    private val settings = snapshot?.optJSONObject("settings")
    private val hidden = settings?.optBoolean("hide_contents") == true
    private val plans = WatchData.items(board?.optJSONArray("plans"))
    private val muted = Color.rgb(183, 186, 177)
    private val textColor = Color.rgb(240, 239, 232)

    fun draw() {
        val axis = DateTimeFormatter.ofPattern("HH")
        for (index in 0..2) {
            val label = hour.plusHours(index.toLong()).format(axis)
            val align = listOf(Paint.Align.LEFT, Paint.Align.CENTER, Paint.Align.RIGHT)[index]
            text(canvas, label, 70f + index * 114f, 26f, 19f, muted, align)
        }

        text(canvas, "Plan", 8f, 59f, 19f, muted)
        text(canvas, "Actual", 8f, 91f, 19f, muted)
        band(canvas, 70f, 298f, 40f, Color.rgb(35, 40, 33))
        band(canvas, 70f, 298f, 72f, Color.rgb(35, 40, 33))

        val next = plans
            .asSequence()
            .mapNotNull { plan -> time(plan.optString("start_at"))?.let { it to plan } }
            .filter { (start, _) -> !start.isBefore(visibleAt) }
            .minByOrNull { (start, _) -> start }
        plans.forEach { plan ->
            val from = time(plan.optString("start_at")) ?: return@forEach
            val to = time(plan.optString("end_at")) ?: return@forEach
            val color = if (plan === next?.second) Color.rgb(171, 185, 165) else Color.rgb(97, 109, 98)
            band(canvas, position(from), position(to), 40f, color)
        }
        WatchData.items(board?.optJSONArray("sessions")).forEach { session ->
            val from = time(session.optString("started_at")) ?: return@forEach
            val to = time(session.optString("ended_at")) ?: visibleAt
            band(highlights, position(from), position(minOf(to, visibleAt)), 72f, Color.WHITE)
        }
        if (staleAt == null) {
            paint.color = textColor
            paint.strokeWidth = 2f
            val at = position(now)
            canvas.drawLine(at, 37f, at, 97f, paint)
        }

        if (next == null) {
            text(canvas, "No upcoming plans", 152f, 125f, 22f, muted, Paint.Align.CENTER)
        } else {
            val start = WatchData.time(next.first.toString())
            val title = if (hidden) "Planned activity" else next.second.optString("title")
            paint.textSize = 23f
            paint.typeface = Typeface.DEFAULT_BOLD
            val clockWidth = paint.measureText(start)
            paint.typeface = Typeface.DEFAULT
            val fitted = TextUtils.ellipsize(title, paint, 282f - clockWidth - 8f, TextUtils.TruncateAt.END)
                .toString()
            val left = (304f - clockWidth - 8f - paint.measureText(fitted)) / 2f
            text(highlights, start, left, 125f, 23f, Color.WHITE, bold = true)
            text(canvas, fitted, left + clockWidth + 8f, 125f, 23f, textColor)
        }
        staleAt?.let {
            text(canvas, "Last synced ${WatchData.time(it.toString())}", 152f, 155f, 19f, muted, Paint.Align.CENTER)
        }
    }

    private fun time(value: String): Instant? = runCatching { Instant.parse(value) }.getOrNull()

    private fun position(at: Instant): Float =
        70f + ((at.epochSecond - hour.toEpochSecond()) / 7200f).coerceIn(0f, 1f) * 228f

    private fun band(target: Canvas, left: Float, right: Float, top: Float, color: Int) {
        if (right <= left) return
        paint.color = color
        target.drawRoundRect(left, top, right, top + 22f, 5f, 5f, paint)
    }

    private fun text(
        target: Canvas,
        value: String,
        x: Float,
        y: Float,
        size: Float,
        color: Int,
        align: Paint.Align = Paint.Align.LEFT,
        bold: Boolean = false,
    ) {
        paint.color = color
        paint.textSize = size
        paint.typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        paint.textAlign = align
        target.drawText(value, x, y, paint)
    }
}
