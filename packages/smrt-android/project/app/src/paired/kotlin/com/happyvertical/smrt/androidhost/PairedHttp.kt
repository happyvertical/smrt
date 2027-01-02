package com.happyvertical.smrt.androidhost

import java.io.IOException
import java.net.Proxy
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.Headers
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink

/** All addresses on the ticket must present the same desktop SPKI, including on a tailnet. */
private class DesktopKey(pin: String) : X509TrustManager {
    private val expected = Base64.getUrlDecoder().decode(pin).also { require(it.size == 32) }

    fun matches(certificate: X509Certificate): Boolean =
        MessageDigest.isEqual(expected, MessageDigest.getInstance("SHA-256").digest(certificate.publicKey.encoded))

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
        if (chain.isEmpty() || !matches(chain.first())) throw CertificateException("Desktop key mismatch")
    }

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String): Unit =
        throw CertificateException()

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

/** Scope each call and connection pool to the ticket. Never inherit cookies, proxies or authenticators. */
internal fun desktopClient(pin: String): OkHttpClient {
    val key = DesktopKey(pin)
    val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(key), null) }
    return OkHttpClient.Builder()
        .sslSocketFactory(tls.socketFactory, key)
        .hostnameVerifier { _, session -> key.matches(session.peerCertificates.first() as X509Certificate) }
        .protocols(listOf(Protocol.HTTP_1_1))
        .proxy(Proxy.NO_PROXY)
        .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS))
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .callTimeout(60, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .build()
}

internal class PairedExchange(
    val pairingId: String?, val pin: String?, private val reply: DeviceReply,
) {
    @Volatile private var cancelled = false
    @Volatile private var active: Call? = null

    fun cancel() {
        cancelled = true
        active?.cancel()
    }

    fun checkActive() {
        if (cancelled || !reply.active) throw IOException("Cancelled")
    }

    fun request(
        client: OkHttpClient, addresses: List<HttpUrl>, path: String,
        method: String, headers: Headers, bytes: ByteArray?,
    ): Response {
        // OkHttp can issue follow-ups even with retryOnConnectionFailure disabled
        // (e.g. a 503 with Retry-After: 0). Permit only one transmission per operation.
        var transmitting = false
        val single = client.newBuilder().addNetworkInterceptor { chain ->
            checkActive()
            if (transmitting) throw IOException("Desktop request already sent")
            transmitting = true
            chain.proceed(chain.request())
        }.build()
        val body = if (method == "GET" || method == "HEAD") {
            require(bytes == null)
            null
        } else object : RequestBody() {
            override fun isOneShot() = true
            override fun contentType() = null
            override fun contentLength() = bytes?.size?.toLong() ?: 0L
            override fun writeTo(sink: BufferedSink) { if (bytes != null) sink.write(bytes) }
        }
        for (address in addresses) {
            checkActive()
            val url = requireNotNull(address.resolve(path))
            require(url.isHttps && url.host == address.host && url.port == address.port)
            val request = Request.Builder().url(url).headers(headers).method(method, body).build()
            val call = single.newCall(request)
            active = call
            checkActive()
            try {
                return call.execute()
            } catch (error: IOException) {
                if (transmitting) throw error
            }
        }
        throw IOException("Desktop unavailable")
    }
}

internal fun desktopAddress(value: String): HttpUrl {
    require(value.length <= 2048 && value.matches(Regex("""(?:https|wss)://[^/?#@\\\s]+/?""")))
    return ("https://" + value.substringAfter("://")).toHttpUrl().also {
        require(it.isHttps && it.username.isEmpty() && it.password.isEmpty() &&
            it.encodedPath == "/" && it.query == null && it.fragment == null)
    }
}
