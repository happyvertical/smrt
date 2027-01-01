package com.happyvertical.smrt.androidhost

import java.net.URI

/** The host's decisions, free of Android types so they can be unit tested. */
internal object HostPolicy {
    enum class Destination { APP, OUTSIDE, BLOCKED }

    /** Where a link opens. Only the app's exact origin stays in the app. */
    fun destination(url: String, origin: String?): Destination {
        val uri = parse(url) ?: return Destination.BLOCKED
        if (origin != null && originOf(uri) == origin) return Destination.APP
        return when (uri.scheme?.lowercase()) {
            "https", "http", "mailto", "tel" -> Destination.OUTSIDE
            else -> Destination.BLOCKED
        }
    }

    fun allowsNativeBridge(mainFrame: Boolean, source: String, page: String?, origin: String): Boolean =
        mainFrame && destination(source, origin) == Destination.APP &&
            page != null && destination(page, origin) == Destination.APP

    /** Only the original standalone app resumes scheduled work just for becoming visible. */
    fun mayResumeUploads(clientPackaged: Boolean, trustedLocal: Boolean) = trustedLocal && !clientPackaged

    /** The path to reopen after a restart, or null when it is not the app's. */
    fun pathWithin(url: String?, origin: String, launchUrl: String? = null): String? {
        val uri = url?.let(::parse) ?: return null
        if (originOf(uri) != origin) return null
        val path = uri.rawPath.orEmpty().ifEmpty { "/" }
        // The setup and sign-in routes are for a fresh launch only.
        val launchPath = launchUrl?.let(::parse)?.rawPath
        if (path == launchPath || path.startsWith("/api/") || path.startsWith("/setup")) return null
        return path + (uri.rawQuery?.let { "?$it" } ?: "")
    }

    /**
     * The MIME types for a file input's `accept` list, which may name file
     * extensions. Anything unknown means "any file".
     */
    fun mimeTypes(accept: Array<String>?, typeOf: (String) -> String?): Array<String> {
        val wanted = accept.orEmpty().flatMap { it.split(',') }.map { it.trim() }.filter { it.isNotEmpty() }
        val types = wanted.map { if (it.startsWith(".")) typeOf(it.drop(1).lowercase()) else it }
        if (types.isEmpty() || types.any { it == null || !it.contains('/') }) return arrayOf("*/*")
        return types.filterNotNull().distinct().toTypedArray()
    }

    enum class FileSource { DOCUMENT, PHOTO_PICKER, CAMERA }

    fun fileSource(types: Array<String>, capture: Boolean, multiple: Boolean): FileSource {
        val wildcard = types.contentEquals(arrayOf("image/*"))
        val jpeg = types.contentEquals(arrayOf("image/jpeg"))
        return when {
            capture && !multiple && (wildcard || jpeg) -> FileSource.CAMERA
            wildcard -> FileSource.PHOTO_PICKER
            else -> FileSource.DOCUMENT
        }
    }

    /** How many times a server that never became ready is started again. */
    fun shouldRestart(failures: Int): Boolean = failures < 3

    private fun parse(url: String): URI? = runCatching { URI(url) }.getOrNull()

    private fun originOf(uri: URI): String? {
        if (uri.scheme == null || uri.host == null || uri.rawUserInfo != null) return null
        val port = if (uri.port == -1) "" else ":${uri.port}"
        return "${uri.scheme}://${uri.host}$port"
    }
}
