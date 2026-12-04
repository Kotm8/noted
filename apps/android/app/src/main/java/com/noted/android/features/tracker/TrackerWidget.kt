package com.noted.android.features.tracker

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.noted.android.data.ApiException
import com.noted.android.data.SecretStore
import com.noted.android.pilot.PilotTracker
import java.io.IOException
import java.time.temporal.ChronoUnit
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONObject

internal object TrackerWidget {
    private const val REFRESH = "noted-tracker-widget-refresh"
    private const val PERIODIC = "noted-tracker-widget-periodic"
    private const val ACTION = "noted-tracker-widget-action"
    private val operations = Mutex()

    fun widgetIds(context: Context): IntArray = AppWidgetManager.getInstance(context)
        .getAppWidgetIds(ComponentName(context, TrackerWidgetProvider::class.java))

    fun boot(context: Context): Int =
        Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)

    private fun store(context: Context) = SecretStore(context, "noted_tracker_widget")

    private fun stored(context: Context): TrackerWidgetData? = store(context).read()?.let {
        runCatching { TrackerWidgetData(JSONObject(it)) }.getOrNull()
    }

    @Synchronized
    fun read(context: Context): TrackerWidgetData? {
        val identity = PilotTracker.session(context)?.identity ?: return null
        return stored(context)?.takeIf { it.identity == identity } ?: TrackerWidgetData.fresh(identity, "")
    }

    @Synchronized
    fun sessionChanged(context: Context) {
        val ids = widgetIds(context)
        if (ids.isEmpty()) return
        val identity = PilotTracker.session(context)?.identity
        val previous = stored(context)
        val snapshot = previous?.takeIf { it.identity == identity }
        if (snapshot == null) {
            if (previous != null) store(context).clear()
            TrackerWidgetProvider.render(context, ids, null, signedIn = identity != null)
        }
        if (identity != null && (snapshot?.tracker == null || snapshot.token.isBlank() || snapshot.status == "offline")) {
            requestRefresh(context, replace = true)
        }
    }

    @Synchronized
    fun redraw(context: Context, ids: IntArray = widgetIds(context)) {
        if (ids.isEmpty()) return
        val snapshot = read(context)
        TrackerWidgetProvider.render(context, ids, snapshot, signedIn = snapshot != null)
    }

    @Synchronized
    private fun publish(context: Context, data: TrackerWidgetData): Boolean {
        val ids = widgetIds(context)
        if (ids.isEmpty() || PilotTracker.session(context)?.identity != data.identity) return false
        store(context).write(data.encode())
        TrackerWidgetProvider.render(context, ids, data, signedIn = true)
        return true
    }

    fun startUpdates(context: Context) {
        val periodic = PeriodicWorkRequestBuilder<TrackerWidgetWorker>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, periodic)
        requestRefresh(context)
    }

    @Synchronized
    fun stopUpdatesIfUnused(context: Context) {
        if (widgetIds(context).isNotEmpty()) return
        store(context).clear()
        val work = WorkManager.getInstance(context)
        work.cancelUniqueWork(PERIODIC)
        work.cancelUniqueWork(REFRESH)
        work.cancelUniqueWork(ACTION)
    }

    fun requestRefresh(context: Context, replace: Boolean = false) {
        if (widgetIds(context).isEmpty()) return
        val builder = OneTimeWorkRequestBuilder<TrackerWidgetWorker>()
        if (replace && Build.VERSION.SDK_INT >= 31) {
            builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
        }
        WorkManager.getInstance(context).enqueueUniqueWork(
            REFRESH, if (replace) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP, builder.build(),
        )
    }

    fun enqueueAction(context: Context, id: Int, token: String, revision: Int, action: String, activity: String?) {
        if (id !in widgetIds(context) || token.isBlank() || revision <= 0) return
        val builder = OneTimeWorkRequestBuilder<TrackerWidgetWorker>()
            .setInputData(workDataOf("id" to id, "token" to token, "revision" to revision, "action" to action, "activity" to activity))
        if (Build.VERSION.SDK_INT >= 31) builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
        WorkManager.getInstance(context).enqueueUniqueWork(ACTION, ExistingWorkPolicy.KEEP, builder.build())
    }

    suspend fun refresh(context: Context): TrackerWidgetData? = operations.withLock {
        if (widgetIds(context).isEmpty()) return null
        val session = PilotTracker.session(context)
        if (session == null) {
            redraw(context)
            return null
        }
        var data = TrackerWidgetData.forRefresh(session.identity, stored(context))
        try {
            withTimeout(8_000) {
                data = data.withTracker(session.read(), boot(context))
                data = data.withActivities(TrackerWidgetData.activities(session.activities()))
            }
            if (!publish(context, data)) return null
            refreshBoard(context, session, data)
        } catch (_: TimeoutCancellationException) {
            data.withStatus("offline").takeIf { publish(context, it) }
        } catch (error: IOException) {
            val unavailable = if (error is ApiException && error.status == 401) {
                TrackerWidgetData.fresh(session.identity, "").withStatus("signed-out")
            } else data.withStatus("offline")
            unavailable.takeIf { publish(context, it) }
        }
    }

    suspend fun act(
        context: Context, id: Int, token: String, revision: Int, action: String, activity: String?,
    ): String? = operations.withLock {
        if (id !in widgetIds(context)) return "This widget was removed."
        val session = PilotTracker.session(context) ?: return "Sign in to Noted to track time."
        val data = stored(context)?.takeIf { it.identity == session.identity && it.token == token && token.isNotBlank() }
            ?: return "The tracker changed. Open the picker again."
        if (data.revision != revision) return "The tracker changed. Try again."
        if (action == "start") {
            if (activity == data.currentId) return null
            if (data.activities.none { it.id == activity }) return "Choose an active activity."
        } else if (action !in setOf("pause", "resume", "stop")) return "This action is unavailable."
        try {
            val response = withTimeout(8_000) { session.act(action, revision, activity) }
            val updated = data.withTracker(response, boot(context))
            val withHistory = updated.rememberEnded(data.active, updated.now(boot(context)))
            if (!publish(context, withHistory)) return "The tracker changed. Open the picker again."
            TrackerTileService.refresh(context)
            requestRefresh(context, replace = true)
            null
        } catch (_: TimeoutCancellationException) {
            publish(context, data.withStatus("offline"))
            requestRefresh(context)
            "Couldn't confirm the change. Reconnect and check the timer."
        } catch (error: IOException) {
            when {
                error is ApiException && error.status == 401 -> {
                    publish(context, TrackerWidgetData.fresh(session.identity, "").withStatus("signed-out"))
                    "Sign in to Noted to track time."
                }
                error is ApiException -> {
                    requestRefresh(context, replace = true)
                    "The tracker couldn't apply the change. Check it and try again."
                }
                else -> {
                    publish(context, data.withStatus("offline"))
                    requestRefresh(context)
                    "Couldn't reach your server. Reconnect and try again."
                }
            }
        }
    }

    private suspend fun refreshBoard(
        context: Context, session: PilotTracker.Session, data: TrackerWidgetData,
    ): TrackerWidgetData? {
        val now = data.now(boot(context))
        val query = session.identity.origin.toHttpUrl().newBuilder()
            .addQueryParameter("start", now.minus(7, ChronoUnit.DAYS).toString())
            .addQueryParameter("end", now.plus(2, ChronoUnit.DAYS).toString())
            .build().encodedQuery
        val board = try {
            withTimeout(5_000) { JSONObject(session.api.request("/schedule?$query")) }
        } catch (_: TimeoutCancellationException) {
            return data
        } catch (error: IOException) {
            if (error is ApiException && error.status == 401) throw error
            return data
        }
        return data.withBoard(board).takeIf { publish(context, it) }
    }
}

class TrackerWidgetWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result {
        val action = inputData.getString("action")
        if (action != null) {
            val message = TrackerWidget.act(
                applicationContext, inputData.getInt("id", -1), inputData.getString("token").orEmpty(),
                inputData.getInt("revision", 0), action, inputData.getString("activity"),
            )
            if (message != null) withContext(Dispatchers.Main) {
                Toast.makeText(applicationContext, message, Toast.LENGTH_SHORT).show()
            }
            return Result.success()
        }
        val data = TrackerWidget.refresh(applicationContext)
        return if (data?.status == "offline" && runAttemptCount < 2) Result.retry() else Result.success()
    }
}
