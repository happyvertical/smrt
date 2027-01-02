package com.happyvertical.smrt.androidhost

import com.sun.net.httpserver.HttpServer
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.ProtocolException
import java.net.URI
import java.util.Base64
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AuthRequestPolicyTest {
    private val origin = "https://api.example.com"
    private val secretToken = "test-secret-bearer-value-12345"

    private fun parse(vararg pairs: Pair<String, Any?>, allowedOrigin: String = origin): AuthRequestPolicy.PreparedRequest {
        val params = JSONObject()
        for ((key, value) in pairs) {
            params.put(key, value ?: JSONObject.NULL)
        }
        return AuthRequestPolicy.parse(params, allowedOrigin)
    }

    private fun assertFails(code: String, block: () -> Unit) {
        try {
            block()
            fail("Expected AuthRequestException($code)")
        } catch (error: AuthRequestException) {
            assertEquals(code, error.code)
        }
    }

    @Test fun validatesAllowedOriginStrictly() {
        assertEquals(origin, AuthRequestPolicy.allowedOrigin("https://api.example.com/"))
        assertEquals(origin, AuthRequestPolicy.allowedOrigin("https://api.example.com:443/home"))
        assertEquals("https://api.example.com:8443", AuthRequestPolicy.allowedOrigin("https://api.example.com:8443/"))
        for (invalid in listOf("", "http://api.example.com/", "https://user@api.example.com/", ClientPolicy.ORIGIN, "bad")) {
            assertNull(invalid, AuthRequestPolicy.allowedOrigin(invalid))
        }
    }

    @Test fun validatesUrlsAndRejectsCrossOriginTraversalAndInjection() {
        assertEquals("$origin/v1/items?page=2", parse("url" to "/v1/items?page=2").url)
        assertEquals("$origin/v1/items", parse("url" to "$origin/v1/items").url)
        assertEquals("$origin:443/v1/items", parse("url" to "$origin:443/v1/items").url)
        assertEquals(
            "https://api.example.com:8443/v1/items",
            parse("url" to "/v1/items", allowedOrigin = "https://api.example.com:8443").url,
        )
        for (bad in listOf(
            "",
            "//other.example/path",
            "http://api.example.com/v1/items",
            "https://other.example.com/v1/items",
            "https://api.example.com:8443/v1/items",
            "https://user:pass@api.example.com/v1/items",
            "https://api.example.com@evil.example/v1/items",
            "https://api.example.com:/v1/items",
            "https://api.example.com/v1/items#frag",
            "/v1/items#frag",
            "/v1/../secret",
            "/v1/./items",
            "/v1/%2e%2e/secret",
            "/v1/%2E/items",
            "/v1/a%2fb",
            "/v1/a%5cb",
            "/v1/a\\b",
            "/v1/a%00b",
            "/v1/a\r\nb",
            "/v1/a b",
            "/${"a".repeat(AuthRequestPolicy.MAX_URL_LENGTH)}",
        )) {
            assertFails("invalid_params") { parse("url" to bad) }
        }
    }

    @Test fun validatesMethodsHeadersBodiesAndExpectedOwner() {
        assertEquals("GET", parse("url" to "/ok").method)
        assertEquals("PATCH", parse("url" to "/ok", "method" to "patch", "body" to "{}").method)
        for (method in listOf("TRACE", "CONNECT", "OPTIONS", "GET ")) {
            assertFails("invalid_params") { parse("url" to "/ok", "method" to method) }
        }
        assertFails("invalid_params") { parse("url" to "/ok", "method" to "GET", "body" to "") }
        assertFails("invalid_params") { parse("url" to "/ok", "method" to "HEAD", "bodyBase64" to "") }
        assertFails("invalid_params") { parse("url" to "/ok", "unknown" to true) }

        for (forbidden in AuthRequestPolicy.FORBIDDEN_HEADERS) {
            val mixed = forbidden.replaceFirstChar { it.uppercase() }
            assertFails("invalid_params") {
                parse("url" to "/ok", "headers" to JSONObject().put(mixed, "value"))
            }
        }
        assertFails("invalid_params") {
            parse("url" to "/ok", "headers" to JSONObject().put("X-Test", "a\r\nX-Inject: b"))
        }
        assertFails("invalid_params") {
            parse("url" to "/ok", "headers" to JSONObject().put("X-Test", "a\u0000b"))
        }
        assertFails("invalid_params") {
            parse("url" to "/ok", "headers" to JSONObject().put("Bad Header", "x"))
        }
        assertFails("invalid_params") {
            parse("url" to "/ok", "headers" to JSONObject().put("X-Test", "a").put("x-test", "b"))
        }
        assertFails("invalid_params") {
            parse("url" to "/ok", "headers" to JSONObject().put("X-Num", 123))
        }
        assertFails("invalid_params") {
            parse("url" to "/ok", "headers" to JSONObject().put("X-Long", "x".repeat(AuthRequestPolicy.MAX_HEADER_VALUE_LENGTH + 1)))
        }
        val tooMany = JSONObject()
        for (i in 0..AuthRequestPolicy.MAX_HEADER_COUNT) tooMany.put("X-H-$i", "v")
        assertFails("payload_too_large") { parse("url" to "/ok", "headers" to tooMany) }

        assertFails("invalid_params") {
            parse("url" to "/ok", "method" to "POST", "body" to "a", "bodyBase64" to "YQ==")
        }
        assertFails("invalid_params") {
            parse("url" to "/ok", "method" to "POST", "bodyBase64" to "not*base64!")
        }
        assertFails("payload_too_large") {
            parse("url" to "/ok", "method" to "POST", "body" to "a".repeat(AuthRequestPolicy.MAX_BODY_BYTES + 1))
        }
        val oversizedBytes = ByteArray(AuthRequestPolicy.MAX_BODY_BYTES + 1)
        assertFails("payload_too_large") {
            parse("url" to "/ok", "method" to "POST", "bodyBase64" to Base64.getEncoder().encodeToString(oversizedBytes))
        }
        val exactBytes = ByteArray(AuthRequestPolicy.MAX_BODY_BYTES) { 7 }
        assertEquals(
            AuthRequestPolicy.MAX_BODY_BYTES,
            parse("url" to "/ok", "method" to "POST", "bodyBase64" to Base64.getEncoder().encodeToString(exactBytes)).body!!.size,
        )

        assertEquals("owner_1:tenant.2", parse("url" to "/ok", "expectedOwner" to "owner_1:tenant.2").expectedOwner)
        for (badOwner in listOf("", "   ", "has space", "a\nb", "x".repeat(257))) {
            assertFails("invalid_params") { parse("url" to "/ok", "expectedOwner" to badOwner) }
        }
    }

    @Test fun executesAgainstLoopbackWithBearerOriginHeaderStrippingAndNoRedirects() {
        val redirectHits = AtomicInteger(0)
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val port = server.address.port
        var observedAuth: String? = null
        var observedOrigin: String? = null
        var observedAccept: String? = null
        var observedBody: String? = null

        server.createContext("/echo") { exchange ->
            observedAuth = exchange.requestHeaders.getFirst("Authorization")
            observedOrigin = exchange.requestHeaders.getFirst("Origin")
            observedAccept = exchange.requestHeaders.getFirst("Accept")
            observedBody = exchange.requestBody.readBytes().toString(Charsets.UTF_8)
            exchange.responseHeaders.add("Content-Type", "application/json; charset=utf-8")
            exchange.responseHeaders.add("Set-Cookie", "sid=secret")
            exchange.responseHeaders.add("Set-Cookie2", "sid2=secret2")
            exchange.responseHeaders.add("X-Multi", "one")
            exchange.responseHeaders.add("X-Multi", "two")
            val payload = """{"ok":true}""".toByteArray(Charsets.UTF_8)
            exchange.sendResponseHeaders(200, payload.size.toLong())
            exchange.responseBody.use { it.write(payload) }
        }
        server.createContext("/binary") { exchange ->
            val bytes = byteArrayOf(0x00, 0x01, 0x7f, 0xfe.toByte(), 0xff.toByte())
            exchange.responseHeaders.add("Content-Type", "application/octet-stream")
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.createContext("/empty") { exchange ->
            exchange.sendResponseHeaders(204, -1)
            exchange.close()
        }
        server.createContext("/error") { exchange ->
            val payload = """{"error":"denied"}""".toByteArray(Charsets.UTF_8)
            exchange.responseHeaders.add("Content-Type", "application/json")
            exchange.sendResponseHeaders(401, payload.size.toLong())
            exchange.responseBody.use { it.write(payload) }
        }
        server.createContext("/redirect") { exchange ->
            exchange.responseHeaders.add("Location", "http://127.0.0.1:$port/target")
            exchange.sendResponseHeaders(302, -1)
            exchange.close()
        }
        server.createContext("/target") { exchange ->
            redirectHits.incrementAndGet()
            exchange.sendResponseHeaders(200, 0)
            exchange.close()
        }
        server.createContext("/oversized-declared") { exchange ->
            val size = AuthRequestPolicy.MAX_BODY_BYTES + 1
            exchange.sendResponseHeaders(200, size.toLong())
            exchange.responseBody.use {
                val chunk = ByteArray(16 * 1024)
                var remaining = size
                while (remaining > 0) {
                    val toWrite = minOf(chunk.size, remaining)
                    it.write(chunk, 0, toWrite)
                    remaining -= toWrite
                }
            }
        }
        server.createContext("/oversized-chunked") { exchange ->
            exchange.sendResponseHeaders(200, 0)
            exchange.responseBody.use {
                val chunk = ByteArray(64 * 1024)
                repeat((AuthRequestPolicy.MAX_BODY_BYTES / chunk.size) + 1) { _ ->
                    it.write(chunk)
                }
            }
        }
        server.start()
        try {
            val loopback: (String) -> HttpURLConnection = { url ->
                val target = url.replace(origin, "http://127.0.0.1:$port")
                URI(target).toURL().openConnection() as HttpURLConnection
            }

            val echo = AuthRequestPolicy.execute(
                parse(
                    "url" to "/echo",
                    "method" to "POST",
                    "headers" to JSONObject().put("Content-Type", "application/json").put("X-App", "yes"),
                    "body" to """{"hello":"world"}""",
                ),
                secretToken,
                loopback,
            )
            assertEquals("Bearer $secretToken", observedAuth)
            assertEquals(ClientPolicy.ORIGIN, observedOrigin)
            assertEquals("*/*", observedAccept)
            assertEquals("""{"hello":"world"}""", observedBody)
            assertEquals(200, echo.getInt("status"))
            assertEquals("""{"ok":true}""", echo.getString("body"))
            assertEquals(
                Base64.getEncoder().encodeToString("""{"ok":true}""".toByteArray()),
                echo.getString("bodyBase64"),
            )
            val headers = echo.getJSONObject("headers")
            assertFalse(headers.has("set-cookie"))
            assertFalse(headers.has("set-cookie2"))
            assertEquals("one, two", headers.getString("x-multi"))
            assertFalse(echo.toString().contains(secretToken))

            val binary = AuthRequestPolicy.execute(parse("url" to "/binary"), secretToken, loopback)
            assertTrue(binary.isNull("body"))
            assertArrayEquals(
                byteArrayOf(0x00, 0x01, 0x7f, 0xfe.toByte(), 0xff.toByte()),
                Base64.getDecoder().decode(binary.getString("bodyBase64")),
            )

            val empty = AuthRequestPolicy.execute(parse("url" to "/empty"), secretToken, loopback)
            assertEquals(204, empty.getInt("status"))
            assertEquals("", empty.getString("body"))
            assertEquals("", empty.getString("bodyBase64"))

            val denied = AuthRequestPolicy.execute(parse("url" to "/error"), secretToken, loopback)
            assertEquals(401, denied.getInt("status"))
            assertEquals("""{"error":"denied"}""", denied.getString("body"))
            assertFalse(denied.toString().contains(secretToken))

            assertFails("redirect_blocked") {
                AuthRequestPolicy.execute(parse("url" to "/redirect"), secretToken, loopback)
            }
            assertEquals(0, redirectHits.get())

            assertFails("payload_too_large") {
                AuthRequestPolicy.execute(parse("url" to "/oversized-declared"), secretToken, loopback)
            }
            assertFails("payload_too_large") {
                AuthRequestPolicy.execute(parse("url" to "/oversized-chunked"), secretToken, loopback)
            }
        } finally {
            server.stop(0)
        }
    }

    @Test fun enforcesFollowRedirectsOffHandlesPatchProtocolExceptionAndHidesIoErrorDetails() {
        var followRedirectsValue: Boolean? = null
        var useCachesValue: Boolean? = null
        var recordedMethod: String? = null
        val patchRejectedConnection = object : HttpURLConnection(URI("$origin/item").toURL()) {
            override fun setRequestMethod(method: String) {
                recordedMethod = method
                throw ProtocolException("Invalid HTTP method: $method")
            }
            override fun connect() {}
            override fun disconnect() {}
            override fun usingProxy() = false
        }
        assertFails("unsupported") {
            AuthRequestPolicy.execute(parse("url" to "/item", "method" to "PATCH", "body" to "{}"), secretToken) {
                patchRejectedConnection.also {
                    followRedirectsValue = null
                    useCachesValue = null
                }
            }
        }
        assertEquals("PATCH", recordedMethod)

        val recordedHeaders = linkedMapOf<String, String>()
        val stubConnection = object : HttpURLConnection(URI("$origin/item").toURL()) {
            override fun setRequestProperty(key: String, value: String) {
                recordedHeaders[key] = value
            }
            override fun connect() {}
            override fun disconnect() {}
            override fun usingProxy() = false
            override fun getOutputStream(): OutputStream = ByteArrayOutputStream()
            override fun getResponseCode(): Int {
                followRedirectsValue = instanceFollowRedirects
                useCachesValue = useCaches
                throw IOException("sensitive internal detail $secretToken")
            }
            override fun getInputStream(): InputStream = ByteArrayInputStream(ByteArray(0))
        }
        try {
            AuthRequestPolicy.execute(parse("url" to "/item"), secretToken) { stubConnection }
            fail("Expected network_error")
        } catch (error: AuthRequestException) {
            assertEquals("network_error", error.code)
            assertFalse(error.message.contains(secretToken))
            assertFalse(error.message.contains("sensitive"))
        }
        assertEquals(false, followRedirectsValue)
        assertEquals(false, useCachesValue)
        assertEquals("Bearer $secretToken", recordedHeaders["Authorization"])
        assertEquals(ClientPolicy.ORIGIN, recordedHeaders["Origin"])
        assertEquals("*/*", recordedHeaders["Accept"])
    }

    @Test fun extractsRequestIdFromOversizedRequestPrefixOnly() {
        val id = "0123456789abcdef:42"
        val oversizedAuth = """{"id":"$id","method":"auth.request","params":{"url":"/x","body":"${"a".repeat(1000)}"}}"""
        assertEquals(id, AuthRequestPolicy.oversizedRequestId(oversizedAuth))
        for (method in listOf("paired.request", "server.request")) {
            assertEquals(id, AuthRequestPolicy.oversizedRequestId(oversizedAuth.replace("auth.request", method)))
        }
        val oversizedOther = """{"id":"$id","method":"files.pick","params":{}}"""
        assertNull(AuthRequestPolicy.oversizedRequestId(oversizedOther))
        val nestedSpoof = """{"id":"$id","method":"files.pick","params":{"method":"auth.request"}}"""
        assertNull(AuthRequestPolicy.oversizedRequestId(nestedSpoof))
        assertNull(AuthRequestPolicy.oversizedRequestId("""{"params":{}}"""))
    }
}
