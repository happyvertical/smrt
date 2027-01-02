package com.happyvertical.smrt.androidhost

import java.net.URI

/** No server, external URLs or caller-selected paths supply the trusted document. */
internal object ClientPolicy {
    const val ORIGIN = "https://appassets.androidplatform.net"
    const val HOME = "$ORIGIN/"
    fun allowsApi(packaged: Boolean, origin: String?, enabled: Boolean) =
        packaged && origin == ORIGIN && enabled

    // Only render a literal canonical HTTPS origin and printable installation ID in the native prompt.
    fun validServerPin(origin: String?, installation: String?): Boolean =
        origin != null && origin.length <= 512 && origin == origin.lowercase() && origin == httpsOrigin(origin) &&
            installation != null && installation.length in 1..256 && installation.all { it in '!'..'~' }

    private val segment = Regex("[a-zA-Z0-9_@.+~-]+")
    /** Every segment is a literal APK asset name. Never decode path separators or serve other assets. */
    fun asset(url: String, method: String): String? {
        if (method != "GET" || !url.startsWith(HOME)) return null
        val path = runCatching { URI(url).rawPath }.getOrNull()?.removePrefix("/") ?: return null
        val name = if (path.isEmpty() || path.endsWith('/')) path + "index.html" else path
        if (name.split('/').any { it == "." || it == ".." || !segment.matches(it) }) return null
        return "smrt-client/$name"
    }

    internal fun httpsOrigin(url: String): String? {
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        val host = uri.host ?: return null
        if (uri.scheme != "https" || uri.rawUserInfo != null || host.endsWith('.') ||
            host.equals("appassets.androidplatform.net", ignoreCase = true)) return null
        val port = when (uri.port) {
            -1, 443 -> ""
            in 1..65535 -> ":${uri.port}"
            else -> return null
        }
        return "https://$host$port"
    }

    /**
     * This WebView gets a data connection to the configured site, never to
     * arbitrary subresources. Chromium can omit Sec-Fetch-Dest from intercepted
     * requests. The document CSP therefore restricts both the resource type
     * and redirect targets independently of the optional request header.
     */
    class DataAccess(site: String) {
        private val allowed = httpsOrigin(site)
        private val connections = allowed?.let { " 'self' $it" } ?: " 'self'"
        val headers = mapOf(
            "Cache-Control" to "no-store",
            "X-Content-Type-Options" to "nosniff",
            "Referrer-Policy" to "no-referrer",
            "Content-Security-Policy" to (
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
                    "img-src 'self' data: blob:; media-src 'self' blob:; connect-src$connections; " +
                    "object-src 'none'; frame-src 'none'; frame-ancestors 'none'; worker-src 'none'; " +
                    "base-uri 'none'; form-action 'none'"
                ),
        )

        fun allowNetwork(url: String, main: Boolean, destination: String?): Boolean {
            if (main || allowed == null || (destination != null && destination != "empty")) return false
            return httpsOrigin(url) == allowed
        }
    }
}
