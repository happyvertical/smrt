package com.happyvertical.smrt.androidhost

import java.net.URI
import java.security.MessageDigest

internal object UpdatePolicy {
    const val MAX_BYTES = 512L * 1024 * 1024
    const val DEADLINE_MS = 10 * 60 * 1000L
    const val APK_MIME = "application/vnd.android.package-archive"
    const val CACHE = "smrt-updates"
    private val digest = Regex("[0-9a-fA-F]{64}")
    private val path = Regex("/(?:[a-zA-Z0-9_.~-]+/)*[a-zA-Z0-9_.~-]+\\.apk")

    fun apkUrl(manifest: URI, prefix: String, value: String): String? {
        if (value.length > 2048) return null
        val uri = runCatching { URI(value) }.getOrNull() ?: return null
        if (uri.scheme != "https" || uri.rawAuthority != manifest.rawAuthority ||
            uri.rawQuery != null || uri.rawFragment != null || uri.rawUserInfo != null) return null
        val rawPath = uri.rawPath ?: return null
        return value.takeIf {
            prefix != "/" && prefix.endsWith('/') && rawPath.startsWith(prefix) &&
                path.matches(rawPath) && rawPath.split('/').none { it == "." || it == ".." }
        }
    }

    fun checksum(value: String): ByteArray? =
        if (digest.matches(value)) value.chunked(2).map { it.toInt(16).toByte() }.toByteArray() else null

    fun verifiedDigest(expected: ByteArray, computed: ByteArray) =
        expected.size == 32 && MessageDigest.isEqual(expected, computed)

    data class App(val id: String, val build: Long, val signers: Set<String>)

    fun accepts(installed: App, archive: App, declaredBuild: Long, manifestSigner: String?): Boolean =
        archive.id == installed.id && archive.build == declaredBuild && archive.build > installed.build &&
            installed.signers.isNotEmpty() && archive.signers == installed.signers &&
            (manifestSigner == null || manifestSigner.lowercase() in archive.signers)
}
