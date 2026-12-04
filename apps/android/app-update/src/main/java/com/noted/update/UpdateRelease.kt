package com.noted.update

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

private const val REPOSITORY = "kotm8/noted"
private const val MAX_APK_BYTES = 300L * 1024 * 1024
private val VERSION = Regex("(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})")
private val COMMIT = Regex("[a-f0-9]{40}")
private val CHECKSUM = Regex("[a-fA-F0-9]{64}")
private val DOWNLOAD_HOSTS = setOf("github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com")

internal data class UpdateRelease(val version: String, val url: URI, val size: Long, val sha256: String)

internal fun newerVersion(candidate: String, installed: String): Boolean {
    fun parts(version: String) = requireNotNull(VERSION.matchEntire(version)) {
        "Noted couldn't read the app version."
    }.groupValues.drop(1).map(String::toInt)
    return parts(candidate).zip(parts(installed)).firstOrNull { (a, b) -> a != b }?.let { (a, b) -> a > b } ?: false
}

internal fun findUpdate(origin: String, installed: String, watch: Boolean): UpdateRelease? {
    val server = URI(origin)
    require(server.isHttps && server.rawQuery == null && server.rawFragment == null && server.path in listOf("", "/")) {
        "Connect to your Noted server over HTTPS to check for app updates."
    }
    val current = JSONObject(readText(server.resolve("/api/v1/version"), 16_384, "Couldn't reach your Noted server.") {
        it.host == server.host && it.port == server.port
    })
    val version = current.optString("version")
    if (!newerVersion(version, installed)) return null
    val commit = current.optString("build_commit")
    require(COMMIT.matches(commit)) { "Your server is running a build without a published app update." }
    val tag = "main-$commit"
    val name = "Noted_${version}_${if (watch) "wear" else "android"}.apk"
    val release = JSONObject(readText(URI("https://api.github.com/repos/$REPOSITORY/releases/tags/$tag"), 1_048_576,
        "The app release for your server couldn't be found on GitHub.") { it.host == "api.github.com" && it.port in listOf(-1, 443) })
    val size = releaseSize(release, tag, name)
    val base = "https://github.com/$REPOSITORY/releases/download/$tag"
    val sums = readText(URI("$base/SHA256SUMS"), 65_536, "Couldn't download the release checksums.", ::trustedDownload)
    return UpdateRelease(version, URI("$base/$name"), size, releaseChecksum(sums, name))
}

internal fun releaseSize(release: JSONObject, tag: String, name: String): Long {
    check(release.optString("tag_name") == tag && !release.optBoolean("draft") && !release.optBoolean("prerelease")) {
        "GitHub didn't return the matching published release."
    }
    val assets = release.getJSONArray("assets")
    val matches = (0 until assets.length()).mapNotNull { assets.optJSONObject(it) }
        .filter { it.optString("name") == name }
    val size = matches.singleOrNull()?.optLong("size") ?: 0L
    check(size in 1..MAX_APK_BYTES) { "This release doesn't contain a valid APK for this device." }
    return size
}

internal fun releaseChecksum(sums: String, name: String): String {
    val hashes = sums.lineSequence().mapNotNull { line ->
        val parts = line.trimEnd().split("  ", limit = 2)
        parts.first().takeIf { parts.getOrNull(1) == name && CHECKSUM.matches(it) }
    }.toList()
    return checkNotNull(hashes.singleOrNull()) { "The release doesn't have a valid checksum for this APK." }.lowercase()
}

internal suspend fun downloadUpdate(release: UpdateRelease, file: File, progress: (Long) -> Unit) {
    val coroutine = currentCoroutineContext()
    val hash = MessageDigest.getInstance("SHA-256")
    var received = 0L
    var reported = -1L
    try {
        read(release.url, "Couldn't download the app update from GitHub.", ::trustedDownload) { input ->
            file.outputStream().buffered().use { output ->
                val chunk = ByteArray(64 * 1024)
                while (true) {
                    coroutine.ensureActive()
                    val count = input.read(chunk)
                    if (count < 0) break
                    received += count
                    check(received <= release.size) { "The APK is larger than the published download." }
                    hash.update(chunk, 0, count)
                    output.write(chunk, 0, count)
                    val percent = received * 100 / release.size
                    if (percent != reported) {
                        reported = percent
                        progress(received)
                    }
                }
            }
        }
        check(received == release.size) { "The APK download was incomplete." }
        check(hash.digest().joinToString("") { "%02x".format(it) } == release.sha256) {
            "The APK doesn't match the release checksum."
        }
    } catch (failure: Exception) {
        file.delete()
        throw failure
    }
}

private val URI.isHttps: Boolean
    get() = scheme == "https" && !host.isNullOrBlank() && rawUserInfo == null && (port == -1 || port in 1..65535)

internal fun trustedDownload(uri: URI): Boolean = uri.isHttps && uri.port in listOf(-1, 443) && uri.host in DOWNLOAD_HOSTS

private fun readText(uri: URI, limit: Int, failure: String, allowed: (URI) -> Boolean): String =
    read(uri, failure, allowed) { input ->
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            check(output.size() + count <= limit) { "The update response was unexpectedly large." }
            output.write(buffer, 0, count)
        }
        output.toString(Charsets.UTF_8.name())
    }

private fun <T> read(initial: URI, failure: String, allowed: (URI) -> Boolean, consume: (InputStream) -> T): T {
    var uri = initial
    repeat(5) {
        check(uri.isHttps && allowed(uri)) { "The update was redirected to an untrusted address." }
        val connection = uri.toURL().openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 12_000
        connection.readTimeout = 20_000
        connection.setRequestProperty("User-Agent", "Noted Android")
        try {
            when (connection.responseCode) {
                HttpURLConnection.HTTP_OK -> return connection.inputStream.use(consume)
                301, 302, 303, 307, 308 -> uri = uri.resolve(checkNotNull(connection.getHeaderField("Location")) { failure })
                else -> error(failure)
            }
        } finally {
            connection.disconnect()
        }
    }
    error(failure)
}
