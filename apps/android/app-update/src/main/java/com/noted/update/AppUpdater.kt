package com.noted.update

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.FeatureInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.IntentCompat
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal sealed interface AppUpdateStatus {
    data object Idle : AppUpdateStatus
    data object Checking : AppUpdateStatus
    data object Current : AppUpdateStatus
    data class Available(val version: String) : AppUpdateStatus
    data class Downloading(val version: String, val bytes: Long, val total: Long) : AppUpdateStatus
    data object Verifying : AppUpdateStatus
    data class Ready(val version: String) : AppUpdateStatus
    data class PermissionNeeded(val settingsUnavailable: Boolean = false) : AppUpdateStatus
    data object Installing : AppUpdateStatus
    data class Confirmation(val intent: Intent) : AppUpdateStatus
    data object Installed : AppUpdateStatus
    data class Failed(val message: String) : AppUpdateStatus
}

internal class AppUpdater private constructor(private val context: Context) {
    private val packageManager = context.packageManager
    private val installer = packageManager.packageInstaller
    private val preferences = context.getSharedPreferences("noted_app_update", Context.MODE_PRIVATE)
    private val file = context.cacheDir.resolve("noted-app-update.apk")
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mutable = MutableStateFlow<AppUpdateStatus>(AppUpdateStatus.Idle)
    val status = mutable.asStateFlow()
    val installedVersion = installedPackage().versionName.orEmpty()
    val watch = packageManager.hasSystemFeature(PackageManager.FEATURE_WATCH)
    private var origin: String? = null
    private var release: UpdateRelease? = null
    private var work: Job? = null

    fun check(server: String) {
        if (work?.isActive == true || status.value is AppUpdateStatus.Confirmation || status.value == AppUpdateStatus.Installing) return
        val abandoned = preferences.getInt(SESSION, -1)
        if (abandoned >= 0) {
            runCatching { installer.abandonSession(abandoned) }
            preferences.edit().remove(SESSION).apply()
        }
        origin = server
        release = null
        file.delete()
        run(AppUpdateStatus.Checking, "Couldn't check for updates. Check your connection and try again.") {
            val found = withContext(Dispatchers.IO) { findUpdate(server, installedVersion, watch) }
            release = found
            mutable.value = found?.let { AppUpdateStatus.Available(it.version) } ?: AppUpdateStatus.Current
        }
    }

    fun download(server: String) {
        val found = release?.takeIf { server == origin && status.value is AppUpdateStatus.Available } ?: return
        run(AppUpdateStatus.Downloading(found.version, 0, found.size), "Couldn't download the update. Check your connection and try again.") {
            withContext(Dispatchers.IO) {
                try {
                    downloadUpdate(found, file) { received ->
                        mutable.value = AppUpdateStatus.Downloading(found.version, received, found.size)
                    }
                    mutable.value = AppUpdateStatus.Verifying
                    verifyApk(found)
                } catch (failure: Exception) {
                    file.delete()
                    throw failure
                }
            }
            mutable.value = AppUpdateStatus.Ready(found.version)
        }
    }

    fun install(server: String) {
        val found = release?.takeIf { server == origin && status.value is AppUpdateStatus.Ready } ?: return
        if (work?.isActive == true) return
        if (!packageManager.canRequestPackageInstalls()) {
            mutable.value = AppUpdateStatus.PermissionNeeded()
            return
        }
        run(AppUpdateStatus.Installing, "Couldn't open the Android installer. Check for updates and try again.") {
            withContext(Dispatchers.IO) { stageInstall(found) }
        }
    }

    fun allowInstalls(activity: Activity) {
        if (status.value !is AppUpdateStatus.PermissionNeeded) return
        if (packageManager.canRequestPackageInstalls()) {
            refreshPermission()
            return
        }
        val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", context.packageName, null))
        if (runCatching { activity.startActivity(settings) }.isFailure)
            mutable.value = AppUpdateStatus.PermissionNeeded(settingsUnavailable = true)
    }

    fun refreshPermission() {
        if (status.value is AppUpdateStatus.PermissionNeeded && packageManager.canRequestPackageInstalls()) {
            release?.let { mutable.value = AppUpdateStatus.Ready(it.version) }
        }
    }

    fun confirm(activity: Activity) {
        val pending = status.value as? AppUpdateStatus.Confirmation ?: return
        mutable.value = AppUpdateStatus.Installing
        if (runCatching { activity.startActivity(pending.intent) }.isFailure) {
            runCatching { installer.abandonSession(preferences.getInt(SESSION, -1)) }
            preferences.edit().remove(SESSION).apply()
            mutable.value = AppUpdateStatus.Failed("Android couldn't open the install confirmation. Use Devices in Noted on Windows.")
        }
    }

    fun statusFor(server: String): AppUpdateStatus =
        when (val current = status.value) {
            AppUpdateStatus.Installing, is AppUpdateStatus.Confirmation -> current
            else -> if (origin == null || origin == server) current else when (current) {
                AppUpdateStatus.Checking, AppUpdateStatus.Verifying, is AppUpdateStatus.Downloading -> AppUpdateStatus.Checking
                else -> AppUpdateStatus.Idle
            }
        }

    private fun run(initial: AppUpdateStatus, fallback: String, action: suspend () -> Unit) {
        if (work?.isActive == true) return
        mutable.value = initial
        work = scope.launch {
            try {
                action()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                val message = when (failure) {
                    is IllegalArgumentException, is IllegalStateException -> failure.message ?: fallback
                    else -> fallback
                }
                mutable.value = AppUpdateStatus.Failed(message)
            }
        }
    }

    private fun stageInstall(release: UpdateRelease) {
        check(file.length() == release.size) { "The downloaded APK is missing. Check for updates again." }
        val parameters = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(release.size)
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
            if (Build.VERSION.SDK_INT >= 33) setPackageSource(PackageInstaller.PACKAGE_SOURCE_DOWNLOADED_FILE)
        }
        val sessionId = installer.createSession(parameters)
        try {
            installer.openSession(sessionId).use { session ->
                session.openWrite("base.apk", 0, release.size).use { output ->
                    file.inputStream().use { it.copyTo(output) }
                    session.fsync(output)
                }
                check(preferences.edit().putInt(SESSION, sessionId).commit()) { "Couldn't save the install session." }
                val callback = PendingIntent.getBroadcast(
                    context, sessionId, Intent(context, AppUpdateReceiver::class.java),
                    PendingIntent.FLAG_UPDATE_CURRENT or
                        (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0),
                )
                session.commit(callback.intentSender)
            }
            file.delete()
        } catch (failure: Exception) {
            preferences.edit().remove(SESSION).apply()
            runCatching { installer.abandonSession(sessionId) }
            throw failure
        }
    }

    fun receive(intent: Intent) {
        val sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        if (sessionId < 0 || sessionId != preferences.getInt(SESSION, -1)) return
        val result = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (result == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirmation = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
            if (confirmation != null) {
                mutable.value = AppUpdateStatus.Confirmation(confirmation)
                return
            }
            runCatching { installer.abandonSession(sessionId) }
        }
        preferences.edit().remove(SESSION).apply()
        mutable.value = when (result) {
            PackageInstaller.STATUS_SUCCESS -> AppUpdateStatus.Installed
            PackageInstaller.STATUS_FAILURE_ABORTED -> AppUpdateStatus.Failed("Installation cancelled.")
            PackageInstaller.STATUS_FAILURE_BLOCKED -> AppUpdateStatus.Failed("Android blocked the update. Use Devices in Noted on Windows.")
            PackageInstaller.STATUS_FAILURE_STORAGE -> AppUpdateStatus.Failed("Free up storage on this device and try again.")
            else -> AppUpdateStatus.Failed("Android couldn't install this update. Check for updates and try again.")
        }
    }

    @Suppress("DEPRECATION")
    private fun verifyApk(release: UpdateRelease) {
        val apk = checkNotNull(packageManager.getPackageArchiveInfo(file.path, packageFlags or PackageManager.GET_CONFIGURATIONS)) {
            "The downloaded file isn't a valid APK."
        }
        val installed = installedPackage()
        val requiresWatch = apk.reqFeatures.orEmpty().any { feature ->
            feature.name == PackageManager.FEATURE_WATCH && feature.flags and FeatureInfo.FLAG_REQUIRED != 0
        }
        check(apk.packageName == installed.packageName && requiresWatch == watch && apk.versionName == release.version && code(apk) > code(installed)) {
            "The APK doesn't match the update for this device."
        }
        val signers = signatures(installed)
        check(signers.isNotEmpty() && signatures(apk) == signers) { "The APK is signed differently from the installed app." }
    }

    @Suppress("DEPRECATION")
    private fun installedPackage(): PackageInfo = packageManager.getPackageInfo(context.packageName, packageFlags)

    @Suppress("DEPRECATION")
    private val packageFlags: Int
        get() = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

    @Suppress("DEPRECATION")
    private fun code(info: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

    @Suppress("DEPRECATION")
    private fun signatures(info: PackageInfo): Set<android.content.pm.Signature> =
        (if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures).orEmpty().toSet()

    companion object {
        private const val SESSION = "session"
        private var instance: AppUpdater? = null

        @Synchronized
        fun get(context: Context): AppUpdater = instance ?: AppUpdater(context.applicationContext).also { instance = it }
    }
}

class AppUpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        AppUpdater.get(context).receive(intent)
    }
}
