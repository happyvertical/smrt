package com.happyvertical.smrt.androidhost

import android.content.Context
import java.io.IOException
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import okhttp3.Headers
import okhttp3.OkHttpClient
import okhttp3.Response
import okio.ByteString.Companion.encodeUtf8
import org.json.JSONArray
import org.json.JSONObject

internal interface PairedStore {
    fun read(id: String): String?
    fun write(id: String, value: String)
    fun remove(id: String)
}

private class ProtectedPairings(context: Context) : PairedStore {
    private val records = AndroidSecureStore(context, "smrt_native_pairings", "smrt_native_pairings_aes256_v1")
    override fun read(id: String) = records.read(id)
    override fun write(id: String, value: String) = records.write(id, value)
    override fun remove(id: String) = records.remove(id)
}

/** Only the installed client may request this transport. The desktop authenticates the person separately. */
internal class NativePaired(
    private val routes: Set<String>,
    private val store: PairedStore,
    private val client: (String) -> OkHttpClient = ::desktopClient,
) {
    constructor(context: Context, routes: Set<String>) : this(routes, ProtectedPairings(context))

    private val pending = ConcurrentHashMap<String, PairedExchange>()
    private val executor = ThreadPoolExecutor(2, 2, 15, TimeUnit.SECONDS, ArrayBlockingQueue(4))

    // Local revocation cannot wait behind network calls or compete for their queue.
    private val removals = ThreadPoolExecutor(1, 1, 15, TimeUnit.SECONDS, ArrayBlockingQueue(8))
    private val forgetting = ConcurrentHashMap.newKeySet<Pair<String, String>>()

    fun cancelAll() = pending.values.forEach { it.cancel() }

    fun close() {
        cancelAll()
        executor.shutdownNow()
        removals.shutdown() // Finish accepted deletions even if the document has gone away.
        pending.clear()
    }

    fun call(method: String, params: JSONObject, reply: DeviceReply) {
        if (routes.isEmpty() || executor.isShutdown) {
            reply.failure("unavailable", "Paired access is disabled.")
            return
        }
        if (method == "paired.forget") return forget(params, reply)
        val id = params.optString("requestId")
        if (!DevicePolicy.validId(id)) {
            reply.failure("desktop_invalid_request", "Invalid request ID.")
            return
        }
        if (method == "paired.cancel") {
            pending[id]?.cancel()
            reply.success(JSONObject())
            return
        }
        val exchange = PairedExchange(params.opt("pairingId") as? String, params.opt("pin") as? String, reply)
        if (pending.putIfAbsent(id, exchange) != null) {
            reply.failure("desktop_invalid_request", "Duplicate request ID.")
            return
        }
        try {
            executor.execute {
                try {
                    exchange.checkActive()
                    val pin = params.string("pin")
                    require(PIN.matches(pin))
                    val result = when (method) {
                        "paired.pair" -> pair(params, pin, exchange)
                        "paired.request" -> {
                            val pairingId = params.string("pairingId")
                            require(DevicePolicy.validId(pairingId))
                            if ((pairingId to pin) in forgetting) throw IOException("Pairing removal in progress")
                            val saved = stored(pairingId, pin)
                            if (saved == null) missingPairing()
                            else request(params, saved, pairingId, pin, exchange)
                        }
                        else -> throw IllegalArgumentException()
                    }
                    try {
                        exchange.checkActive()
                        reply.success(result)
                    } catch (error: Exception) {
                        // Cancellation may race the synchronous Keystore-backed commit.
                        if (method == "paired.pair") store.remove(result.string("pairingId"))
                        throw error
                    }
                } catch (_: IdentityMismatch) {
                    reply.failure("desktop_identity_mismatch", "Desktop identity changed.")
                } catch (_: IllegalArgumentException) {
                    reply.failure("desktop_invalid_request", "Invalid desktop request.")
                } catch (_: IOException) {
                    reply.failure("desktop_unavailable", "Desktop request could not finish.")
                } catch (_: Exception) {
                    reply.failure("desktop_request_failed", "Desktop request failed.")
                } finally {
                    pending.remove(id, exchange)
                }
            }
        } catch (_: RejectedExecutionException) {
            pending.remove(id, exchange)
            reply.failure("desktop_busy", "Too many desktop requests.")
        }
    }

    private fun stored(id: String, pin: String): JSONObject? {
        val saved = store.read(id)?.let(::JSONObject)
        if (saved != null && saved.string("pin") != pin) throw IdentityMismatch()
        return saved
    }

    private fun forget(params: JSONObject, reply: DeviceReply) {
        val id = params.opt("pairingId") as? String
        val pin = params.opt("pin") as? String
        if (id == null || !DevicePolicy.validId(id) || pin == null || !PIN.matches(pin)) {
            reply.failure("desktop_invalid_request", "Invalid desktop pairing.")
            return
        }
        val handle = id to pin
        if (!forgetting.add(handle)) {
            reply.failure("desktop_busy", "Pairing removal in progress.")
            return
        }
        // Cancel only this exact handle before a worker can dequeue another mutation.
        // Verify the saved pin again off the UI thread before deleting any credential.
        pending.values.filter { it.pairingId == id && it.pin == pin }.forEach { it.cancel() }
        try {
            removals.execute {
                try {
                    if (stored(id, pin) != null) store.remove(id)
                    reply.success(JSONObject())
                } catch (_: IdentityMismatch) {
                    reply.failure("desktop_identity_mismatch", "Desktop identity changed.")
                } catch (_: Exception) {
                    reply.failure("desktop_request_failed", "Pairing removal failed.")
                } finally {
                    forgetting.remove(handle)
                }
            }
        } catch (_: RejectedExecutionException) {
            forgetting.remove(handle)
            reply.failure("desktop_busy", "Too many pairing removals.")
        }
    }

    private fun revoke(id: String, current: PairedExchange) {
        store.remove(id)
        pending.values.filter { it !== current && it.pairingId == id }.forEach { it.cancel() }
    }

    private fun pair(params: JSONObject, pin: String, exchange: PairedExchange): JSONObject {
        val ticket = params.string("ticket")
        val name = params.string("deviceName")
        require(name.length in 1..128 && name.isNotBlank() && !name.any(Char::isISOControl))
        require(ticket.length <= 8192 && TICKET.matches(ticket))
        // The SDK checks the ticket shape and time. Bind its direct addresses
        // and key here too. Only the issuing desktop verifies and redeems it.
        val payload = Base64.getUrlDecoder().decode(ticket.substringAfter('.').substringBefore('.'))
        val claims = JSONObject(String(payload, Charsets.UTF_8))
        require(claims.string("pin") == pin && "smrt.lan.pair" in claims.string("scope").split(" "))
        val endpoints = params.strings("endpoints", 8)
        val issued = when (claims.opt("v")) {
            1 -> listOf(claims.string("ep"))
            2 -> claims.strings("ep", 8)
            else -> throw IllegalArgumentException()
        }
        require(issued.containsAll(endpoints))
        val addresses = endpoints.map(::desktopAddress)
        val body = JSONObject().put("ticket", ticket).put("deviceName", name).put("mode", "bundled")
        val response = exchange.request(
            client(pin), addresses, PAIR_PATH, "POST", Headers.headersOf("content-type", "application/json"),
            body.toString().toByteArray(),
        )
        val credential = response.use {
            if (it.code != 200) throw IOException()
            JSONObject(String(it.readBounded(16384), Charsets.UTF_8)).string("accessToken")
        }
        require(DEVICE_TOKEN.matches(credential))
        val id = UUID.randomUUID().toString()
        val value = JSONObject().put("pin", pin).put("endpoints", JSONArray(endpoints))
            .put("credential", credential).toString()
        exchange.checkActive()
        store.write(id, value)
        return JSONObject().put("pairingId", id)
    }

    private fun request(
        params: JSONObject, saved: JSONObject, id: String, pin: String, exchange: PairedExchange,
    ): JSONObject {
        val path = params.string("path")
        val route = path.substringBefore('?')
        require(path.length <= 4096 && path.all { it in '!'..'~' && it != '#' && it != '\\' })
        require(route in routes && route != PAIR_PATH && ROUTE.matches(route))
        val method = params.string("method")
        require(method in AuthRequestPolicy.ALLOWED_METHODS)
        val credential = saved.string("credential")
        require(DEVICE_TOKEN.matches(credential))
        val headers = Headers.Builder().add("x-smrt-mobile-device", "Bearer $credential")
        val supplied = requireNotNull(params.optJSONObject("headers"))
        for (key in supplied.keys()) {
            require(key in ALLOWED_HEADERS)
            val value = supplied.string(key)
            require(value.length <= AuthRequestPolicy.MAX_HEADER_VALUE_LENGTH && value.all { it in ' '..'~' })
            if (key == "authorization") {
                require(value.startsWith("Bearer ") && AuthPolicy.validBearerToken(value.removePrefix("Bearer ")))
            }
            headers.add(key, value)
        }
        val bytes = if (params.has("body")) {
            val encoded = params.string("body")
            require(encoded.length <= AuthRequestPolicy.MAX_BASE64_BODY_CHARS)
            Base64.getDecoder().decode(encoded).also { require(it.size <= AuthRequestPolicy.MAX_BODY_BYTES) }
        } else null
        val addresses = saved.strings("endpoints", 8).map(::desktopAddress)
        exchange.request(client(pin), addresses, path, method, headers.build(), bytes).use { response ->
            if (response.code in 300..399 && response.code != 304) throw IOException("Desktop redirect blocked")
            if (response.code == 401 && response.header(PAIRING_HEADER) == "none") {
                revoke(id, exchange)
                return missingPairing()
            }
            val output = JSONObject()
            for (name in listOf("content-type", "retry-after")) {
                response.header(name)?.let {
                    if (it.contains(credential)) throw IOException()
                    output.put(name, it)
                }
            }
            val body = response.readBounded(AuthRequestPolicy.MAX_BODY_BYTES, credential)
            return JSONObject().put("status", response.code).put("headers", output)
                .put("body", Base64.getEncoder().encodeToString(body))
        }
    }

    private class IdentityMismatch : Exception()

    private fun missingPairing() = JSONObject().put("status", 401)
        .put("headers", JSONObject().put(PAIRING_HEADER, "none")).put("body", "")

    private fun JSONObject.string(name: String) = requireNotNull(opt(name) as? String)

    private fun JSONObject.strings(name: String, limit: Int): List<String> {
        val array = requireNotNull(optJSONArray(name))
        require(array.length() in 1..limit)
        return List(array.length()) { requireNotNull(array.opt(it) as? String) }
    }

    private fun Response.readBounded(limit: Int, credential: String? = null): ByteArray {
        val source = body?.source() ?: return ByteArray(0)
        if (source.request(limit.toLong() + 1)) throw IOException("Desktop response too large")
        // Do not surface a reflected device header to the packaged client.
        if (credential != null && source.buffer.indexOf(credential.encodeUtf8()) >= 0) throw IOException()
        return source.readByteArray()
    }

    companion object {
        private const val PAIR_PATH = "/api/mobile/pair"
        private const val PAIRING_HEADER = "x-smrt-phone-pairing"
        private val PIN = Regex("[A-Za-z0-9_-]{43}")
        private val DEVICE_TOKEN = Regex("smrt_bundled_phone_[A-Za-z0-9_-]{43}")
        private val TICKET = Regex("""[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+""")
        private val ROUTE = Regex("/api/mobile(?:/[a-z0-9]+(?:-[a-z0-9]+)*)+")
        private val ALLOWED_HEADERS = setOf("accept", "authorization", "content-type", "idempotency-key")
    }
}
