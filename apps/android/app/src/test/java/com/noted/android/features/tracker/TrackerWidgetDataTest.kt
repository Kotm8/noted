package com.noted.android.features.tracker

import java.time.Instant
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class TrackerWidgetDataTest {
    @Test
    fun timelineUsesTrackingTimezoneAndKeepsFinishedSessions() {
        val data = TrackerWidgetData(JSONObject("""
            {
              "tracker": {"preferences": {"timezone": "Europe/Moscow"}},
              "activities": [{"id": "study", "name": "Studying", "color": "#9db9ce"}],
              "sessions": [{"activity_id": "study", "started_at": "2026-11-29T08:00:00Z", "ended_at": "2026-11-29T09:35:00Z"}],
              "plans": [
                {"title": "Past plan", "start_at": "2026-11-29T08:00:00Z", "end_at": "2026-11-29T08:30:00Z"},
                {"title": "Next plan", "start_at": "2026-11-29T10:15:00Z", "end_at": "2026-11-29T11:00:00Z"},
                {"title": "Later plan", "start_at": "2026-11-30T10:00:00Z", "end_at": "2026-11-30T11:00:00Z"}
              ]
            }
        """.trimIndent()))
        val timeline = data.timeline(Instant.parse("2026-11-29T09:40:00Z"))
        assertEquals(listOf("11:30", "12:30", "13:30"), timeline.labels)
        assertEquals(listOf("Next plan"), timeline.planned.map { it.name })
        assertEquals("Next plan", timeline.next?.name)
        val finished = timeline.actual.single()
        assertEquals("Studying", finished.name)
        assertEquals(0f, timeline.fraction(finished.start))
        assertEquals(listOf("Studying"), data.recent.map { it.name })
    }

    @Test
    fun recentShortcutsExcludeCurrentArchivedAndDuplicateActivities() {
        val data = TrackerWidgetData(JSONObject("""
            {
              "tracker": {"paused_activity_id": "reading"},
              "activities": [
                {"id": "study", "name": "Studying", "color": "#9db9ce"},
                {"id": "reading", "name": "Reading", "color": "#a6bb9e"},
                {"id": "work", "name": "Working", "color": "#e2c15a"}
              ],
              "sessions": [
                {"activity_id": "archived", "started_at": "2026-11-29T10:25:00Z"},
                {"activity_id": "reading", "started_at": "2026-11-29T10:20:00Z"},
                {"activity_id": "study", "started_at": "2026-11-29T10:15:00Z"},
                {"activity_id": "study", "started_at": "2026-11-29T10:10:00Z"},
                {"activity_id": "work", "started_at": "2026-11-29T10:05:00Z"}
              ]
            }
        """.trimIndent()))
        assertEquals("Reading", data.current?.name)
        assertEquals(listOf("Studying", "Working"), data.recent.map { it.name })
    }
}
