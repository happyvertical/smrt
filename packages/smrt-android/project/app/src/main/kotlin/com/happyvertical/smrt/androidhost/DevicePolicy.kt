package com.happyvertical.smrt.androidhost

import java.util.Locale

internal object DevicePolicy {
    const val BUFFER_BYTES = 64 * 1024
    const val MAX_FILE_BYTES = 8L * 1024 * 1024 * 1024
    const val MAX_ENTRIES = 1000
    const val MAX_DEPTH = 32
    const val MAX_CACHED_LOCATION_AGE_MS = 60_000L

    private val idPattern = Regex("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
    private val mimePattern = Regex("[a-z0-9][a-z0-9+._-]*/[a-z0-9][a-z0-9+._-]*")

    fun validId(id: String) = idPattern.matches(id)

    fun fileName(value: String?, fallback: String): String =
        value.orEmpty().substringAfterLast('/').substringAfterLast('\\')
            .filterNot { it.isISOControl() }.trim().take(200)
            .takeUnless { it.isEmpty() || it == "." || it == ".." } ?: fallback

    fun relativePath(value: String): String? =
        value.takeIf { path ->
            path.isNotEmpty() && path.length <= 4096 &&
                path.split('/').all { it.isNotEmpty() && it == fileName(it, "") }
        }

    fun mimeType(value: String?): String =
        value.orEmpty().trim().lowercase(Locale.ROOT).takeIf(mimePattern::matches) ?: "application/octet-stream"

    fun validAccept(value: String) = value == "*/*" || mimePattern.matches(value) ||
        (value.endsWith("/*") && mimePattern.matches(value.dropLast(1) + "x"))

    fun accepts(mime: String, patterns: List<String>) = patterns.isEmpty() || patterns.any {
        it == "*/*" || it == mime || (it.endsWith("/*") && mime.startsWith(it.dropLast(1)))
    }

    fun timeoutMs(requested: Long?) = requested?.takeIf { it > 0 }?.coerceIn(1_000, 60_000) ?: 15_000L

    fun fresh(fix: Long, now: Long) = fix > 0 && now - fix in -30_000..MAX_CACHED_LOCATION_AGE_MS

    fun locationPermission(fine: Boolean, coarse: Boolean) = when {
        fine -> "granted"
        coarse -> "approximate"
        else -> "denied"
    }
}
