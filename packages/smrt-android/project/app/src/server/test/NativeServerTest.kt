package com.happyvertical.smrt.androidhost

import java.io.IOException
import java.util.Base64
import java.util.Collections
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import okhttp3.Headers
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class NativeServerTest {
    private val origin = "https://api.example.test:4488"
    private val metadata = "/api/mobile/connection"
    private val route = "/api/mobile/notes"
    private val config = JSONObject().put("product", "notebook").put("apiVersion", 1)
        .put("requiredCapabilities", JSONArray(listOf("notes"))).put("routes", JSONArray(listOf(route)))
    private val records = ConcurrentHashMap<String, String>()
    private val store = object : ApiStore {
        override fun read(id: String) = records[id]
        override fun write(id: String, value: String) { records[id] = value }
        override fun remove(id: String) { records.remove(id) }
    }

    private fun descriptor() = JSONObject().put("serverId", "installation")
        .put("product", "notebook").put("apiVersion", 1).put("capabilities", JSONArray(listOf("notes")))
    private var document = descriptor().toString().toByteArray()
    private var media = "application/json; charset=utf-8"
    private var discoveryStatus = 200
    private var status = 200
    private var payload = "result"
    private var intercept: (Request) -> Unit = {}
    private val calls = Collections.synchronizedList(mutableListOf<Request>())
    private val client = serverClient().newBuilder().addInterceptor { chain ->
        val request = chain.request()
        calls.add(request)
        intercept(request)
        val discovery = request.url.encodedPath == metadata
        val headers = Headers.headersOf(
            "content-type", if (discovery) media else "application/octet-stream",
            "set-cookie", "private", "location", "https://other.test/",
        )
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
            .code(if (discovery) discoveryStatus else status)
            .message("Test").headers(headers)
            .body((if (discovery) document else payload.toByteArray()).toResponseBody()).build()
    }.build()
    private var api = NativeServer(config, store, client)

    @After fun close() = api.close()

    private class Reply : DeviceReply {
        private val done = CountDownLatch(1)
        private var result: JSONObject? = null
        private var error: String? = null
        override fun success(result: Any?) { this.result = result as JSONObject; done.countDown() }
        override fun failure(code: String, message: String) { error = code; done.countDown() }
        fun await(expected: String? = null): JSONObject {
            assertTrue(done.await(5, TimeUnit.SECONDS))
            assertEquals(expected, error)
            return result ?: JSONObject()
        }
    }

    private fun call(method: String, params: JSONObject) = Reply().also { api.call("server.$method", params, it) }
    private fun message(site: String = origin) = JSONObject().put("requestId", UUID.randomUUID().toString())
        .put("origin", site).put("installation", "installation")
    private fun confirm(site: String = origin) = call("confirm", message(site)).await().getString("serverId")
    private fun request(id: String, site: String = origin) = message(site).put("serverId", id)
        .put("path", route).put("method", "POST").put("headers", JSONObject())

    @Test fun discoveryOnlyFetchesFreshPublicMetadataAtCanonicalOrigins() {
        for (site in listOf("http://api.test", "https://api.test/", "https://User@api.test", "https://api.test:443",
            "https://api.test?query", "https://api.test/a/..", "https://api.test#x", ClientPolicy.ORIGIN,
            "https://UPPER.test", "https://api.test.", "https://api.test:0", "https://test\\bad")) {
            call("discover", message(site)).await("server_invalid_request")
        }
        assertTrue(calls.isEmpty())
        document = descriptor().put("extra", "untrusted").toString().toByteArray()
        val user = "Bearer " + AuthPolicy.nonce()
        val found = call("discover", message().put("headers", JSONObject().put("authorization", user))).await()
        assertEquals("installation", found.getString("serverId"))
        assertFalse(found.has("extra"))
        assertTrue(records.isEmpty())
        val sent = calls.single()
        assertEquals(origin + metadata, sent.url.toString())
        assertEquals("GET", sent.method)
        assertNull(sent.body)
        assertEquals("no-store", sent.header("Cache-Control"))
        assertNull(sent.header("authorization"))
        assertNull(sent.header("cookie"))
        assertEquals(ClientPolicy.ORIGIN, sent.header("origin"))
        assertFalse(client.followRedirects)
        assertFalse(client.followSslRedirects)
        assertFalse(client.retryOnConnectionFailure)
    }

    @Test fun confirmationRequiresMatchingDescriptorAndBuildRequirements() {
        for (bad in listOf(
            descriptor().put("apiVersion", "1"), descriptor().put("apiVersion", 2),
            descriptor().put("serverId", "changed"), descriptor().put("serverId", "line\nbreak"),
            descriptor().put("product", "other"), descriptor().put("capabilities", JSONArray()),
            descriptor().put("capabilities", JSONArray(listOf("notes", false))),
        )) {
            document = bad.toString().toByteArray()
            call("confirm", message()).await("server_identity_mismatch")
        }
        document = (descriptor().toString() + " trailing").toByteArray()
        call("discover", message()).await("server_identity_mismatch")
        document = ByteArray(65_537)
        call("discover", message()).await("server_unavailable")
        document = byteArrayOf(0xff.toByte())
        call("discover", message()).await("server_unavailable")
        document = descriptor().toString().toByteArray()
        media = "text/plain"
        call("discover", message()).await("server_unavailable")
        media = "application/json"
        discoveryStatus = 307
        call("confirm", message()).await("server_unavailable")
        assertTrue(records.isEmpty())
    }

    @Test fun restoredServerGetsOnlyItsOwnAppBearerAfterFreshAdmission() {
        val first = confirm()
        val otherOrigin = "https://second.test"
        val second = confirm(otherOrigin)
        api.close()
        api = NativeServer(config, store, client)
        calls.clear()
        val user = "Bearer " + AuthPolicy.nonce()
        val operation = request(first).put("headers", JSONObject().put("authorization", user).put("idempotency-key", "1"))
        val answer = call("request", operation).await()
        assertEquals(listOf(origin + metadata, origin + route), calls.map { it.url.toString() })
        assertNull(calls.first().header("authorization"))
        assertEquals(user, calls.last().header("authorization"))
        assertEquals("1", calls.last().header("idempotency-key"))
        assertEquals("result", String(Base64.getDecoder().decode(answer.getString("body"))))
        assertEquals(setOf("content-type"), answer.getJSONObject("headers").keys().asSequence().toSet())
        call("request", request(first, otherOrigin)).await("server_identity_mismatch")
        call("request", request(first).put("installation", "different")).await("server_identity_mismatch")
        assertEquals(2, calls.size)
        status = 401
        assertEquals(401, call("request", request(second, otherOrigin)).await().getInt("status"))
        assertNull(calls.last().header("authorization"))
        assertTrue(records.values.none { it.contains(user) })
        assertEquals(2, records.size)
    }

    @Test fun replacedServerNeverGetsOldCredentialsEvenWhenItsOldIdReturns() {
        val first = confirm()
        val bearer = "Bearer " + AuthPolicy.nonce()
        val operation = request(first).put("headers", JSONObject().put("authorization", bearer))
        document = descriptor().put("serverId", "replacement").toString().toByteArray()
        call("request", operation).await("server_identity_mismatch")
        assertTrue(records.isEmpty())
        document = descriptor().toString().toByteArray()
        val second = confirm()
        call("request", request(first)).await("server_identity_mismatch")
        call("forget", request(first)).await("server_identity_mismatch")
        assertTrue(calls.all { it.header("authorization") == null && it.url.encodedPath == metadata })
        assertEquals(200, call("request", request(second)).await().getInt("status"))
    }

    @Test fun incompatibleOrMalformedDescriptorsInvalidateExistingApproval() {
        val valid = descriptor().toString().toByteArray()
        for (bad in listOf(
            descriptor().put("capabilities", JSONArray()).toString(),
            descriptor().put("apiVersion", 2).toString(),
            descriptor().put("product", "unrelated").toString(),
            "[".repeat(16_000) + "]".repeat(16_000),
            descriptor().toString() + "\u0000garbage",
        )) {
            val id = confirm()
            document = bad.toByteArray()
            call("request", request(id)).await("server_identity_mismatch")
            assertTrue(records.isEmpty())
            document = valid
            call("request", request(id)).await("server_identity_mismatch")
        }
        assertTrue(calls.all { it.url.encodedPath == metadata })
    }

    @Test fun respectsLongConfiguredRoutesIndependentlyOfShortIdentifierLimits() {
        val longPath = "/api/mobile/" + "a".repeat(500)
        api.close()
        api = NativeServer(config.put("routes", JSONArray(listOf(longPath))), store, client)
        call("request", request(confirm()).put("path", longPath)).await()
        assertEquals(longPath, calls.last().url.encodedPath)
    }

    @Test fun blocksUnapprovedRequestsBeforeDiscoveryAndRejectsRedirects() {
        val id = confirm()
        for (path in listOf(metadata, "/api/mobile/pair", "/api/mobile/other", "//example.test$route",
            "/api/mobile/../admin", "$route#fragment", "$route\\admin", "$route%2fadmin")) {
            call("request", request(id).put("path", path)).await("server_invalid_request")
        }
        for (key in listOf("cookie", "host", "origin", "Authorization", "x-smrt-mobile-device")) {
            call("request", request(id).put("headers", JSONObject().put(key, "override"))).await("server_invalid_request")
        }
        assertEquals(1, calls.size)
        status = 307
        call("request", request(id)).await("server_unavailable")
        assertEquals(3, calls.size)
        status = 200
        payload = "x".repeat(AuthRequestPolicy.MAX_BODY_BYTES + 1)
        call("request", request(id)).await("server_unavailable")
    }

    @Test fun offlineFailureKeepsTheOriginalHandleAndDoesNotSendTheWrite() {
        val id = confirm()
        intercept = { throw IOException() }
        call("request", request(id)).await("server_unavailable")
        assertEquals(1, records.size)
        assertTrue(calls.all { it.url.encodedPath == metadata })
        intercept = {}
        assertEquals(200, call("request", request(id)).await().getInt("status"))
        assertEquals(1, calls.count { it.method == "POST" })
    }

    @Test fun cancellingOrForgettingDuringDiscoveryFencesThePendingWrite() {
        for (action in listOf("cancel", "forget")) {
            val id = confirm()
            val operation = request(id)
            val started = CountDownLatch(1)
            val resume = CountDownLatch(1)
            intercept = { started.countDown(); resume.await(10, TimeUnit.SECONDS) }
            val pending = call("request", operation)
            assertTrue(started.await(5, TimeUnit.SECONDS))
            try {
                call(action, operation).await()
            } finally {
                resume.countDown()
                intercept = {}
            }
            pending.await("server_unavailable")
            assertTrue(calls.all { it.url.encodedPath == metadata })
            if (action == "forget") assertTrue(records.isEmpty())
        }
    }
}
