package com.happyvertical.smrt.androidhost

import java.io.IOException
import java.util.Base64
import okhttp3.Call
import okhttp3.Headers
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink
import okio.ByteString.Companion.encodeUtf8
import org.json.JSONObject

internal class ApiExchange(val handle: ApiHandle?, private val reply: DeviceReply) {
    var created: ApiHandle? = null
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
            if (transmitting) throw IOException("API request already sent")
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
        throw IOException("API unavailable")
    }
}

internal const val PAIR_PATH = "/api/mobile/pair"
private val ROUTE = Regex("/api/mobile(?:/[a-z0-9]+(?:-[a-z0-9]+)*)+")
private val ALLOWED_HEADERS = setOf("accept", "authorization", "content-type", "idempotency-key")

internal class ApiRequest(val path: String, val method: String, val headers: Headers, val bytes: ByteArray?)

/** Trusted client routes are exact and app authentication is independent of device authentication. */
internal fun apiRequest(params: JSONObject, routes: Set<String>): ApiRequest {
    val path = params.apiString("path")
    val route = path.substringBefore('?')
    require(path.length <= 4096 && path.all { it in '!'..'~' && it != '#' && it != '\\' })
    require(route in routes && route != PAIR_PATH && ROUTE.matches(route))
    val method = params.apiString("method")
    require(method in AuthRequestPolicy.ALLOWED_METHODS)
    val headers = Headers.Builder()
    val supplied = requireNotNull(params.optJSONObject("headers"))
    for (key in supplied.keys()) {
        require(key in ALLOWED_HEADERS)
        val value = supplied.apiString(key)
        require(value.length <= AuthRequestPolicy.MAX_HEADER_VALUE_LENGTH && value.all { it in ' '..'~' })
        if (key == "authorization") {
            require(value.startsWith("Bearer ") && AuthPolicy.validBearerToken(value.removePrefix("Bearer ")))
        }
        headers.add(key, value)
    }
    val bytes = if (params.has("body")) {
        val encoded = params.apiString("body")
        require(encoded.length <= AuthRequestPolicy.MAX_BASE64_BODY_CHARS)
        Base64.getDecoder().decode(encoded).also { require(it.size <= AuthRequestPolicy.MAX_BODY_BYTES) }
    } else null
    if (method == "GET" || method == "HEAD") require(bytes == null)
    return ApiRequest(path, method, headers.build(), bytes)
}

internal fun Response.apiResult(credential: String? = null): JSONObject {
    val output = JSONObject()
    for (name in listOf("content-type", "retry-after")) {
        this.header(name)?.let {
            if (credential != null && it.contains(credential)) throw IOException()
            output.put(name, it)
        }
    }
    val body = this.readBounded(AuthRequestPolicy.MAX_BODY_BYTES, credential)
    return JSONObject().put("status", this.code).put("headers", output)
        .put("body", Base64.getEncoder().encodeToString(body))
}

internal fun Response.readBounded(limit: Int, credential: String? = null): ByteArray {
    val source = body?.source() ?: return ByteArray(0)
    if (source.request(limit.toLong() + 1)) throw IOException("API response too large")
    // Do not surface a reflected device header to the packaged client.
    if (credential != null && source.buffer.indexOf(credential.encodeUtf8()) >= 0) throw IOException()
    return source.readByteArray()
}
