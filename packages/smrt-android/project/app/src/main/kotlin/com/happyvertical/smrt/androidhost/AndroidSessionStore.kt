package com.happyvertical.smrt.androidhost

import android.content.Context
import java.security.MessageDigest
import org.json.JSONObject

/** Native-only session storage. All shell UI operations share the app process. */
internal class AndroidSessionStore(
    private val settings: AuthSettings?,
    private val records: Records,
) {
    constructor(context: Context) : this(AuthSettings.read(context), ProtectedRecords(context))

    interface Records {
        fun read(): String?
        fun write(value: String)
        fun clear()
    }

    private class ProtectedRecords(context: Context) : Records {
        private val secure = AndroidSecureStore(context, SecureStoragePolicy.PREFS_NAME, SecureStoragePolicy.KEY_ALIAS)
        override fun read(): String? = secure.read(RECORD)
        override fun write(value: String) = secure.write(RECORD, value)
        override fun clear() = secure.remove(RECORD)
    }

    data class Attempt(val state: String, val verifier: String)
    data class Exchange(val state: String, val verifier: String, val code: String)
    data class Result(val accepted: Boolean, val exchange: Exchange? = null)

    private fun read(): JSONObject {
        val config = settings ?: return JSONObject()
        val record = records.read()?.let(::JSONObject)
        if (record != null && record.optString("config") == config.descriptor) return record
        if (record != null) records.clear()
        return JSONObject().put("config", config.descriptor)
    }

    private fun save(record: JSONObject) = records.write(record.toString())

    private fun active(record: JSONObject, now: Long): JSONObject? {
        val attempt = record.optJSONObject("attempt") ?: return null
        val started = attempt.getLong("started")
        if (now >= started && now - started < AuthPolicy.ATTEMPT_MS) return attempt
        record.remove("attempt")
        record.put("status", "expired")
        save(record)
        return null
    }

    fun start(now: Long = System.currentTimeMillis()): Attempt? = synchronized(lock) {
        check(settings != null)
        val record = read()
        if (active(record, now) != null) return null
        val state = AuthPolicy.nonce()
        val verifier = AuthPolicy.nonce()
        record.put("attempt", JSONObject().put("state", state).put("verifier", verifier).put("started", now))
        record.put("status", "pending")
        save(record)
        Attempt(state, verifier)
    }

    fun accept(url: String, now: Long = System.currentTimeMillis()): Result = synchronized(lock) {
        val config = settings ?: return Result(false)
        val record = read()
        val pending = active(record, now) ?: return Result(false)
        val verifier = pending.optString("verifier").takeIf(String::isNotEmpty) ?: return Result(false)
        val state = pending.getString("state")
        when (val callback = AuthPolicy.callback(url, config.redirectUrl, state)) {
            null -> Result(false)
            is AuthPolicy.Callback.Code -> {
                pending.remove("verifier")
                record.put("status", "exchanging")
                save(record)
                Result(true, Exchange(state, verifier, callback.value))
            }
            AuthPolicy.Callback.Cancelled, AuthPolicy.Callback.Rejected -> {
                record.remove("attempt")
                record.put("status", if (callback == AuthPolicy.Callback.Cancelled) "cancelled" else "failed")
                save(record)
                Result(true)
            }
        }
    }

    fun complete(state: String, token: JSONObject?, now: Long = System.currentTimeMillis()) = synchronized(lock) {
        val record = read()
        val attempt = active(record, now)
        if (attempt?.optString("state") == state && !attempt.has("verifier")) {
            record.remove("attempt")
            record.put("status", if (token == null) "failed" else "signedIn")
            if (token != null) {
                val owner = token.remove("upload_owner") as? String
                val config = checkNotNull(settings)
                val identity = AuthPolicy.uploadIdentity(config.descriptor, owner)
                // The session epoch changes even if the same owner signs in again.
                token.put("epoch", AuthPolicy.nonce())
                record.put("session", token.put("identity", identity))
            }
            save(record)
        }
    }

    fun cancel(state: String? = null) = synchronized(lock) {
        val record = read()
        val attempt = record.optJSONObject("attempt")
        if (attempt != null && (state == null || state == attempt.optString("state"))) {
            record.remove("attempt")
            record.put("status", "cancelled")
            save(record)
        }
    }

    fun signOut() = synchronized(lock) { records.clear() }

    fun status(now: Long = System.currentTimeMillis(), fileDestination: String? = null): JSONObject = synchronized(lock) {
        val record = read()
        active(record, now)
        val session = record.optJSONObject("session")
        val signedIn = session != null && session.optLong("expiresAt") > now
        val status = record.optString("status", "signedOut")
        JSONObject().put("status", if (!signedIn && status == "signedIn") "expired" else status)
            .put("signedIn", signedIn).apply {
                if (signedIn) {
                    put("owner", sessionOwner(session))
                }
                val scope = settings?.uploadScope
                val origin = settings?.uploadOrigin
                if (fileDestination != null && scope != null && origin != null) {
                    val owner = uploadIdentity(scope, origin)
                    if (owner != null) put("uploadBinding", JSONObject()
                        .put("owner", owner).put("destination", fileDestination).put("authorized", signedIn))
                }
            }
    }

    /** Called under lock. An upgraded session gets its own epoch exactly once. */
    private fun epoch(session: JSONObject): String = session.optString("epoch").ifEmpty {
        val record = read()
        AuthPolicy.nonce().also {
            session.put("epoch", it)
            record.getJSONObject("session").put("epoch", it)
            save(record)
        }
    }

    /** Called under lock. Uses the issuer-supplied identity when present, else the per-grant epoch. */
    private fun sessionOwner(session: JSONObject): String =
        session.optString("identity").takeIf(String::isNotBlank) ?: epoch(session)

    /** A known owner can still capture offline after token expiry. Uploads require a fresh grant. */
    fun fileOwner(): String? = synchronized(lock) {
        read().optJSONObject("session")?.let(::sessionOwner)
    }

    sealed interface ApiTokenResult {
        data class Token(val accessToken: String, val owner: String, val epoch: String) : ApiTokenResult
        data object Unauthorized : ApiTokenResult
        data object OwnerMismatch : ApiTokenResult
    }

    /** Looks up the live bearer token for native API requests without exposing it to WebView JS. */
    fun apiAccessToken(
        expectedOwner: String? = null,
        now: Long = System.currentTimeMillis(),
    ): ApiTokenResult = synchronized(lock) {
        if (settings == null) return ApiTokenResult.Unauthorized
        val record = read()
        val session = record.optJSONObject("session") ?: return ApiTokenResult.Unauthorized
        if (session.optLong("expiresAt") <= now) {
            if (record.optString("status") == "signedIn") {
                record.put("status", "expired")
                save(record)
            }
            return ApiTokenResult.Unauthorized
        }
        val token = session.optString("token")
        if (!AuthPolicy.validBearerToken(token)) return ApiTokenResult.Unauthorized
        val activeEpoch = epoch(session)
        val owner = session.optString("identity").takeIf(String::isNotBlank) ?: activeEpoch
        if (expectedOwner != null) {
            val matches = expectedOwner.isNotBlank() && MessageDigest.isEqual(
                owner.toByteArray(Charsets.UTF_8),
                expectedOwner.toByteArray(Charsets.UTF_8),
            )
            if (!matches) return ApiTokenResult.OwnerMismatch
        }
        ApiTokenResult.Token(token, owner, activeEpoch)
    }

    fun matchesSession(owner: String, expectedEpoch: String): Boolean = synchronized(lock) {
        if (settings == null) return false
        val session = read().optJSONObject("session") ?: return false
        val activeEpoch = epoch(session)
        val activeOwner = session.optString("identity").takeIf(String::isNotBlank) ?: activeEpoch
        MessageDigest.isEqual(
            activeOwner.toByteArray(Charsets.UTF_8),
            owner.toByteArray(Charsets.UTF_8),
        ) && MessageDigest.isEqual(
            activeEpoch.toByteArray(Charsets.UTF_8),
            expectedEpoch.toByteArray(Charsets.UTF_8),
        )
    }

    private fun uploadSession(scope: String, origin: String): JSONObject? {
        val config = settings ?: return null
        if (scope != config.uploadScope || origin != config.uploadOrigin) return null
        val session = read().optJSONObject("session") ?: return null
        if (session.optString("audience") != origin || scope !in session.optString("scope").split(' ')) return null
        return session
    }

    fun uploadIdentity(scope: String, origin: String): String? = synchronized(lock) {
        uploadSession(scope, origin)?.optString("identity")?.takeIf(String::isNotEmpty)
    }

    data class UploadGrant(val identity: String, val epoch: String)

    fun uploadGrant(scope: String, origin: String): UploadGrant? = synchronized(lock) {
        val session = uploadSession(scope, origin) ?: return null
        val identity = session.optString("identity").takeIf(String::isNotEmpty) ?: return null
        UploadGrant(identity, epoch(session))
    }

    fun accessToken(scope: String, origin: String, identity: String, expectedEpoch: String? = null): String? = synchronized(lock) {
        val session = uploadSession(scope, origin) ?: return null
        if (identity.isEmpty() || session.optString("identity") != identity ||
            (expectedEpoch != null && epoch(session) != expectedEpoch) ||
            session.getLong("expiresAt") <= System.currentTimeMillis()) {
            return null
        }
        session.getString("token")
    }

    companion object {
        private const val RECORD = "session"
        private val lock = Any()
    }
}
