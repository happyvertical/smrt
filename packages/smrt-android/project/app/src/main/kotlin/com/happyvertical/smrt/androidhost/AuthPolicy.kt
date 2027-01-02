package com.happyvertical.smrt.androidhost

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

internal object AuthPolicy {
    const val ATTEMPT_MS = 10 * 60 * 1000L
    private val entropy = SecureRandom()
    private val queryName = Regex("[A-Za-z_][A-Za-z0-9_-]*")
    private val tokenPattern = Regex("^[a-zA-Z0-9._~+/=-]+$")
    private val encoder = Base64.getUrlEncoder().withoutPadding()

    fun validBearerToken(token: String): Boolean = token.length in 1..4096 && tokenPattern.matches(token)

    fun nonce() = encoder.encodeToString(ByteArray(32).also(entropy::nextBytes))
    fun challenge(verifier: String): String =
        encoder.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))

    /** The trusted token endpoint identifies the account and any tenant behind the grant. */
    fun uploadIdentity(descriptor: String, owner: String?): String? {
        if (owner == null || !owner.matches(Regex("[A-Za-z0-9_:.~-]{1,256}"))) return null
        val input = "smrt-upload-owner-v1\u0000$descriptor\u0000$owner".toByteArray(Charsets.UTF_8)
        return encoder.encodeToString(MessageDigest.getInstance("SHA-256").digest(input))
    }

    fun form(vararg fields: Pair<String, String>) = fields.joinToString("&") { (name, value) ->
        "$name=${URLEncoder.encode(value, "UTF-8")}"
    }

    sealed interface Callback {
        data class Code(val value: String) : Callback
        data object Cancelled : Callback
        data object Rejected : Callback
    }

    private fun validCallbackEndpoint(uri: URI, endpoint: URI): Boolean =
        uri.scheme == endpoint.scheme && uri.rawAuthority == endpoint.rawAuthority &&
            uri.rawPath == endpoint.rawPath && uri.rawFragment == null

    fun callback(url: String, redirect: String, expectedState: String): Callback? {
        if (url.length > 8192) return null
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        if (!validCallbackEndpoint(uri, URI(redirect))) return null
        val query = uri.rawQuery ?: return null
        val values = mutableMapOf<String, String>()
        for (param in query.split('&')) {
            val delimiter = param.indexOf('=')
            if (delimiter < 1) return null
            val name = param.substring(0, delimiter)
            if (!queryName.matches(name)) return null
            val value = runCatching { URLDecoder.decode(param.substring(delimiter + 1), "UTF-8") }.getOrNull()
                ?: return null
            if (values.put(name, value) != null) return null
        }
        val state = values["state"] ?: return null
        if (!MessageDigest.isEqual(state.toByteArray(Charsets.UTF_8), expectedState.toByteArray(Charsets.UTF_8))) {
            return null
        }
        val code = values["code"]
        val error = values["error"]
        return when {
            code != null && error == null && code.length in 1..4096 && code.all { it in '!'..'~' } ->
                Callback.Code(code)
            code == null && error == "access_denied" -> Callback.Cancelled
            code == null && !error.isNullOrBlank() -> Callback.Rejected
            else -> null
        }
    }
}
