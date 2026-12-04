package com.noted.wear.surfaces

import android.app.PendingIntent
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.Icon
import androidx.wear.watchface.complications.data.*
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.SuspendingComplicationDataSourceService
import com.noted.wear.data.WatchData
import com.noted.wear.data.WatchStore
import com.noted.wear.navigation.WatchDestination
import com.noted.wear.navigation.WatchIntentRouter
import com.noted.wear.ui.WatchActivity
import java.time.Instant
import java.util.concurrent.TimeUnit

abstract class NotedComplication : SuspendingComplicationDataSourceService() {
    fun plain(text: String) = PlainComplicationText.Builder(text).build()

    fun open(destination: WatchDestination = WatchDestination.Home) =
        PendingIntent.getActivity(
            this,
            destination.encode().hashCode(),
            Intent(this, WatchActivity::class.java)
                .putExtra(WatchIntentRouter.SURFACE, destination.encode()),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    fun text(
        type: ComplicationType,
        value: ComplicationText,
        title: String = "Noted",
        destination: WatchDestination = WatchDestination.Home,
    ): ComplicationData =
        if (type == ComplicationType.LONG_TEXT)
            LongTextComplicationData.Builder(value, plain(title))
                .setTitle(plain(title))
                .setTapAction(open(destination))
                .build()
        else
            ShortTextComplicationData.Builder(value, plain(title))
                .setTitle(plain(title))
                .setTapAction(open(destination))
                .build()

    override fun getPreviewData(type: ComplicationType): ComplicationData =
        text(type, plain("Noted"))

    fun staleAt(store: WatchStore, now: Instant): Instant? =
        store.syncedAt().takeIf { it > 0 && now.toEpochMilli() - it >= TimeUnit.MINUTES.toMillis(20) }
            ?.let(Instant::ofEpochMilli)
}

class ActivityComplication : NotedComplication() {
    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData {
        val store = WatchStore(this)
        val snapshot = store.snapshot()
        val hidden = snapshot?.optJSONObject("settings")?.optBoolean("hide_contents") == true
        val current = snapshot?.let { WatchData.current(it) }
        val value =
            when {
                snapshot == null -> "Open Noted"
                current == null -> "Not tracking"
                hidden -> "Tracking"
                else -> current.optString("name")
            }
        val stale = staleAt(store, Instant.now())
        val status = when {
            stale != null -> "Last synced ${WatchData.time(stale.toString())}"
            current == null -> ""
            snapshot?.optJSONObject("tracker")?.optJSONObject("active") != null -> "Tracking"
            else -> "Paused"
        }
        return text(
            request.complicationType,
            plain(value),
            if (request.complicationType == ComplicationType.LONG_TEXT) status else "Current activity",
            if (snapshot != null && current == null) WatchDestination.Activities else WatchDestination.Home,
        )
    }
}

class ElapsedComplication : NotedComplication() {
    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData {
        val store = WatchStore(this)
        val snapshot = store.snapshot()
        val now = Instant.now()
        val stale = staleAt(store, now)
        val elapsed = snapshot?.let { WatchData.elapsed(it, (stale ?: now).toEpochMilli()) } ?: 0L
        val tracker = snapshot?.optJSONObject("tracker")
        val current = snapshot?.let(WatchData::current)
        val value =
            if (stale == null && tracker?.optJSONObject("active") != null) {
                TimeDifferenceComplicationText.Builder(
                        TimeDifferenceStyle.STOPWATCH,
                        CountUpTimeReference(now.minusSeconds(elapsed)),
                    )
                    .setMinimumTimeUnit(TimeUnit.MINUTES)
                    .build()
            } else if (current != null) plain(WatchData.duration(elapsed))
            // With nothing tracked, the faces show what today added up to instead.
            else plain(snapshot?.let { "${WatchData.hours(WatchData.trackedToday(it))} today" } ?: "--:--")
        if (request.complicationType != ComplicationType.LONG_TEXT)
            return text(request.complicationType, value, "Tracked time")
        val strip = DayStripFace(snapshot, now, stale).apply { draw() }
        val faceElapsed = when {
            current == null -> plain("")
            stale == null && tracker?.optJSONObject("active") != null ->
                TimeDifferenceComplicationText.Builder(
                        TimeDifferenceStyle.SHORT_WORDS_SINGLE_UNIT,
                        CountUpTimeReference(now.minusSeconds(elapsed).plusSeconds(59)),
                    )
                    .build()
            elapsed < 3600 -> plain("${elapsed / 60} min")
            else -> plain(WatchData.hours(elapsed))
        }
        return LongTextComplicationData.Builder(value, plain("Tracked time and upcoming plans"))
            .setTitle(faceElapsed)
            .setSmallImage(SmallImage.Builder(Icon.createWithBitmap(strip.base), SmallImageType.PHOTO).build())
            .setMonochromaticImage(MonochromaticImage.Builder(Icon.createWithBitmap(strip.accent)).build())
            .setTapAction(open(WatchDestination.Upcoming))
            .build()
    }
}

class NextPlanComplication : NotedComplication() {
    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData {
        val snapshot = WatchStore(this).snapshot()
        val plan = snapshot?.let { WatchData.plans(it).firstOrNull() }
        val hidden = snapshot?.optJSONObject("settings")?.optBoolean("hide_contents") == true
        return text(
            request.complicationType,
            plain(
                if (plan == null) "No upcoming plans"
                else if (hidden) WatchData.time(plan.getString("start_at"))
                else "${WatchData.time(plan.getString("start_at"))} ${plan.getString("title")}"
            ),
            "Next plan",
        )
    }
}

class AgendaComplication : NotedComplication() {
    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData =
        image()

    override fun getPreviewData(type: ComplicationType): ComplicationData = image()

    private fun image(): ComplicationData =
        SmallImageComplicationData.Builder(
                SmallImage.Builder(
                        Icon.createWithBitmap(FaceRenderer.render(WatchStore(this).snapshot())),
                        SmallImageType.PHOTO,
                    )
                    .build(),
                plain("Noted agenda"),
            )
            .setTapAction(open())
            .build()
}

/**
 * How much of the planned block running now is left (for the ring that empties)
 * and, as its title, the next plan. Faces read both from this one slot.
 */
class PlanComplication : NotedComplication() {
    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData {
        val snapshot = WatchStore(this).snapshot()
        val now = Instant.now()
        val block = snapshot?.let { WatchData.currentPlan(it, now) }
        val left =
            block?.let {
                val start = Instant.parse(it.getString("start_at")).epochSecond
                val end = Instant.parse(it.getString("end_at")).epochSecond
                ((end - now.epochSecond).toFloat() / (end - start)).coerceIn(0f, 1f) to
                    (end - now.epochSecond) / 60
            }
        val hidden = snapshot?.optJSONObject("settings")?.optBoolean("hide_contents") == true
        val next =
            snapshot
                ?.let { WatchData.plans(it).firstOrNull { plan -> plan.optString("id") != block?.optString("id") } }
                ?.let {
                    val time = WatchData.time(it.getString("start_at"))
                    if (hidden) time else "$time ${it.getString("title")}"
                } ?: "No more plans today"
        return RangedValueComplicationData.Builder(left?.first ?: 0f, 0f, 1f, plain(next))
            .setText(plain(left?.let { "${it.second}m left" } ?: " "))
            .setTitle(plain(next))
            .setTapAction(open(WatchDestination.Upcoming))
            .build()
    }

    override fun getPreviewData(type: ComplicationType): ComplicationData =
        RangedValueComplicationData.Builder(.6f, 0f, 1f, plain("11:00 Walk outside"))
            .setText(plain("52m left"))
            .setTitle(plain("11:00 Walk outside"))
            .build()
}

/** A swatch of the current activity's colour; Colour field stretches it across the face. */
class ColourComplication : NotedComplication() {
    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData =
        swatch(WatchStore(this).snapshot()?.let { WatchData.current(it) }?.optString("color"))

    override fun getPreviewData(type: ComplicationType): ComplicationData = swatch("#e2c15a")

    private fun swatch(color: String?): ComplicationData {
        val bitmap = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(
            runCatching { Color.parseColor(color) }.getOrDefault(Color.rgb(91, 97, 90)),
        )
        return SmallImageComplicationData.Builder(
                SmallImage.Builder(Icon.createWithBitmap(bitmap), SmallImageType.PHOTO).build(),
                plain("Activity colour"),
            )
            .setTapAction(open())
            .build()
    }
}
