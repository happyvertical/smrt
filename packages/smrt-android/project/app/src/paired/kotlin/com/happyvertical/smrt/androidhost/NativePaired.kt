package com.happyvertical.smrt.androidhost

import android.content.Context
import java.io.IOException
import java.util.Base64
import java.util.UUID
import okhttp3.Headers
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject

internal typealias PairedStore = ApiStore

/** Only the installed client may request this transport. The desktop authenticates the person separately. */
internal class NativePaired(
    routes: Set<String>,
    private val store: PairedStore,
    private val client: (String) -> OkHttpClient = ::desktopClient,
) : MobileApi("paired", "desktop", routes) {
    constructor(context: Context, routes: Set<String>) :
        this(routes, ProtectedApiStore(context, "smrt_native_pairings"))

    override fun handle(params: JSONObject) =
        ApiHandle(params.apiString("pairingId"), params.apiString("pin").also { require(PIN.matches(it)) })

    override fun perform(method: String, params: JSONObject, exchange: ApiExchange): JSONObject {
        val pin = params.apiString("pin")
        require(PIN.matches(pin))
        return when (method) {
            "paired.pair" -> pair(params, pin, exchange)
            "paired.request" -> {
                val handle = checkNotNull(exchange.handle)
                val saved = stored(handle)
                if (saved == null) missingPairing() else request(params, saved, handle, exchange)
            }
            else -> throw IllegalArgumentException()
        }
    }

    private fun stored(handle: ApiHandle): JSONObject? {
        val saved = store.read(handle.id)?.let(::JSONObject)
        if (saved != null && saved.apiString("pin") != handle.target) throw IdentityMismatch()
        return saved
    }

    override fun remove(handle: ApiHandle) {
        if (stored(handle) != null) store.remove(handle.id)
    }

    private fun pair(params: JSONObject, pin: String, exchange: ApiExchange): JSONObject {
        val ticket = params.apiString("ticket")
        val name = params.apiString("deviceName")
        require(name.length in 1..128 && name.isNotBlank() && !name.any(Char::isISOControl))
        require(ticket.length <= 8192 && TICKET.matches(ticket))
        // The SDK checks the ticket shape and time. Bind its direct addresses
        // and key here too. Only the issuing desktop verifies and redeems it.
        val payload = Base64.getUrlDecoder().decode(ticket.substringAfter('.').substringBefore('.'))
        val claims = JSONObject(String(payload, Charsets.UTF_8))
        require(claims.apiString("pin") == pin && "smrt.lan.pair" in claims.apiString("scope").split(" "))
        val endpoints = params.strings("endpoints", 8)
        val issued = when (claims.opt("v")) {
            1 -> listOf(claims.apiString("ep"))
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
            JSONObject(String(it.readBounded(16384), Charsets.UTF_8)).apiString("accessToken")
        }
        require(DEVICE_TOKEN.matches(credential))
        val id = UUID.randomUUID().toString()
        val value = JSONObject().put("pin", pin).put("endpoints", JSONArray(endpoints))
            .put("credential", credential).toString()
        exchange.checkActive()
        store.write(id, value)
        exchange.created = ApiHandle(id, pin)
        return JSONObject().put("pairingId", id)
    }

    private fun request(
        params: JSONObject, saved: JSONObject, handle: ApiHandle, exchange: ApiExchange,
    ): JSONObject {
        val request = apiRequest(params, routes)
        val credential = saved.apiString("credential")
        require(DEVICE_TOKEN.matches(credential))
        val headers = request.headers.newBuilder().add("x-smrt-mobile-device", "Bearer $credential").build()
        val addresses = saved.strings("endpoints", 8).map(::desktopAddress)
        exchange.request(client(handle.target), addresses, request.path, request.method, headers, request.bytes).use { response ->
            if (response.code in 300..399 && response.code != 304) throw IOException("Desktop redirect blocked")
            if (response.code == 401 && response.header(PAIRING_HEADER) == "none") {
                store.remove(handle.id)
                cancel(handle, exchange)
                return missingPairing()
            }
            return response.apiResult(credential)
        }
    }

    private fun missingPairing() = JSONObject().put("status", 401)
        .put("headers", JSONObject().put(PAIRING_HEADER, "none")).put("body", "")

    private fun JSONObject.strings(name: String, limit: Int): List<String> {
        val array = requireNotNull(optJSONArray(name))
        require(array.length() in 1..limit)
        return List(array.length()) { requireNotNull(array.opt(it) as? String) }
    }

    companion object {
        private const val PAIRING_HEADER = "x-smrt-phone-pairing"
        private val PIN = Regex("[A-Za-z0-9_-]{43}")
        private val DEVICE_TOKEN = Regex("smrt_bundled_phone_[A-Za-z0-9_-]{43}")
        private val TICKET = Regex("""[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+""")
    }
}
