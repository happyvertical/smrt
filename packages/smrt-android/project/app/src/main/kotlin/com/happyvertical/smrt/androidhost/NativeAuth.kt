package com.happyvertical.smrt.androidhost

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import org.json.JSONObject
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

internal class NativeAuth(private val activity: Activity) {
    fun call(method: String, params: JSONObject, reply: DeviceReply) {
        if (method == "auth.request") {
            request(params, reply)
            return
        }
        if (params.length() != 0) {
            reply.failure("invalid_request", "This sign-in operation takes no arguments.")
            return
        }
        authRequests.execute {
            try {
                val settings = AuthSettings.read(activity)
                if (settings == null) {
                    reply.failure("unavailable", "Sign-in is not configured.")
                    return@execute
                }
                val store = AndroidSessionStore(activity)
                when (method) {
                    "auth.status" -> {
                        val destination = if (BuildConfig.SMRT_CLIENT) {
                            FileGrant.reader(activity).invoke().destination
                        } else null
                        reply.success(store.status(fileDestination = destination))
                    }
                    "auth.cancel" -> {
                        store.cancel()
                        reply.success(store.status())
                    }
                    "auth.signOut" -> {
                        store.signOut()
                        reply.success(store.status())
                    }
                    "auth.start" -> start(settings, store, reply)
                    else -> reply.failure("unknown_method", "Unknown sign-in operation.")
                }
            } catch (_: Exception) {
                reply.failure("auth_failed", "The sign-in operation could not be completed.")
            }
        }
    }

    private fun request(params: JSONObject, reply: DeviceReply) {
        try {
            authHttpRequests.execute {
                if (!reply.active) return@execute
                try {
                    val clientSite = if (BuildConfig.SMRT_CLIENT) BuildConfig.SMRT_CLIENT_SITE else ""
                    val allowedOrigin = AuthRequestPolicy.allowedOrigin(clientSite)
                    if (allowedOrigin == null) {
                        reply.failure("unsupported", "Authenticated API requests require a configured client origin.")
                        return@execute
                    }
                    if (AuthSettings.read(activity) == null) {
                        reply.failure("unavailable", "Sign-in is not configured.")
                        return@execute
                    }
                    val prepared = AuthRequestPolicy.parse(params, allowedOrigin)
                    val store = AndroidSessionStore(activity)
                    val token = when (val lookup = store.apiAccessToken(prepared.expectedOwner)) {
                        is AndroidSessionStore.ApiTokenResult.Token -> lookup
                        AndroidSessionStore.ApiTokenResult.Unauthorized -> {
                            reply.failure("unauthorized", "Sign in to make authenticated requests.")
                            return@execute
                        }
                        AndroidSessionStore.ApiTokenResult.OwnerMismatch -> {
                            reply.failure("owner_mismatch", "The active session owner does not match expectedOwner.")
                            return@execute
                        }
                    }
                    if (!reply.active) return@execute
                    val response = AuthRequestPolicy.execute(prepared, token.accessToken)
                    if (!reply.active) return@execute
                    if (!store.matchesSession(token.owner, token.epoch)) {
                        reply.failure("unauthorized", "The native session changed.")
                        return@execute
                    }
                    reply.success(response)
                } catch (error: AuthRequestException) {
                    reply.failure(error.code, error.message)
                } catch (_: Exception) {
                    reply.failure("auth_failed", "The authenticated request could not be completed.")
                }
            }
        } catch (_: RejectedExecutionException) {
            reply.failure("busy", "Too many authenticated requests are already running.")
        }
    }

    private fun start(settings: AuthSettings, store: AndroidSessionStore, reply: DeviceReply) {
        val attempt = store.start()
        if (attempt == null) {
            reply.success(store.status())
            return
        }
        val flow = AuthPolicy.form(
            "response_type" to "code",
            "client_id" to settings.clientId,
            "redirect_uri" to settings.redirectUrl,
            "scope" to settings.scope,
            "state" to attempt.state,
            "code_challenge" to AuthPolicy.challenge(attempt.verifier),
            "code_challenge_method" to "S256",
        )
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("${settings.authorizeUrl}?$flow"))
            .addCategory(Intent.CATEGORY_BROWSABLE)
        try {
            val browser = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER)
            val manager = activity.packageManager
            val browsers = manager.queryIntentActivities(browser, 0).map { it.activityInfo.packageName }
            val preferred = manager.resolveActivity(browser, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
            val target = (listOfNotNull(preferred?.takeIf(browsers::contains)) + browsers)
                .distinct()
                .firstOrNull { manager.resolveActivity(Intent(intent).setPackage(it), 0) != null }
                ?: error("No browser")
            intent.setPackage(target)
        } catch (_: Exception) {
            store.cancel(attempt.state)
            reply.failure("browser_unavailable", "A browser could not open sign-in.")
            return
        }
        activity.runOnUiThread {
            try {
                check(reply.active && !activity.isFinishing && !activity.isDestroyed)
                activity.startActivity(intent)
                reply.success(JSONObject().put("status", "pending"))
            } catch (_: Exception) {
                authRequests.execute { runCatching { store.cancel(attempt.state) } }
                reply.failure("browser_unavailable", "A browser could not open sign-in.")
            }
        }
    }
}

internal val authRequests = Executors.newSingleThreadExecutor()
internal val authExchanges = Executors.newSingleThreadExecutor()
internal val authHttpRequests = ThreadPoolExecutor(
    4,
    4,
    0L,
    TimeUnit.MILLISECONDS,
    ArrayBlockingQueue(8),
)

internal fun exchangeAuthCode(
    settings: AuthSettings,
    exchange: AndroidSessionStore.Exchange,
    now: () -> Long = System::currentTimeMillis,
): JSONObject {
    val body = AuthPolicy.form(
        "grant_type" to "authorization_code",
        "client_id" to settings.clientId,
        "redirect_uri" to settings.redirectUrl,
        "code" to exchange.code,
        "code_verifier" to exchange.verifier,
    ).toByteArray(Charsets.UTF_8)
    val connection = connectNativeHttps(settings.tokenUrl)
    try {
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        connection.setFixedLengthStreamingMode(body.size)
        connection.outputStream.use { it.write(body) }
        val response = readNativeJson(connection)
        val token = response.get("access_token") as String
        val expires = response.strictLong("expires_in")
        check(response.getString("token_type").equals("Bearer", true))
        check(AuthPolicy.validBearerToken(token))
        check(expires in 1..86_400)
        val scope = (response.opt("scope") as? String)?.also { check(it.length <= 1024) }.orEmpty()
        val audience = (response.opt("audience") as? String)?.takeIf { it == settings.uploadOrigin }.orEmpty()
        return JSONObject().put("token", token).put("expiresAt", now() + expires * 1000)
            .put("scope", scope).put("audience", audience)
            .put("upload_owner", response.opt("upload_owner") as? String)
    } finally {
        connection.disconnect()
    }
}
