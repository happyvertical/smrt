package com.happyvertical.smrt.androidhost

import android.os.Handler
import android.os.Looper
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

internal interface DeviceReply {
    val active: Boolean get() = true
    fun success(result: Any?)
    fun failure(code: String, message: String)
}

/** WebView supplies the initiating frame and origin. */
internal class DeviceBridge(
    private val web: WebView,
    private val origin: String,
    private val current: () -> Boolean,
) {
    private val main = Handler(Looper.getMainLooper())
    private val streams = ConcurrentHashMap<String, StreamGrant>()
    @Volatile private var generation = 0L
    @Volatile private var closed = false
    var observedUpload: FileGrant? = null
        private set

    fun start(dispatch: (String, JSONObject, DeviceReply) -> Unit) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(web, "smrtNative", setOf(origin)) {
            view, message, initiator, isMainFrame, proxy ->
            if (closed || !current() || view !== web ||
                !HostPolicy.allowsNativeBridge(isMainFrame, initiator.toString(), web.url, origin)
            ) return@addWebMessageListener

            if (message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
            val raw = message.data ?: return@addWebMessageListener
            if (raw.length > AuthRequestPolicy.MAX_AUTH_REQUEST_MESSAGE_CHARS) {
                val oversizedId = AuthRequestPolicy.oversizedRequestId(raw)
                if (oversizedId != null && !closed && current()) {
                    runCatching {
                        proxy.postMessage(
                            JSONObject()
                                .put("id", oversizedId)
                                .put(
                                    "error",
                                    JSONObject()
                                        .put("code", "payload_too_large")
                                        .put("message", "Request payload exceeds the maximum message size."),
                                )
                                .toString(),
                        )
                    }
                }
                return@addWebMessageListener
            }
            val value = raw
            val request = try { JSONObject(value) } catch (_: org.json.JSONException) { return@addWebMessageListener }
            val id = (request.opt("id") as? String)?.takeIf { it.length in 1..128 } ?: return@addWebMessageListener
            val method = request.opt("method") as? String
            val params = request.opt("params")
            val issued = generation
            val reply = object : DeviceReply {
                private var sent = false
                override val active: Boolean get() = !closed && issued == generation

                private fun post(key: String, value: Any) {
                    val send = Runnable {
                        if (!sent && active && current()) {
                            sent = true
                            runCatching {
                                proxy.postMessage(JSONObject().put("id", id).put(key, value).toString())
                                if (method == "auth.status" && key == "result") {
                                    observedUpload = (value as? JSONObject)?.optJSONObject("uploadBinding")?.let {
                                        FileGrant(it.getString("destination"), it.getString("owner"))
                                    }
                                }
                            }
                        }
                    }
                    if (Looper.myLooper() == Looper.getMainLooper()) send.run() else main.post(send)
                }

                override fun success(result: Any?) = post("result", JSONObject.wrap(result) ?: JSONObject.NULL)
                override fun failure(code: String, message: String) =
                    post("error", JSONObject().put("code", code).put("message", message))
            }
            if (value.length > AuthRequestPolicy.MAX_MESSAGE_CHARS &&
                method != "auth.request" && method != "paired.request" && method != "server.request"
            ) {
                reply.failure("payload_too_large", "Request payload exceeds the maximum message size.")
                return@addWebMessageListener
            }
            if (method == null || method.length !in 1..100 || (params != null && params !is JSONObject)) {
                reply.failure("invalid", "Invalid device request")
                return@addWebMessageListener
            }
            if (method == "auth.start" || method == "auth.signOut") {
                observedUpload = null
                DeviceShares.clear()
                streams.clear()
            }
            dispatch(method, params as? JSONObject ?: JSONObject(), reply)
        }
    }

    fun navigate() {
        generation++
        DeviceShares.clear()
        observedUpload = null
        streams.clear()
    }

    fun close() {
        closed = true
        navigate()
    }

    fun fileUrl(files: DeviceFileStore, file: DeviceFile): String {
        val now = System.nanoTime()
        streams.entries.removeAll { now - it.value.issued > STREAM_LIFETIME_NS }
        if (streams.size >= 32) throw IllegalStateException("Too many open file streams")
        val token = UUID.randomUUID().toString()
        streams[token] = StreamGrant(files, file, now)
        return origin + PATH + token
    }

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url.toString()
        if (!url.startsWith(origin + PATH)) return null
        val headers = request.requestHeaders
        val mode = headers.entries.firstOrNull { it.key.equals("Sec-Fetch-Mode", true) }?.value
        val site = headers.entries.firstOrNull { it.key.equals("Sec-Fetch-Site", true) }?.value
        val token = url.removePrefix(origin + PATH)
        if (closed || request.isForMainFrame || request.method != "GET" ||
            !DevicePolicy.validId(token) || mode == "navigate" || (site != null && site != "same-origin")
        ) return missing()
        val grant = streams[token]?.takeIf { System.nanoTime() - it.issued <= STREAM_LIFETIME_NS } ?: return missing()
        val input = grant.files.open(grant.file.id) ?: return missing()
        // Imported document types cannot execute in this origin.
        return WebResourceResponse(
            "application/octet-stream", null, 200, "OK",
            mapOf("Content-Length" to grant.file.size.toString(), "Cache-Control" to "no-store",
                "X-Content-Type-Options" to "nosniff", "Content-Security-Policy" to "default-src 'none'; sandbox"),
            input,
        )
    }

    private fun missing() = WebResourceResponse(
        "text/plain", "utf-8", 404, "Not Found", mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)),
    )

    private data class StreamGrant(val files: DeviceFileStore, val file: DeviceFile, val issued: Long)

    companion object {
        const val PATH = "/__smrt/device-file/"
        private const val STREAM_LIFETIME_NS = 60_000_000_000L
    }
}
