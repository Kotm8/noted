package com.noted.android.features.tracker

import android.os.SystemClock
import com.noted.android.data.json
import com.noted.android.data.objects
import com.noted.android.data.text
import com.noted.android.pilot.PilotTracker.Identity
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

internal data class WidgetActivity(val id: String, val name: String, val color: String) {
    fun encode() = json("id" to id, "name" to name, "color" to color)
}

internal data class WidgetSegment(
    val name: String, val start: Instant, val end: Instant, val color: String, val active: Boolean = false,
)

internal data class WidgetTimeline(
    val start: Instant, val end: Instant, val labels: List<String>,
    val planned: List<WidgetSegment>, val actual: List<WidgetSegment>, val next: WidgetSegment?,
) {
    fun fraction(time: Instant): Float = (
        (time.toEpochMilli() - start.toEpochMilli()).toFloat() / (end.toEpochMilli() - start.toEpochMilli())
    ).coerceIn(0f, 1f)
}

internal class TrackerWidgetData(private val data: JSONObject) {
    val identity = Identity(data.text("origin"), data.text("binding"))
    val token = data.text("token")
    val tracker = data.optJSONObject("tracker")
    val status = data.text("status")
    val revision = tracker?.optInt("revision") ?: 0
    val active = tracker?.optJSONObject("active")
    val paused = tracker?.text("paused_activity_id")?.takeIf(String::isNotEmpty)
    val currentId = active?.text("activity_id") ?: paused
    val activities = data.optJSONArray("activities")?.objects().orEmpty().map {
        WidgetActivity(it.text("id"), it.text("name"), it.text("color"))
    }
    val current = activities.firstOrNull { it.id == currentId }
    val scheduleAvailable = data.has("plans")
    private val plans = data.optJSONArray("plans")?.objects().orEmpty()
    private val sessions = data.optJSONArray("sessions")?.objects().orEmpty()
    private val zone = runCatching {
        ZoneId.of(tracker?.optJSONObject("preferences")?.text("timezone") ?: "UTC")
    }.getOrDefault(ZoneOffset.UTC)
    private val serverTime = tracker?.instant("server_time")
    val recent = (listOfNotNull(active) + sessions.sortedByDescending { it.instant("started_at") })
        .map { it.text("activity_id") }.distinct()
        .filter { it != currentId }
        .mapNotNull { id -> activities.firstOrNull { it.id == id } }.take(2)

    private fun secondsSinceSample(boot: Int): Long {
        val elapsed = if (boot >= 0 && boot == data.optInt("boot", -1)) {
            SystemClock.elapsedRealtime() - data.optLong("monotonic")
        } else System.currentTimeMillis() - data.optLong("wall")
        return elapsed.coerceAtLeast(0) / 1000
    }

    fun elapsedSeconds(boot: Int): Long = (tracker?.optLong("elapsed_seconds") ?: 0L) +
        if (active != null) secondsSinceSample(boot) else 0

    fun now(boot: Int): Instant = serverTime?.plusSeconds(secondsSinceSample(boot)) ?: Instant.now()

    fun eventTime(value: Instant, now: Instant): String {
        val time = value.atZone(zone)
        return (if (time.toLocalDate() == now.atZone(zone).toLocalDate()) clock else dateAndClock).format(time)
    }

    fun timeline(now: Instant): WidgetTimeline {
        val middle = now.atZone(zone).truncatedTo(ChronoUnit.HOURS).plusMinutes(30).toInstant()
        val start = middle.minusSeconds(3600)
        val end = middle.plusSeconds(3600)
        val planned = plans.mapNotNull { it.segment("start_at", "end_at", it.text("title"), "#58665d") }
        val actual = sessions.mapNotNull { session ->
            val activity = activities.firstOrNull { it.id == session.text("activity_id") }
            session.segment("started_at", "ended_at", activity?.name.orEmpty(), activity?.color ?: "#a6a6a6")
        } + listOfNotNull(active?.instant("started_at")?.let {
            WidgetSegment(current?.name.orEmpty(), it, now, current?.color ?: "#e2c15a", active = true)
        })
        return WidgetTimeline(
            start, end, listOf(start, middle, end).map { clock.format(it.atZone(zone)) },
            planned.filter { it.start < end && it.end > start },
            actual.filter { it.start < end && (it.end > start || it.active) },
            planned.filter { it.start >= now }.minByOrNull(WidgetSegment::start),
        )
    }

    fun encode() = data.toString()

    fun withStatus(value: String) = TrackerWidgetData(JSONObject(encode()).put("status", value))

    fun withTracker(value: JSONObject, boot: Int) = TrackerWidgetData(JSONObject(encode())
        .put("tracker", value)
        .put("status", "")
        .put("boot", boot)
        .put("wall", System.currentTimeMillis())
        .put("monotonic", SystemClock.elapsedRealtime()))

    fun withActivities(values: List<WidgetActivity>) =
        TrackerWidgetData(JSONObject(encode()).put("activities", JSONArray(values.map(WidgetActivity::encode))))

    fun withBoard(board: JSONObject): TrackerWidgetData = TrackerWidgetData(JSONObject(encode())
        .put("plans", JSONArray(board.optJSONArray("plans")?.objects().orEmpty().map {
            json("title" to it.text("title"), "start_at" to it.text("start_at"), "end_at" to it.text("end_at"))
        }))
        .put("sessions", JSONArray(board.optJSONArray("sessions")?.objects().orEmpty().filter { !it.isNull("ended_at") }.map {
            json("activity_id" to it.text("activity_id"), "started_at" to it.text("started_at"), "ended_at" to it.text("ended_at"))
        })))

    fun rememberEnded(previous: JSONObject?, updatedAt: Instant?): TrackerWidgetData {
        if (previous == null || updatedAt == null || previous.text("id") == active?.text("id")) return this
        val ended = JSONObject(previous.toString()).put("ended_at", updatedAt.toString())
        return TrackerWidgetData(JSONObject(encode()).put("sessions", JSONArray(sessions + ended)))
    }

    companion object {
        private val clock = DateTimeFormatter.ofPattern("HH:mm")
        private val dateAndClock = DateTimeFormatter.ofPattern("EEE HH:mm")

        fun fresh(identity: Identity, token: String) =
            TrackerWidgetData(json("origin" to identity.origin, "binding" to identity.binding, "token" to token))

        fun forRefresh(identity: Identity, cached: TrackerWidgetData?): TrackerWidgetData =
            cached?.takeIf { it.identity == identity && it.token.isNotBlank() }
                ?: fresh(identity, UUID.randomUUID().toString())

        fun activities(values: List<JSONObject>) = values.filterNot { it.optBoolean("archived") }
            .map { WidgetActivity(it.text("id"), it.text("name"), it.text("color")) }
    }
}

private fun JSONObject.instant(key: String): Instant? =
    runCatching { OffsetDateTime.parse(text(key)).toInstant() }.getOrNull()

private fun JSONObject.segment(startKey: String, endKey: String, name: String, color: String): WidgetSegment? {
    val start = instant(startKey) ?: return null
    val end = instant(endKey) ?: return null
    return WidgetSegment(name, start, end, color)
}
