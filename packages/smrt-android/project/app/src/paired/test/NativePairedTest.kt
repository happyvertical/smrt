package com.happyvertical.smrt.androidhost

import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import okhttp3.Headers
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class NativePairedTest {
    private val route = "/api/mobile/auth/password/sign-in"
    private val endpoint = "https://desktop.test:47110/"
    private val pin = AuthPolicy.nonce()
    private val device = "smrt_bundled_phone_" + AuthPolicy.nonce()
    private val records = ConcurrentHashMap<String, String>()
    private var onWrite = {}
    private var beforeRemove = {}
    private val store = object : PairedStore {
        override fun read(id: String) = records[id]
        override fun write(id: String, value: String) { records[id] = value; onWrite() }
        override fun remove(id: String) { beforeRemove(); records.remove(id) }
    }
    private val calls = java.util.Collections.synchronizedList(mutableListOf<Request>())
    private var status = 200
    private var headers = Headers.headersOf()
    private var body = JSONObject().put("accessToken", device).toString()
    private var beforeResponse = {}
    private val client = OkHttpClient.Builder().addInterceptor { chain ->
        calls.add(chain.request())
        beforeResponse()
        Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
            .code(status).message("Test").headers(headers).body(body.toResponseBody()).build()
    }.build()
    private val api = NativePaired(setOf(route), store) { client }

    @After fun close() = api.close()

    private class Reply : DeviceReply {
        val done = CountDownLatch(1)
        var result: JSONObject? = null
        var error: String? = null
        override fun success(result: Any?) { this.result = result as JSONObject; done.countDown() }
        override fun failure(code: String, message: String) { error = code; done.countDown() }
        fun await(expected: String? = null): JSONObject {
            assertTrue(done.await(5, TimeUnit.SECONDS))
            assertEquals(expected, error)
            return result ?: JSONObject()
        }
    }

    private fun call(method: String, params: JSONObject) = Reply().also { api.call("paired.$method", params, it) }
    private fun message() = JSONObject().put("requestId", UUID.randomUUID().toString()).put("pin", pin)
    private fun ticket(address: String = endpoint): JSONObject {
        val claims = JSONObject().put("v", 1).put("ep", address).put("pin", pin)
            .put("scope", "smrt.lan.pair")
        val payload = Base64.getUrlEncoder().withoutPadding().encodeToString(claims.toString().toByteArray())
        return message().put("ticket", "head.$payload.sig").put("deviceName", "phone")
            .put("endpoints", JSONArray(listOf(address)))
    }

    private fun pair(): String {
        val result = call("pair", ticket()).await()
        assertEquals(setOf("pairingId"), result.keys().asSequence().toSet())
        return result.getString("pairingId")
    }

    private fun request(id: String) = message().put("pairingId", id)
        .put("path", route).put("method", "GET").put("headers", JSONObject())

    @Test fun refusesReplacedTicketBindingsAndInvalidDirectOrigins() {
        for (bad in listOf(
            "http://desktop.test/", "https://user@desktop.test", "https://desktop.test/a/..",
            "https://desktop.test?#", "https://desktop.test/prefix", "https://desktop.test\\admin",
        )) call("pair", ticket(bad)).await("desktop_invalid_request")
        call("pair", ticket().put("pin", AuthPolicy.nonce())).await("desktop_invalid_request")
        call("pair", ticket().put("endpoints", JSONArray(listOf("https://other.test/")))).await("desktop_invalid_request")
        assertTrue(calls.isEmpty())
        body = JSONObject().put("accessToken", "smrt_phone_" + AuthPolicy.nonce()).toString()
        call("pair", ticket()).await("desktop_invalid_request")
        assertTrue(records.isEmpty())
    }

    @Test fun refusesCrossDesktopCredentialUseAndUnapprovedRequestsBeforeDialing() {
        val id = pair()
        for (method in listOf("request", "forget")) {
            call(method, request(id).put("pin", AuthPolicy.nonce())).await("desktop_identity_mismatch")
        }
        assertTrue(records.containsKey(id))
        for (path in listOf(
            "/api/mobile/pair", "/api/mobile/other", "/api/mobile/../admin", "$route#fragment",
            "$route\\admin", "$route?x=1\r\n", "//other.test$route", "$route%2fadmin",
        )) call("request", request(id).put("path", path)).await("desktop_invalid_request")
        for (header in listOf("x-smrt-mobile-device", "host", "origin", "cookie", "Authorization")) {
            call("request", request(id).put("headers", JSONObject().put(header, "override")))
                .await("desktop_invalid_request")
        }
        call("request", request(id).put("method", "CONNECT")).await("desktop_invalid_request")
        call("request", request(id).put("body", "QQ==")).await("desktop_invalid_request")
        val tooMany = ByteArray(AuthRequestPolicy.MAX_BODY_BYTES + 1)
        call("request", request(id).put("method", "POST").put("body", Base64.getEncoder().encodeToString(tooMany)))
            .await("desktop_invalid_request")
        assertEquals(1, calls.size)
    }

    @Test fun blocksRedirectsOversizedResponsesAndReflectedDeviceCredentials() {
        val id = pair()
        status = 307
        headers = Headers.headersOf("location", "https://other.test")
        call("request", request(id)).await("desktop_unavailable")
        assertEquals(2, calls.size)
        status = 200
        headers = Headers.headersOf("content-type", "text/plain")
        body = "Bearer $device"
        call("request", request(id)).await("desktop_unavailable")
        body = "ok"
        headers = Headers.headersOf("retry-after", device)
        call("request", request(id)).await("desktop_unavailable")
        headers = Headers.headersOf()
        body = "x".repeat(AuthRequestPolicy.MAX_BODY_BYTES + 1)
        call("request", request(id)).await("desktop_unavailable")
    }

    @Test fun preservesDeviceAfterAccountExpiryAndSeparatesRevocation() {
        val id = pair()
        status = 401
        body = "sign in"
        headers = Headers.headersOf("set-cookie", "private", "retry-after", "5")
        val session = "Bearer " + AuthPolicy.nonce()
        val result = call("request", request(id).put("headers", JSONObject().put("authorization", session))).await()
        assertEquals(401, result.getInt("status"))
        assertEquals(setOf("retry-after"), result.getJSONObject("headers").keys().asSequence().toSet())
        assertEquals(session, calls.last().header("authorization"))
        assertEquals("Bearer $device", calls.last().header("x-smrt-mobile-device"))
        assertTrue(records.containsKey(id))
        headers = Headers.headersOf("x-smrt-phone-pairing", "none")
        for (attempt in 1..2) {
            val missing = call("request", request(id)).await()
            assertEquals("none", missing.getJSONObject("headers").getString("x-smrt-phone-pairing"))
            assertTrue(records.isEmpty())
        }
        assertEquals(3, calls.size)
    }

    @Test fun cancellationDuringCommitDiscardsUndeliveredCredential() {
        val pair = ticket()
        onWrite = { call("cancel", pair).await(); Unit }
        call("pair", pair).await("desktop_unavailable")
        assertTrue(records.isEmpty())
    }

    @Test fun forgetPreemptsQueuedWritesWhenEveryNetworkSlotIsFull() {
        val id = pair()
        val started = CountDownLatch(2)
        val resume = CountDownLatch(1)
        beforeResponse = { started.countDown(); resume.await(15, TimeUnit.SECONDS); Unit }
        body = "ok"
        val running = List(2) { call("request", request(id)) }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        val writes = List(4) { call("request", request(id).put("method", "POST")) }
        try {
            call("request", request(id)).await("desktop_busy")
            call("forget", request(id).put("pin", AuthPolicy.nonce())).await("desktop_identity_mismatch")
            assertTrue(records.containsKey(id))
            call("forget", request(id)).await()
            assertTrue(records.isEmpty())
        } finally {
            resume.countDown()
        }
        for (reply in running + writes) reply.await("desktop_unavailable")
        assertEquals(3, calls.size) // pairing and two already running reads, no queued writes
    }

    @Test fun blocksNewRequestsWhileTheCredentialIsBeingDeleted() {
        val id = pair()
        val started = CountDownLatch(1)
        val resume = CountDownLatch(1)
        beforeRemove = { started.countDown(); resume.await(15, TimeUnit.SECONDS); Unit }
        val removal = call("forget", request(id))
        try {
            assertTrue(started.await(5, TimeUnit.SECONDS))
            call("request", request(id).put("method", "POST")).await("desktop_unavailable")
            assertEquals(1, calls.size)
        } finally {
            resume.countDown()
        }
        removal.await()
        assertTrue(records.isEmpty())
    }

    @Test fun forgetCancelsOpenExchangeAndRemovesOnlyThatPairing() {
        val id = pair()
        val surviving = pair()
        val started = CountDownLatch(1)
        val resume = CountDownLatch(1)
        beforeResponse = { started.countDown(); resume.await(5, TimeUnit.SECONDS); Unit }
        body = "ok"
        val reply = call("request", request(id))
        assertTrue(started.await(5, TimeUnit.SECONDS))
        try {
            call("forget", request(id)).await()
            assertEquals(setOf(surviving), records.keys)
        } finally {
            resume.countDown()
        }
        reply.await("desktop_unavailable")
    }
}
