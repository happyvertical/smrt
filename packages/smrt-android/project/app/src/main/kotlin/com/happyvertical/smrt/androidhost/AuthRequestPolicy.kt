package com.happyvertical.smrt.androidhost

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.ProtocolException
import java.net.URI
import java.net.URLDecoder
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.util.Base64
import java.util.Locale
import org.json.JSONObject

internal class AuthRequestException(
    val code: String,
    override val message: String,
) : Exception(message)

/** Strict policy and wire execution for native bearer-authenticated HTTPS API requests. */
internal object AuthRequestPolicy {
    const val MAX_BODY_BYTES = 4 * 1024 * 1024
    const val MAX_BASE64_BODY_CHARS = ((MAX_BODY_BYTES + 2) / 3) * 4
    const val MAX_URL_LENGTH = 8_192
    const val MAX_HEADER_COUNT = 64
    const val MAX_HEADER_NAME_LENGTH = 128
    const val MAX_HEADER_VALUE_LENGTH = 4_096
    const val MAX_TOTAL_HEADER_BYTES = 32 * 1024
    const val MAX_RESPONSE_HEADERS = 128
    const val MAX_MESSAGE_CHARS = 16_384
    const val MAX_AUTH_REQUEST_MESSAGE_CHARS = 8 * 1024 * 1024
    private val OVERSIZED_ID_THEN_METHOD =
        Regex("""^\s*\{\s*"id"\s*:\s*"([^"\\\u0000-\u001f]{1,128})"\s*,\s*"method"\s*:\s*"(?:auth|paired|server)\.request"\s*[,}]""")
    private val OVERSIZED_METHOD_THEN_ID =
        Regex("""^\s*\{\s*"method"\s*:\s*"(?:auth|paired|server)\.request"\s*,\s*"id"\s*:\s*"([^"\\\u0000-\u001f]{1,128})"\s*[,}]""")

    /** Extracts the request id from an oversized API request envelope prefix without parsing the full payload. */
    fun oversizedRequestId(raw: String): String? {
        val prefix = raw.take(512)
        return (OVERSIZED_ID_THEN_METHOD.find(prefix) ?: OVERSIZED_METHOD_THEN_ID.find(prefix))
            ?.groupValues?.get(1)
    }

    val ALLOWED_METHODS = setOf("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE")
    val FORBIDDEN_HEADERS = setOf(
        "authorization",
        "cookie",
        "cookie2",
        "host",
        "origin",
        "proxy-authorization",
        "connection",
        "transfer-encoding",
        "content-length",
    )
    private val ALLOWED_PARAMS = setOf("url", "method", "headers", "body", "bodyBase64", "expectedOwner")
    private val HEADER_NAME_PATTERN = Regex("^[!#$%&'*+.^_`|~0-9A-Za-z-]+$")
    private val OWNER_PATTERN = Regex("^[A-Za-z0-9_:.~-]{1,256}$")
    private val NULL_BODY_STATUSES = setOf(204, 205, 304)
    private val RESPONSE_STRIPPED_HEADERS = setOf("set-cookie", "set-cookie2")
    private val ENCODED_FORBIDDEN = Regex("%(?:00|0d|0a|2f|5c)", RegexOption.IGNORE_CASE)

    data class PreparedRequest(
        val url: String,
        val method: String,
        val headers: Map<String, String>,
        val body: ByteArray?,
        val expectedOwner: String?,
    )

    fun allowedOrigin(clientSite: String): String? {
        if (clientSite.isEmpty()) return null
        return ClientPolicy.httpsOrigin(clientSite)
    }

    fun parse(params: JSONObject, allowedOrigin: String): PreparedRequest {
        for (key in params.keys()) {
            if (key !in ALLOWED_PARAMS) {
                throw AuthRequestException("invalid_params", "Unknown request parameter.")
            }
        }
        val rawUrl = params.opt("url") as? String
            ?: throw AuthRequestException("invalid_params", "Request url must be a string.")
        val url = validateUrl(rawUrl, allowedOrigin)

        val method = if (params.has("method")) {
            val value = params.opt("method") as? String
                ?: throw AuthRequestException("invalid_params", "Request method must be a string.")
            val normalized = value.uppercase(Locale.ROOT)
            if (normalized !in ALLOWED_METHODS) {
                throw AuthRequestException("invalid_params", "Unsupported HTTP method.")
            }
            normalized
        } else {
            "GET"
        }

        val headers = if (params.has("headers")) {
            val rawHeaders = params.opt("headers") as? JSONObject
                ?: throw AuthRequestException("invalid_params", "Request headers must be an object.")
            validateHeaders(rawHeaders)
        } else {
            emptyMap()
        }

        val hasBody = params.has("body")
        val hasBodyBase64 = params.has("bodyBase64")
        if (hasBody && hasBodyBase64) {
            throw AuthRequestException("invalid_params", "Specify either body or bodyBase64, not both.")
        }
        if ((hasBody || hasBodyBase64) && (method == "GET" || method == "HEAD")) {
            throw AuthRequestException("invalid_params", "GET and HEAD requests cannot carry a body.")
        }
        val body = when {
            hasBody -> {
                val text = params.opt("body") as? String
                    ?: throw AuthRequestException("invalid_params", "Request body must be a string.")
                if (text.length > MAX_BODY_BYTES) {
                    throw AuthRequestException("payload_too_large", "Request body exceeds the 4 MiB limit.")
                }
                val bytes = text.toByteArray(Charsets.UTF_8)
                if (bytes.size > MAX_BODY_BYTES) {
                    throw AuthRequestException("payload_too_large", "Request body exceeds the 4 MiB limit.")
                }
                bytes
            }
            hasBodyBase64 -> {
                val encoded = params.opt("bodyBase64") as? String
                    ?: throw AuthRequestException("invalid_params", "Request bodyBase64 must be a string.")
                if (encoded.length > MAX_BASE64_BODY_CHARS) {
                    throw AuthRequestException("payload_too_large", "Request body exceeds the 4 MiB limit.")
                }
                val bytes = try {
                    Base64.getDecoder().decode(encoded)
                } catch (_: IllegalArgumentException) {
                    throw AuthRequestException("invalid_params", "Invalid base64 request body.")
                }
                if (bytes.size > MAX_BODY_BYTES) {
                    throw AuthRequestException("payload_too_large", "Request body exceeds the 4 MiB limit.")
                }
                bytes
            }
            else -> null
        }

        val expectedOwner = if (params.has("expectedOwner")) {
            val value = params.opt("expectedOwner") as? String
                ?: throw AuthRequestException("invalid_params", "expectedOwner must be a string.")
            if (!OWNER_PATTERN.matches(value)) {
                throw AuthRequestException("invalid_params", "Invalid expectedOwner identifier.")
            }
            value
        } else {
            null
        }

        return PreparedRequest(url, method, headers, body, expectedOwner)
    }

    private fun validateUrl(rawUrl: String, allowedOrigin: String): String {
        if (rawUrl.isEmpty() || rawUrl.length > MAX_URL_LENGTH) {
            throw AuthRequestException("invalid_params", "Invalid request URL.")
        }
        if (rawUrl.any { it <= ' ' || it == '\u007f' || it == '\\' || it == '#' }) {
            throw AuthRequestException("invalid_params", "Invalid request URL.")
        }
        val candidate = when {
            rawUrl.startsWith('/') -> {
                if (rawUrl.startsWith("//")) {
                    throw AuthRequestException("invalid_params", "Protocol-relative URLs are not allowed.")
                }
                allowedOrigin + rawUrl
            }
            else -> rawUrl
        }
        if (candidate.length > MAX_URL_LENGTH) {
            throw AuthRequestException("invalid_params", "Invalid request URL.")
        }
        val uri = runCatching { URI(candidate) }.getOrNull()
            ?: throw AuthRequestException("invalid_params", "Invalid request URL.")
        val authority = uri.rawAuthority ?: throw AuthRequestException("invalid_params", "Invalid request URL.")
        if (uri.rawUserInfo != null || uri.rawFragment != null || authority.endsWith(':')) {
            throw AuthRequestException("invalid_params", "Invalid request URL.")
        }
        val origin = ClientPolicy.httpsOrigin(candidate)
        if (origin == null || origin != allowedOrigin) {
            throw AuthRequestException("invalid_params", "Request URL must match the configured HTTPS origin.")
        }
        val rawPath = uri.rawPath.orEmpty()
        if (rawPath.isNotEmpty()) {
            if (!rawPath.startsWith('/') || ENCODED_FORBIDDEN.containsMatchIn(rawPath)) {
                throw AuthRequestException("invalid_params", "Invalid request path.")
            }
            for (segment in rawPath.split('/')) {
                if (segment == "." || segment == "..") {
                    throw AuthRequestException("invalid_params", "Path traversal segments are not allowed.")
                }
                if (segment.contains('%')) {
                    val decoded = runCatching { URLDecoder.decode(segment, "UTF-8") }.getOrNull()
                        ?: throw AuthRequestException("invalid_params", "Invalid percent-encoding in path.")
                    if (decoded == "." || decoded == ".." || decoded.contains('/') || decoded.contains('\\') ||
                        decoded.any { it <= '\u001f' || it == '\u007f' }
                    ) {
                        throw AuthRequestException("invalid_params", "Path traversal segments are not allowed.")
                    }
                }
            }
        }
        return candidate
    }

    private fun validateHeaders(raw: JSONObject): Map<String, String> {
        val result = linkedMapOf<String, String>()
        val seenLower = mutableSetOf<String>()
        var totalBytes = 0
        for (name in raw.keys()) {
            if (result.size >= MAX_HEADER_COUNT) {
                throw AuthRequestException("payload_too_large", "Too many request headers.")
            }
            if (name.length !in 1..MAX_HEADER_NAME_LENGTH || !HEADER_NAME_PATTERN.matches(name)) {
                throw AuthRequestException("invalid_params", "Invalid HTTP header name.")
            }
            val lower = name.lowercase(Locale.ROOT)
            if (lower in FORBIDDEN_HEADERS) {
                throw AuthRequestException("invalid_params", "Header is managed by the native host.")
            }
            if (!seenLower.add(lower)) {
                throw AuthRequestException("invalid_params", "Duplicate HTTP header name.")
            }
            val value = raw.opt(name) as? String
                ?: throw AuthRequestException("invalid_params", "HTTP header values must be strings.")
            if (value.length > MAX_HEADER_VALUE_LENGTH ||
                value.any { (it < ' ' && it != '\t') || it == '\u007f' }
            ) {
                throw AuthRequestException("invalid_params", "Invalid HTTP header value.")
            }
            totalBytes += name.length + value.length
            if (totalBytes > MAX_TOTAL_HEADER_BYTES) {
                throw AuthRequestException("payload_too_large", "Request headers exceed size limit.")
            }
            result[name] = value
        }
        return result
    }

    fun execute(
        prepared: PreparedRequest,
        accessToken: String,
        openConnection: (String) -> HttpURLConnection = ::connectNativeHttps,
    ): JSONObject {
        if (!AuthPolicy.validBearerToken(accessToken)) {
            throw AuthRequestException("unauthorized", "Sign in to make authenticated requests.")
        }
        val connection = try {
            openConnection(prepared.url)
        } catch (_: IOException) {
            throw AuthRequestException("network_error", "The authenticated request failed.")
        }
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 15_000
            connection.readTimeout = 30_000
            try {
                connection.requestMethod = prepared.method
            } catch (_: ProtocolException) {
                throw AuthRequestException("unsupported", "This HTTP method is not supported by the platform HTTPS client.")
            }
            var hasAccept = false
            var hasContentType = false
            for ((name, value) in prepared.headers) {
                val lower = name.lowercase(Locale.ROOT)
                if (lower in FORBIDDEN_HEADERS) continue
                if (lower == "accept") hasAccept = true
                if (lower == "content-type") hasContentType = true
                connection.setRequestProperty(name, value)
            }
            if (!hasAccept) connection.setRequestProperty("Accept", "*/*")
            if (prepared.body != null && !hasContentType) {
                connection.setRequestProperty("Content-Type", "application/octet-stream")
            }
            connection.setRequestProperty("Authorization", "Bearer $accessToken")
            connection.setRequestProperty("Origin", ClientPolicy.ORIGIN)
            if (prepared.body != null) {
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(prepared.body.size)
                connection.outputStream.use { it.write(prepared.body) }
            }
            val status = connection.responseCode
            if (status in 300..399) {
                throw AuthRequestException("redirect_blocked", "Authenticated requests do not follow redirects.")
            }
            val statusText = connection.responseMessage.orEmpty()
            val responseHeaders = JSONObject()
            var headerCount = 0
            var totalHeaderBytes = 0
            var contentType: String? = null
            for ((rawName, values) in connection.headerFields) {
                val name = rawName ?: continue
                val lower = name.lowercase(Locale.ROOT)
                if (lower in RESPONSE_STRIPPED_HEADERS) continue
                headerCount += 1
                if (headerCount > MAX_RESPONSE_HEADERS) {
                    throw AuthRequestException("payload_too_large", "Response headers exceed limit.")
                }
                val joined = values.filterNotNull().joinToString(", ")
                val combined = if (responseHeaders.has(lower)) {
                    "${responseHeaders.getString(lower)}, $joined"
                } else {
                    joined
                }
                totalHeaderBytes += lower.length + joined.length
                if (totalHeaderBytes > MAX_TOTAL_HEADER_BYTES) {
                    throw AuthRequestException("payload_too_large", "Response headers exceed size limit.")
                }
                if (lower == "content-type") contentType = combined
                responseHeaders.put(lower, combined)
            }
            val skipBody = prepared.method == "HEAD" || status in NULL_BODY_STATUSES || status in 100..199
            val bytes = if (skipBody) {
                ByteArray(0)
            } else {
                val declaredLength = connection.contentLengthLong
                if (declaredLength > MAX_BODY_BYTES) {
                    throw AuthRequestException("payload_too_large", "Response body exceeds the 4 MiB limit.")
                }
                val stream = if (status >= 400) connection.errorStream else connection.inputStream
                if (stream == null) {
                    ByteArray(0)
                } else {
                    stream.use { input ->
                        val output = ByteArrayOutputStream()
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            if (output.size() + count > MAX_BODY_BYTES) {
                                throw AuthRequestException("payload_too_large", "Response body exceeds the 4 MiB limit.")
                            }
                            output.write(buffer, 0, count)
                        }
                        output.toByteArray()
                    }
                }
            }
            val bodyBase64 = Base64.getEncoder().encodeToString(bytes)
            val bodyValue: Any = if (bytes.isEmpty()) {
                ""
            } else {
                decodeTextIfApplicable(bytes, contentType) ?: JSONObject.NULL
            }
            return JSONObject()
                .put("status", status)
                .put("statusText", statusText)
                .put("headers", responseHeaders)
                .put("body", bodyValue)
                .put("bodyBase64", bodyBase64)
        } catch (error: AuthRequestException) {
            throw error
        } catch (_: IOException) {
            throw AuthRequestException("network_error", "The authenticated request failed.")
        } finally {
            connection.disconnect()
        }
    }

    private fun decodeTextIfApplicable(bytes: ByteArray, contentType: String?): String? {
        val mediaType = contentType?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT).orEmpty()
        val isExplicitText = mediaType.startsWith("text/") ||
            mediaType == "application/json" ||
            mediaType.endsWith("+json") ||
            mediaType == "application/xml" ||
            mediaType.endsWith("+xml") ||
            mediaType == "application/javascript" ||
            mediaType == "application/x-www-form-urlencoded"
        if (!isExplicitText && mediaType.isNotEmpty()) return null
        if (bytes.any { it == 0.toByte() }) return null
        return try {
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes))
                .toString()
        } catch (_: CharacterCodingException) {
            null
        }
    }
}
