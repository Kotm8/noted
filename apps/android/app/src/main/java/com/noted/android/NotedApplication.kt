package com.noted.android

import android.app.Application
import android.app.NotificationManager
import com.noted.android.notifications.FirebaseRuntime

class NotedApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        getSystemService(NotificationManager::class.java).deleteNotificationChannel("tracking")
        FirebaseRuntime.restore(this)
    }
}
