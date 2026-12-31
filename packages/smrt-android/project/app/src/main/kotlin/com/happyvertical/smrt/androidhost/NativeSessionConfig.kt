package com.happyvertical.smrt.androidhost

import android.content.Context
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.net.URI
import javax.net.ssl.HttpsURLConnection

internal object NativeSessionConfig {
    fun read(context: Context): JSONObject = try {
        context.assets.open("smrt-native-session.json").bufferedReader().use { JSONObject(it.readText()) }
    } catch (_: FileNotFoundException) {
        JSONObject()
    }
}

internal data class AuthSettings(
    val authorizeUrl: String,
    val tokenUrl: String,
    val redirectUrl: String,
    val clientId: String,
    val scope: String,
    val uploadScope: String?,
    val uploadOrigin: String?,
) {
    // An installed update which changes an endpoint or grant cannot reuse an old session.
    val descriptor: String get() = listOf(authorizeUrl, tokenUrl, redirectUrl, clientId, scope, uploadScope, uploadOrigin)
        .joinToString("\u0001")

    companion object {
        fun read(context: Context): AuthSettings? {
            val config = NativeSessionConfig.read(context).optJSONObject("auth") ?: return null
            val upload = config.optJSONObject("upload")
            return AuthSettings(
                config.getString("authorizeUrl"), config.getString("tokenUrl"),
                config.getString("redirectUrl"), config.getString("clientId"),
                config.getString("scope"), upload?.getString("scope"), upload?.getString("origin"),
            )
        }
    }
}

internal fun connectNativeHttps(url: String): HttpsURLConnection =
    (URI(url).toURL().openConnection() as HttpsURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 15_000
        readTimeout = 30_000
        useCaches = false
        setRequestProperty("Accept", "application/json")
    }

internal fun readNativeJson(connection: HttpsURLConnection, limit: Int = 65_536): JSONObject {
    check(connection.responseCode == 200 && connection.contentLengthLong <= limit)
    return connection.inputStream.use { stream ->
        val data = ByteArrayOutputStream()
        val buffer = ByteArray(4096)
        while (true) {
            val count = stream.read(buffer)
            if (count < 0) break
            check(data.size() + count <= limit)
            data.write(buffer, 0, count)
        }
        JSONObject(data.toByteArray().toString(Charsets.UTF_8))
    }
}

internal fun JSONObject.strictLong(key: String): Long = when (val value = get(key)) {
    is Int -> value.toLong()
    is Long -> value
    else -> error("Expected integer")
}
