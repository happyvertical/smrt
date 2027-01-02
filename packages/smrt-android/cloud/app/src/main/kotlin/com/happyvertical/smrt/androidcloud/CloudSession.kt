package com.happyvertical.smrt.androidcloud

import android.webkit.WebViewClient
import java.io.File
import java.nio.file.Files

/**
 * Exported VIEW intents are untrusted, even for verified App Links. Only the
 * native confirmation button may reserve a link. The server still has to
 * validate the proof, enforce expiry and redeem it exactly once.
 */
internal class CloudEmailLinks(private val config: CloudBrowserConfiguration, private val file: File) {
    private var reservation: String? = null
    private var request: String? = null
    val active get() = reservation != null

    private fun spent(): List<String> {
        if (Files.notExists(file.toPath())) return emptyList()
        return file.readLines().also { values ->
            require(values.size <= 32 && values.all { it.matches(Regex("[A-Za-z0-9+/]{43}=")) })
        }
    }

    fun canOffer(url: String, history: Boolean, browserActive: Boolean): Boolean =
        !history && !browserActive && !active && config.isEmailLink(url) &&
            runCatching { digest(url) !in spent() }.getOrDefault(false)

    fun confirm(url: String, browserActive: Boolean): Boolean {
        if (browserActive || active || !config.isEmailLink(url)) return false
        val key = digest(url)
        try {
            val keys = spent()
            if (key in keys) return false
            file.saveAtomically((keys + key).takeLast(32).joinToString("\n"))
        } catch (_: Exception) {
            return false
        }
        reservation = key
        request = digest(url.substringBefore('#'))
        return true
    }

    // Only a DNS/connect failure before delivery is safely retryable. An
    // interrupted response, redirect, TLS failure or HTTP error stays spent.
    fun failed(url: String, redirect: Boolean, code: Int) {
        val key = reservation ?: return
        if (!redirect && (code == WebViewClient.ERROR_HOST_LOOKUP || code == WebViewClient.ERROR_CONNECT) &&
            digest(url.substringBefore('#')) == request
        ) {
            runCatching { file.saveAtomically((spent() - key).joinToString("\n")) }
        }
        finish()
    }

    fun finish() {
        request = null
        reservation = null
    }
}

/** Polling catches HttpOnly changes from fetch/XHR without a page bridge. */
internal class CloudCookieWatch(
    private val paths: () -> Set<String>,
    private val read: (String) -> String?,
    private val flush: () -> Unit,
) {
    private var snapshot = emptyList<String?>()

    fun check(force: Boolean = false) {
        val current = paths().map { read(it)?.let(::digest) }
        if (force || current != snapshot) {
            flush()
            snapshot = current
        }
    }
}
