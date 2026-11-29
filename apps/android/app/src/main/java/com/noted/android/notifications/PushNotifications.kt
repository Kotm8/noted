package com.noted.android.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import com.noted.android.MainActivity
import com.noted.android.R
import com.noted.android.connection.ConnectionStore
import com.noted.android.connection.ServerAddress
import java.util.UUID
import org.json.JSONObject

object PushNotifications {
    fun token(payload: JSONObject): String? {
        val kind = payload.optString("kind").ifBlank { "reminder" }
        val id = payload.optString(when (kind) {
            "plan" -> "promptId"; "habit" -> "habitReminderId"; "writing" -> "writingPromptId"; else -> "messageId"
        })
        return if (kind == "diagnostic" || id.isBlank()) null else "$kind:$id:${payload.optInt("revision")}"
    }
    private const val channel = "noted_reminders"

    fun clear(context: Context, origin: String) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.activeNotifications.filter { it.tag?.startsWith("$origin:") == true }
            .forEach { manager.cancel(it.tag, it.id) }
    }

    fun show(context: Context, origin: String, payload: JSONObject) {
        if (ConnectionStore(context).origin != origin) return
        if (
            android.os.Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.POST_NOTIFICATIONS,
                ) != PackageManager.PERMISSION_GRANTED
        )
            return
        val path = payload.optString("url", "/")
        val destination = Uri.parse(origin).buildUpon().build().toString() + path
        if (
            !path.startsWith("/") ||
                path.startsWith("//") ||
                !ServerAddress.owns(origin, destination)
        )
            return
        val diagnostic = payload.optString("kind") == "diagnostic"
        val plan = payload.optString("kind") == "plan"
        val ended = plan && payload.optString("phase") == "end"
        val habit = payload.optString("kind") == "habit"
        val writing = payload.optString("kind") == "writing"
        val finance = payload.optString("kind") == "finance"
        val document = payload.optString("kind") == "document"
        val identity =
            if (diagnostic) payload.optString("testId")
            else if (plan) payload.optString("promptId")
            else if (habit) payload.optString("habitReminderId")
            else if (writing) payload.optString("writingPromptId")
            else payload.optString("messageId")
        if (runCatching { UUID.fromString(identity) }.isFailure) return
        val tag = "$origin:$identity"
        val revision = payload.optInt("revision")
        val alertAt = if (plan) payload.optLong("alertAt") else 0L
        val manager = context.getSystemService(NotificationManager::class.java)
        if (alertAt > 0) {
            val shown = manager.activeNotifications.firstOrNull { it.tag == tag && it.id == 0 }
                ?.notification?.extras
            val shownRevision = shown?.getInt("noted_revision") ?: 0
            if (shownRevision > revision ||
                (shownRevision == revision && (shown?.getLong("noted_alert_at") ?: 0) >= alertAt)
            ) return
        }
        manager.createNotificationChannel(
            NotificationChannel(channel, "Reminders", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Reminders from your Noted server"
            },
        )
        val open = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .setData(Uri.parse(if (plan) "$origin/?prompt=$identity" else destination))
        val builder =
            NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(payload.optString("title", "Noted").take(200))
                .setContentText(payload.optString("body").take(2000))
                .setStyle(
                    NotificationCompat.BigTextStyle().bigText(payload.optString("body").take(2000)),
                )
                .setContentIntent(
                    PendingIntent.getActivity(
                        context,
                        0,
                        open,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                    ),
                )
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setLocalOnly(true)
                .setAutoCancel(true)
                .setOnlyAlertOnce(alertAt <= 0)
                .addExtras(
                    android.os.Bundle().apply {
                        putInt("noted_revision", revision)
                        putLong("noted_alert_at", alertAt)
                        putString("noted_token", token(payload))
                    },
                )
        if (plan && revision > 0) {
            val binding = PushState(context).read()?.optString("binding")
            val minutes =
                payload.optInt("snoozeMinutes", 5).takeIf { it in listOf(5, 10, 15, 30, 60) } ?: 5
            val mutable =
                if (android.os.Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            fun planButton(
                action: String,
                promptId: String,
                promptRevision: Int,
                label: String,
            ): NotificationCompat.Action {
                val asksReason = action == "plan_delay" && !ended
                val intent =
                    Intent(context, PushActionReceiver::class.java)
                        .setData(
                            Uri.parse(
                                "noted-action://$action/$promptId/$promptRevision?origin=${Uri.encode(origin)}",
                            ),
                        )
                        .putExtra("origin", origin)
                        .putExtra("prompt_id", promptId)
                        .putExtra("revision", promptRevision)
                        .putExtra("shown_revision", revision)
                        .putExtra("action", action)
                        .putExtra("minutes", minutes)
                        .putExtra("tag", tag)
                        .putExtra("binding", binding)
                if (ended && action == "plan_delay")
                    intent.putExtra("reason", "Finishing up current task")
                val flags =
                    PendingIntent.FLAG_UPDATE_CURRENT or
                        (if (asksReason) mutable else PendingIntent.FLAG_IMMUTABLE)
                val button =
                    NotificationCompat.Action.Builder(
                        0,
                        label,
                        PendingIntent.getBroadcast(context, 0, intent, flags),
                    )
                if (asksReason)
                    button.addRemoteInput(
                        RemoteInput.Builder("reason")
                            .setLabel("Reason for delaying")
                            .setChoices(
                                arrayOf(
                                    "Finishing up current task",
                                    "Taking a break",
                                    "Something came up",
                                ),
                            )
                            .setAllowFreeFormInput(true)
                            .build(),
                    )
                return button.build()
            }
            // Plans starting together get a Start button each; Delay moves into More options.
            val alternatives =
                payload.optJSONArray("alternatives")?.let { list ->
                    (0 until list.length()).mapNotNull { list.optJSONObject(it) }.filter {
                        runCatching { UUID.fromString(it.optString("promptId")) }.isSuccess &&
                            it.optInt("revision") > 0
                    }
                } ?: emptyList()
            val switchName =
                payload
                    .optString("switchActivityName")
                    .takeIf { ended && !payload.isNull("switchActivityName") && it.isNotBlank() }
            val buttons = mutableListOf<NotificationCompat.Action>()
            if (ended) {
                buttons += planButton("plan_stop", identity, revision, "No activity")
                if (switchName != null)
                    buttons +=
                        planButton(
                            "plan_switch",
                            identity,
                            revision,
                            "Switch to ${switchName.take(40)}",
                        )
                buttons += planButton("plan_delay", identity, revision, "Snooze ${minutes}m")
            } else if (alternatives.isEmpty()) {
                buttons += planButton("plan_start", identity, revision, "Start")
                buttons += planButton("plan_delay", identity, revision, "Delay ${minutes}m")
            } else {
                val name = payload.optString("activityName").take(40)
                buttons += planButton("plan_start", identity, revision, "Start $name")
                for (other in alternatives.take(1))
                    buttons +=
                        planButton(
                            "plan_start",
                            other.getString("promptId"),
                            other.getInt("revision"),
                            "Start ${other.optString("activityName").take(40)}",
                        )
            }
            buttons.forEach(builder::addAction)
            if (buttons.size < 3)
                builder.addAction(
                    0,
                    "More options",
                    PendingIntent.getActivity(
                        context,
                        0,
                        Intent(open),
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                    ),
                )
            runCatching {
                val time =
                    java.time.OffsetDateTime.parse(
                            payload.getString(if (ended) "plannedEnd" else "plannedStart"),
                        )
                        .atZoneSameInstant(
                            java.time.ZoneId.of(payload.optString("timezone", "UTC")),
                        )
                builder.setSubText(
                    "${if (ended) "Ended" else "Planned"} ${time.format(java.time.format.DateTimeFormatter.ofPattern("HH:mm"))}",
                )
            }
        } else if (!diagnostic && !writing && !habit && !finance && !document && revision > 0) {
            for (action in listOf("done", "snooze")) {
                val minutes = payload.optInt("snoozeMinutes", 10).coerceIn(1, 10080)
                val intent =
                    Intent(context, PushActionReceiver::class.java)
                        .setData(
                            Uri.parse(
                                "noted-action://$action/$identity/$revision?origin=${Uri.encode(origin)}",
                            ),
                        )
                        .putExtra("origin", origin)
                        .putExtra("message_id", identity)
                        .putExtra("revision", revision)
                        .putExtra("action", action)
                        .putExtra("minutes", minutes)
                        .putExtra("tag", tag)
                        .putExtra("binding", PushState(context).read()?.optString("binding"))
                builder.addAction(
                    0,
                    if (action == "done") "Done" else "Snooze ${minutes}m",
                    PendingIntent.getBroadcast(
                        context,
                        0,
                        intent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                    ),
                )
            }
        }
        val shown = manager.activeNotifications.firstOrNull { it.tag == tag && it.id == 0 }
        if ((shown?.notification?.extras?.getInt("noted_revision") ?: -1) > revision) return
        NotificationManagerCompat.from(context).notify(tag, 0, builder.build())
    }

    fun cancelRevision(context: Context, tag: String, revision: Int) {
        val current =
            context.getSystemService(NotificationManager::class.java).activeNotifications.find {
                it.tag == tag && it.id == 0
            }
        val shown = current?.notification?.extras?.getInt("noted_revision") ?: return
        if (shown <= revision) NotificationManagerCompat.from(context).cancel(tag, 0)
    }

    /** Clears a notification after it was handled on another device. */
    fun dismiss(context: Context, origin: String, payload: JSONObject) {
        val id = payload.optString("id")
        if (runCatching { UUID.fromString(id) }.isFailure) return
        cancelRevision(context, "$origin:$id", payload.optInt("revision"))
    }
}
