package com.happyvertical.smrt.androidcloud

import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.atomic.AtomicReference

private data class Origin(val host: String, val port: Int)
private data class Endpoint(val origin: Origin, val path: String)
internal data class CallbackPayload(val state: String, val isError: Boolean)

internal fun digest(value: String): String =
    Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(value.toByteArray()))

private fun https(url: String, allowFragment: Boolean = false): URI? {
    val uri = runCatching { URI(url) }.getOrNull() ?: return null
    val host = uri.host?.lowercase() ?: return null
    val port = uri.port
    if (!uri.scheme.equals("https", true) || host.endsWith('.') ||
        host.any { it !in 'a'..'z' && it !in '0'..'9' && it != '-' && it != '.' } ||
        (port != -1 && port !in 1..65535) || (!allowFragment && uri.rawFragment != null)
    ) return null
    // Reject user info, escaped hosts, empty ports and ambiguous authority spellings.
    val authority = if (port == -1) host else "$host:$port"
    return uri.takeIf { authority == uri.rawAuthority.lowercase() }
}

private fun URI.endpoint() = Endpoint(
    Origin(host.lowercase(), if (port == -1) 443 else port),
    rawPath.ifEmpty { "/" },
)

private fun configured(value: String): Endpoint {
    val url = requireNotNull(https(value))
    require(url.rawQuery == null && url.rawPath.matches(Regex("/[a-zA-Z0-9._~/-]*")))
    require("//" !in url.rawPath && url.rawPath.split('/').none { it == "." || it == ".." })
    return url.endpoint()
}

// Match URLComponents on iOS. A literal plus in a URL query remains a plus.
private fun decode(value: String) = URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
private fun URI.queryItems() = rawQuery.orEmpty().split('&').groupBy(
    { decode(it.substringBefore('=')) }, { decode(it.substringAfter('=', "")) },
)

private fun String.visible(limit: Int) = length in 1..limit && all { it in '!'..'~' }

internal class CloudBrowserConfiguration(
    val home: String,
    val signIn: String,
    val authorization: String,
    val callback: String,
    lifetimeSeconds: Int = 300,
    packagedClient: Boolean = false,
    private val emailSignIn: String? = null,
) {
    val lifetimeMillis = lifetimeSeconds * 1000L
    private val endpoints = listOf(home, signIn, authorization, callback).joinToString("\n")
    // Preserve hosted-only storage. A composed installation cannot inherit a
    // prior site's cookies, even for another path or sibling sharing a domain.
    val storageSuffix = if (packagedClient) {
        "smrt-cloud-" + digest(endpoints).replace('/', '_').replace('+', '-').trimEnd('=')
    } else "smrt-cloud"
    val fingerprint = digest((if (packagedClient) "client\n" else "") + "$endpoints\n$lifetimeSeconds")
    private val cloud = configured(home)
    private val kickoff = configured(signIn)
    private val provider = configured(authorization)
    private val target = configured(callback)
    private val email = emailSignIn?.let(::configured)

    init {
        require(lifetimeSeconds in 1..900)
        require(cloud.origin == kickoff.origin && cloud.origin == target.origin)
        require(email == null || email.origin == cloud.origin)
        val routes = listOfNotNull(cloud, kickoff, provider, target, email)
        require(routes.distinctBy { it.origin to it.path.trimEnd('/') }.size == routes.size)
    }

    fun isEmailLink(url: String): Boolean {
        if (email == null || !url.visible(8192) || url.substringBefore('#').substringBefore('?') != emailSignIn) {
            return false
        }
        val uri = https(url, allowFragment = true) ?: return false
        // Do not let an ignored fragment change the identity of a query link.
        return (uri.rawFragment == null && !uri.rawQuery.isNullOrEmpty()) ||
            (uri.rawQuery == null && !uri.rawFragment.isNullOrEmpty())
    }

    fun cookiePaths(current: String?) = setOfNotNull(
        home, signIn, callback, emailSignIn,
        current?.substringBefore('#')?.substringBefore('?')?.takeIf(::isCloud),
    )

    fun isCloud(url: String) = https(url, allowFragment = true)?.endpoint()?.origin == cloud.origin

    fun isReserved(url: String): Boolean {
        val uri = https(url, allowFragment = true) ?: return false
        if (uri.endpoint().origin != cloud.origin) return false
        // Block ordinary page navigation to auth endpoints, including escaped and dot aliases.
        val segments = mutableListOf<String>()
        for (part in uri.path.replace('\\', '/').split('/')) {
            when (part) {
                "", "." -> Unit
                ".." -> segments.removeLastOrNull()
                else -> segments.add(part)
            }
        }
        val path = segments.joinToString("/", prefix = "/").trimEnd('/')
        return path == kickoff.path.trimEnd('/') || path == target.path.trimEnd('/') || path == email?.path?.trimEnd('/')
    }

    fun authorizationState(url: String): String? {
        val uri = https(url)?.takeIf { it.endpoint() == provider } ?: return null
        val items = uri.queryItems()
        if (items["redirect_uri"]?.singleOrNull() != callback) return null
        return items["state"]?.singleOrNull()?.takeIf { it.visible(512) }
    }

    fun callbackPayload(url: String): CallbackPayload? {
        val uri = https(url)?.takeIf { it.endpoint() == target } ?: return null
        val items = uri.queryItems()
        val state = items["state"]?.singleOrNull()?.takeIf { it.visible(512) } ?: return null
        val code = items["code"]
        val error = items["error"]
        return when {
            error == null && code?.singleOrNull()?.visible(4096) == true -> CallbackPayload(state, false)
            code == null && (error?.singleOrNull()?.toByteArray()?.size ?: 0) in 1..128 -> CallbackPayload(state, true)
            else -> null
        }
    }
}

/**
 * A clean page may never navigate to an auth route. A newly created callback view
 * has one native GET. The request and UI callbacks can run in either order.
 */
internal class CloudPagePolicy(private val config: CloudBrowserConfiguration, callback: String?) {
    private val initialRequest = AtomicReference(callback)
    private var initialStart = callback
    // A proof in a fragment belongs to the landing page, never to the HTTP request.
    private var emailLanding = callback?.takeIf(config::isEmailLink)?.let {
        setOf(digest(it), digest(it.substringBefore('#')))
    }

    private fun matches(expected: String?, url: String) =
        expected == url || (expected != null && expected.substringBefore('#') == url)

    fun admitCommit(url: String): Boolean {
        // WebView may report completion before the first visible commit. Retire
        // the landing exception as soon as a clean hosted document takes over.
        if (!canDisplay(url)) return emailLanding?.contains(digest(url)) == true
        emailLanding = null
        return true
    }

    fun finish() {
        initialRequest.set(null)
        initialStart = null
    }

    fun canDisplay(url: String) = config.isCloud(url) && !config.isReserved(url)

    fun admitRequest(url: String, mainFrame: Boolean, method: String): Boolean {
        if (!mainFrame) return !config.isReserved(url)
        val expected = initialRequest.getAndSet(null)
        return canDisplay(url) || (matches(expected, url) && method == "GET")
    }

    fun admitStart(url: String): Boolean {
        val expected = initialStart
        initialStart = null
        return canDisplay(url) || matches(expected, url)
    }
}
