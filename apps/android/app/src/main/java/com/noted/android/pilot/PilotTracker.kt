package com.noted.android.pilot

import android.content.Context
import com.noted.android.data.NativeApi
import com.noted.android.data.SecretStore
import com.noted.android.data.json
import com.noted.android.data.objects
import com.noted.android.data.text
import com.noted.android.features.tracker.TrackerTileService
import com.noted.android.features.tracker.TrackerWidget
import java.security.MessageDigest
import java.util.UUID
import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONArray
import org.json.JSONObject

internal object PilotTracker {
    data class Identity(val origin: String, val binding: String)

    class Session(val identity: Identity, cookies: List<Cookie>) {
        val api by lazy { NativeApi(identity.origin, cookies, acceptsCookieResponse = { false }) }

        suspend fun read() = JSONObject(api.request("/time-tracking/tracker"))

        suspend fun activities() = JSONArray(api.request("/time-tracking/activities")).objects()

        suspend fun act(action: String, revision: Int, activity: String? = null): JSONObject =
            JSONObject(api.request("/time-tracking/tracker", "POST", json(
                "action" to action, "revision" to revision, "activity_id" to activity,
                "request_id" to UUID.randomUUID().toString(),
            )))
    }

    data class Snapshot(val state: JSONObject, val activities: List<JSONObject>) {
        val active: JSONObject? get() = state.optJSONObject("active")
        val current: JSONObject?
            get() = active?.text("activity_id")?.let { id ->
                activities.firstOrNull { it.text("id") == id }
            }
    }

    fun session(context: Context): Session? = runCatching {
        val saved = JSONObject(SecretStore(context, "capacitor_pilot").read() ?: return null)
        val origin = saved.getString("origin")
        val values = saved.getJSONArray("cookies")
        val url = origin.toHttpUrl()
        val cookies = (0 until values.length()).mapNotNull { Cookie.parse(url, values.getString(it)) }
            .filter { it.matches(url.resolve("/api/v1/auth/session")!!) && it.expiresAt > System.currentTimeMillis() }
        Session(Identity(origin, binding(cookies) ?: return null), cookies)
    }.getOrNull()

    fun binding(api: NativeApi): String? =
        binding(api.jar.loadForRequest(api.url("/api/v1/auth/session").toHttpUrl()))

    fun binding(cookies: List<Cookie>): String? {
        val cookie = cookies.firstOrNull { it.name == "noted_session" } ?: return null
        return android.util.Base64.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(cookie.value.toByteArray()),
            android.util.Base64.NO_WRAP,
        )
    }

    data class State(val origin: String, val binding: String, val tracker: Snapshot)

    suspend fun state(context: Context): State? {
        val session = session(context) ?: return null
        val tracker = session.read()
        val activities = if (tracker.optJSONObject("active") != null)
            session.activities() else emptyList()
        if (session(context)?.identity != session.identity) return null
        return State(session.identity.origin, session.identity.binding, Snapshot(tracker, activities))
    }

    suspend fun stop(context: Context, expected: String, revision: Int) {
        val session = session(context)?.takeIf { it.identity.binding == expected } ?: return
        session.act("stop", revision)
        TrackerTileService.refresh(context)
        TrackerWidget.requestRefresh(context, replace = true)
    }
}
