package com.noted.update

import java.net.URI
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateReleaseTest {
    @Test
    fun comparesStableVersionsNumerically() {
        assertTrue(newerVersion("0.10.0", "0.9.9"))
        assertTrue(newerVersion("1.0.0", "0.20.21"))
        assertFalse(newerVersion("0.5.2", "0.5.2"))
        assertFalse(newerVersion("0.5.1", "0.5.2"))
        assertThrows(IllegalArgumentException::class.java) { newerVersion("0.5.3-preview", "0.5.2") }
    }

    @Test
    fun selectsOnlyTheExpectedPublishedReleaseAsset() {
        val tag = "main-${"a".repeat(40)}"
        val assets = JSONArray().put(JSONObject().put("name", "Noted_0.5.3_android.apk").put("size", 120))
            .put(JSONObject().put("name", "Noted_0.5.3_wear.apk").put("size", 200))
        val release = JSONObject().put("tag_name", tag).put("assets", assets)
        assertEquals(120L, releaseSize(release, tag, "Noted_0.5.3_android.apk"))
        assertEquals(200L, releaseSize(release, tag, "Noted_0.5.3_wear.apk"))
        assertThrows(IllegalStateException::class.java) { releaseSize(release, tag, "Noted_0.5.2_wear.apk") }
        assertThrows(IllegalStateException::class.java) { releaseSize(release, "main-${"b".repeat(40)}", "Noted_0.5.3_wear.apk") }
        release.put("prerelease", true)
        assertThrows(IllegalStateException::class.java) { releaseSize(release, tag, "Noted_0.5.3_wear.apk") }
    }

    @Test
    fun requiresAnExactUnambiguousChecksumAndTrustedDownloadHosts() {
        val hash = "AB".repeat(32)
        val sums = "$hash  Noted_0.5.3_wear.apk\r\n${"cd".repeat(32)}  Noted_0.5.3_android.apk\r\n"
        assertEquals(hash.lowercase(), releaseChecksum(sums, "Noted_0.5.3_wear.apk"))
        assertThrows(IllegalStateException::class.java) { releaseChecksum(sums, "Noted_0.5.2_wear.apk") }
        assertThrows(IllegalStateException::class.java) { releaseChecksum(sums + sums, "Noted_0.5.3_wear.apk") }
        assertTrue(trustedDownload(URI("https://github.com/kotm8/noted/releases/example")))
        assertTrue(trustedDownload(URI("https://release-assets.githubusercontent.com/file")))
        assertFalse(trustedDownload(URI("https://github.com.example.org/file")))
        assertFalse(trustedDownload(URI("https://example.org@github.com/file")))
        assertFalse(trustedDownload(URI("http://github.com/file")))
    }
}
