package com.happyvertical.smrt.androidhost

import android.content.Context
import java.io.IOException
import java.net.Proxy
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.TimeUnit
import okhttp3.Headers
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okio.ByteString.Companion.encodeUtf8
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

private const val DISCOVERY = "/api/mobile/connection"
private val JSON_TYPE = Regex("""application/(?:json|[\w.+-]+\+json)(?:\s*;.*)?""", RegexOption.IGNORE_CASE)

private fun identifier(raw: Any?): String =
    requireNotNull(raw as? String).also { value ->
        require(value.length in 1..256 && value.all { it in '!'..'~' })
    }

private fun JSONArray.identifiers() = List(length()) { identifier(opt(it)) }

private fun serverRoutes(config: JSONObject): Set<String> {
    val values = config.getJSONArray("routes")
    return List(values.length()) { values.getString(it) }.toSet() - DISCOVERY
}

private fun serverAddress(origin: String): HttpUrl {
    require(origin.length <= 512 && ClientPolicy.httpsOrigin(origin) == origin)
    return origin.toHttpUrl().also { require(it.toString() == "$origin/") }
}

/** Normal platform HTTPS, with no browser cookies, response cache, HTTP redirects or automatic replay. */
internal fun serverClient() = OkHttpClient.Builder()
    .proxy(Proxy.NO_PROXY)
    .connectTimeout(10, TimeUnit.SECONDS)
    .readTimeout(30, TimeUnit.SECONDS)
    .callTimeout(60, TimeUnit.SECONDS)
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .build()

/** One confirmed installation per origin. Application authorization is supplied afresh for each operation. */
internal class NativeServer(
    config: JSONObject,
    private val store: ApiStore,
    private val client: OkHttpClient = serverClient(),
) : MobileApi("server", "server", serverRoutes(config)) {
    constructor(context: Context, config: JSONObject) :
        this(config, ProtectedApiStore(context, "smrt_native_servers"))

    private val product = identifier(config.opt("product"))
    private val version = config.getLong("apiVersion")
    private val required = config.optJSONArray("requiredCapabilities")?.identifiers().orEmpty()

    override fun handle(params: JSONObject) = ApiHandle(
        params.apiString("serverId"),
        params.apiString("origin").also { serverAddress(it) },
        identifier(params.opt("installation")),
    )

    // One record keeps replacement atomic. A fresh id prevents an old handle
    // becoming valid again after re-confirmation, including an A -> B -> A switch.
    private fun key(origin: String) = origin.encodeUtf8().sha256().hex()

    private fun saved(origin: String): ApiHandle? {
        val record = store.read(key(origin))?.let(::JSONObject) ?: return null
        if (record.apiString("origin") != origin || record.apiString("product") != product ||
            record.getLong("apiVersion") != version
        ) return null
        return handle(record)
    }

    override fun remove(handle: ApiHandle) = synchronized(lock) {
        val current = saved(handle.target)
        if (current != null && current != handle) throw IdentityMismatch()
        if (current != null) store.remove(key(handle.target))
    }

    override fun perform(method: String, params: JSONObject, exchange: ApiExchange): JSONObject {
        val origin = params.apiString("origin")
        val address = serverAddress(origin)
        val prior = synchronized(lock) { saved(origin) }
        val request = when (method) {
            "server.discover", "server.confirm" -> null
            "server.request" -> {
                if (prior == null || prior != exchange.handle) throw IdentityMismatch()
                apiRequest(params, routes)
            }
            else -> throw IllegalArgumentException()
        }

        // Always fetch a fresh descriptor without user credentials, even for a
        // restored handle. Unreachable servers remain selected, never replaced.
        val document = try {
            discover(address, exchange)
        } catch (_: IdentityMismatch) {
            null
        }
        val installation = document?.apiString("serverId")
        synchronized(lock) {
            exchange.checkActive()
            if (saved(origin) != prior) throw IdentityMismatch()
            if (prior != null && prior.installation != installation) {
                cancel(prior, exchange)
                store.remove(key(origin))
            }
            if (document == null) throw IdentityMismatch()
            if (method == "server.discover") return document
            if (installation != identifier(params.opt("installation"))) throw IdentityMismatch()
            if (method == "server.confirm") {
                // HostActivity admitted this exact pair in a native dialog.
                val id = UUID.randomUUID().toString()
                val next = ApiHandle(id, origin, installation)
                val record = JSONObject().put("serverId", id).put("origin", origin)
                    .put("installation", installation).put("product", product).put("apiVersion", version)
                prior?.let { cancel(it) }
                store.write(key(origin), record.toString())
                exchange.created = next
                return JSONObject().put("serverId", id)
            }
        }

        checkNotNull(request)
        val headers = request.headers.newBuilder().set("Origin", ClientPolicy.ORIGIN).build()
        return exchange.request(client, listOf(address), request.path, request.method, headers, request.bytes).use {
            if (it.code in 300..399) throw IOException()
            val result = it.apiResult()
            if (synchronized(lock) { saved(origin) } != prior) throw IdentityMismatch()
            result
        }
    }

    private fun discover(address: HttpUrl, exchange: ApiExchange): JSONObject {
        val headers = Headers.headersOf(
            "Accept", "application/json", "Cache-Control", "no-store", "Origin", ClientPolicy.ORIGIN,
        )
        return exchange.request(client, listOf(address), DISCOVERY, "GET", headers, null).use {
            if (it.code != 200 || !JSON_TYPE.matches(it.header("Content-Type").orEmpty())) throw IOException()
            val text = Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(it.readBounded(64 * 1024))).toString()
            descriptor(text)
        }
    }

    /** Return only the public fields used by createShellServerDiscovery. */
    private fun descriptor(text: String): JSONObject {
        try {
            require('\u0000' !in text)
            val input = JSONTokener(text)
            val value = requireNotNull(input.nextValue() as? JSONObject)
            require(input.nextClean() == '\u0000')
            val installation = identifier(value.opt("serverId"))
            val capabilities = value.getJSONArray("capabilities").identifiers()
            require(value.opt("product") == product && (value.opt("apiVersion") as? Number)?.toDouble() == version.toDouble())
            require(capabilities.containsAll(required))
            return JSONObject().put("product", product).put("apiVersion", version)
                .put("serverId", installation).put("capabilities", JSONArray(capabilities))
        } catch (_: JSONException) {
            throw IdentityMismatch()
        } catch (_: IllegalArgumentException) {
            throw IdentityMismatch()
        } catch (_: StackOverflowError) {
            // Android's recursive JSON parser has no limit on nested arrays.
            throw IdentityMismatch()
        }
    }

    private companion object {
        val lock = Any()
    }
}
