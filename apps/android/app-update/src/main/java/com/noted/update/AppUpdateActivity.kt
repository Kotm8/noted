package com.noted.update

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class AppUpdateActivity : Activity() {
    private lateinit var updater: AppUpdater
    private lateinit var server: String
    private lateinit var message: TextView
    private lateinit var progress: ProgressBar
    private lateinit var button: Button
    private var observing: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        server = intent.getStringExtra(SERVER).orEmpty()
        updater = AppUpdater.get(this)
        val horizontal = dp(if (updater.watch) 24 else 20)
        val vertical = dp(if (updater.watch) 30 else 24)
        val scroll = ScrollView(this).apply { isFillViewport = true }
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(horizontal, vertical, horizontal, vertical)
        }
        content.addView(text("App updates", if (updater.watch) 18f else 24f, Color.WHITE).apply {
            setTypeface(typeface, Typeface.BOLD)
            ViewCompat.setAccessibilityHeading(this, true)
        })
        content.addView(text("Installed version ${updater.installedVersion}", 13f, Color.LTGRAY).apply {
            setPadding(0, dp(8), 0, dp(16))
        })
        message = text("", 14f, Color.WHITE).apply {
            setPadding(0, 0, 0, dp(8))
        }
        content.addView(message)
        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { max = 100 }
        content.addView(progress, LinearLayout.LayoutParams(-1, dp(12)))
        button = Button(this).apply { isAllCaps = false }
        content.addView(button, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        scroll.addView(content)
        setContentView(scroll)
        render()
    }

    override fun onStart() {
        super.onStart()
        observing = CoroutineScope(Dispatchers.Main.immediate).launch { updater.status.collect { render() } }
    }

    override fun onResume() {
        super.onResume()
        updater.refreshPermission()
    }

    override fun onStop() {
        observing?.cancel()
        super.onStop()
    }

    private fun render() {
        val state = updater.statusFor(server)
        progress.isVisible = state is AppUpdateStatus.Downloading
        if (state is AppUpdateStatus.Downloading) progress.progress = (state.bytes * 100 / state.total).toInt()
        message.text = when (state) {
            AppUpdateStatus.Idle -> if (server.isBlank()) "Connect to your Noted server to check for updates." else "Updates match the release running on your server."
            AppUpdateStatus.Checking -> "Checking for updates…"
            AppUpdateStatus.Current -> "You're up to date for your server."
            is AppUpdateStatus.Available -> "Noted ${state.version} is available."
            is AppUpdateStatus.Downloading -> "Downloading ${state.version} · ${progress.progress}%"
            AppUpdateStatus.Verifying -> "Verifying the APK…"
            is AppUpdateStatus.Ready -> "Noted ${state.version} is ready to install."
            is AppUpdateStatus.PermissionNeeded -> if (state.settingsUnavailable) {
                "This device has no install-permission screen. Allow Noted during ADB setup, or use Devices in Noted on Windows."
            } else "Allow Noted to install updates in Android settings."
            AppUpdateStatus.Installing -> "Waiting for Android to finish…"
            is AppUpdateStatus.Confirmation -> "Confirm the update in Android's installer."
            AppUpdateStatus.Installed -> "Update installed."
            is AppUpdateStatus.Failed -> state.message
        }
        button.isVisible = when (state) {
            AppUpdateStatus.Checking, AppUpdateStatus.Verifying, AppUpdateStatus.Installing, is AppUpdateStatus.Downloading -> false
            else -> true
        }
        button.isEnabled = server.isNotBlank() || state is AppUpdateStatus.Confirmation
        button.text = when (state) {
            is AppUpdateStatus.Available -> "Download update"
            is AppUpdateStatus.Ready -> "Install update"
            is AppUpdateStatus.PermissionNeeded -> if (state.settingsUnavailable) "Check permission" else "Allow installs"
            is AppUpdateStatus.Confirmation -> "Open installer"
            else -> "Check for updates"
        }
        button.setOnClickListener {
            when (state) {
                is AppUpdateStatus.Available -> updater.download(server)
                is AppUpdateStatus.Ready -> updater.install(server)
                is AppUpdateStatus.PermissionNeeded -> updater.allowInstalls(this)
                is AppUpdateStatus.Confirmation -> updater.confirm(this)
                else -> updater.check(server)
            }
        }
    }

    private fun text(label: String, size: Float, color: Int) = TextView(this).apply {
        text = label
        textSize = size
        setTextColor(color)
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    companion object {
        private const val SERVER = "server"

        fun open(activity: Activity, server: String?) {
            activity.startActivity(Intent(activity, AppUpdateActivity::class.java).putExtra(SERVER, server))
        }
    }
}
