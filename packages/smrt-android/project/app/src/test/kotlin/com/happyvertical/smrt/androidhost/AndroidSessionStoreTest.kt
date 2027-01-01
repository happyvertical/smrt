package com.happyvertical.smrt.androidhost

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import javax.crypto.KeyGenerator

class AndroidSessionStoreTest {
    private val settings = AuthSettings(
        "https://identity.example/authorize", "https://identity.example/token",
        "https://client.example/callback", "client", "profile upload:write",
        "upload:write", "https://upload.example",
    )

    private class Records : AndroidSessionStore.Records {
        var value: String? = null
        override fun read() = value
        override fun write(value: String) { this.value = value }
        override fun clear() { value = null }
    }

    private fun code(state: String) = "${settings.redirectUrl}?state=$state&code=issued"
    private fun token() = JSONObject().put("audience", "https://upload.example")
        .put("scope", "profile upload:write").put("token", "test-bearer")
        .put("upload_owner", "account-1:tenant-1")
        .put("expiresAt", System.currentTimeMillis() + 60_000)

    @Test fun callbackClaimsColdAttemptExactlyOnce() {
        val records = Records()
        val store = AndroidSessionStore(settings, records)
        val attempt = store.start(100)!!
        assertNull(store.start(101))
        val reopened = AndroidSessionStore(settings, records)
        assertFalse(reopened.accept(code("wrong"), 101).accepted)
        val minted = reopened.accept(code(attempt.state), 102).exchange!!
        assertEquals(attempt.verifier, minted.verifier)
        assertEquals("issued", minted.code)
        assertFalse(store.accept(code(attempt.state), 103).accepted)
        assertFalse(records.value!!.contains(attempt.verifier))
        reopened.complete(minted.state, token(), 104)
        assertTrue(store.status(105).getBoolean("signedIn"))
        assertFalse(store.accept(code(attempt.state), 106).accepted)
    }

    @Test fun cancellationAndSignOutRefuseLateCallbacksAndExchangeCompletion() {
        val records = Records()
        val store = AndroidSessionStore(settings, records)
        val cancelled = store.start(100)!!
        assertTrue(store.accept("${settings.redirectUrl}?state=${cancelled.state}&error=access_denied", 101).accepted)
        assertEquals("cancelled", store.status(102).getString("status"))
        assertFalse(store.accept(code(cancelled.state), 103).accepted)
        val waiting = store.start(104)!!
        val exchange = store.accept(code(waiting.state), 105).exchange!!
        store.cancel()
        store.complete(exchange.state, token(), 106)
        assertFalse(store.status(107).getBoolean("signedIn"))
        val next = store.start(108)!!
        store.signOut()
        assertFalse(store.accept(code(next.state), 109).accepted)
    }

    @Test fun expiredAttemptAndChangedConfigurationRefuseOldCredentials() {
        val records = Records()
        val store = AndroidSessionStore(settings, records)
        val attempt = store.start(100)!!
        assertFalse(store.accept(code(attempt.state), 100 + AuthPolicy.ATTEMPT_MS).accepted)
        assertEquals("expired", store.status(101 + AuthPolicy.ATTEMPT_MS).getString("status"))
        val next = store.start(100 + AuthPolicy.ATTEMPT_MS)!!
        val changed = AndroidSessionStore(settings.copy(clientId = "changed"), records)
        assertFalse(changed.accept(code(next.state), 101 + AuthPolicy.ATTEMPT_MS).accepted)
    }

    @Test fun uploadSessionRequiresAudienceScopeIdentityAndFreshToken() {
        val records = Records()
        val store = AndroidSessionStore(settings, records)
        val attempt = store.start(100)!!
        assertTrue(store.accept(code(attempt.state), 101).accepted)
        store.complete(attempt.state, token(), 102)
        val origin = "https://upload.example"
        val scope = "upload:write"
        val identity = store.uploadIdentity(scope, origin)!!
        assertEquals(identity, AndroidSessionStore(settings, records).uploadIdentity(scope, origin))
        assertEquals("test-bearer", store.accessToken(scope, origin, identity))
        assertNull(store.accessToken(scope, origin, "other-identity"))
        assertNull(store.uploadIdentity("profile", origin))
        assertNull(store.uploadIdentity(scope, "https://other.example"))
        val next = store.start(104)!!
        store.accept(code(next.state), 105)
        store.complete(next.state, token().put("expiresAt", 1), 106)
        val expired = store.uploadIdentity(scope, origin)!!
        assertEquals(identity, expired)
        assertNull(store.accessToken(scope, origin, expired))

        val renewed = store.start(107)!!
        store.accept(code(renewed.state), 108)
        store.complete(renewed.state, token().put("token", "renewed-bearer"), 109)
        assertEquals(identity, store.uploadIdentity(scope, origin))
        assertEquals("renewed-bearer", store.accessToken(scope, origin, identity))

        val tenantSwitch = store.start(110)!!
        store.accept(code(tenantSwitch.state), 111)
        store.complete(tenantSwitch.state, token().put("upload_owner", "account-1:tenant-2"), 112)
        assertNotEquals(identity, store.uploadIdentity(scope, origin))
        assertNull(store.accessToken(scope, origin, identity))

        val noOwner = store.start(113)!!
        store.accept(code(noOwner.state), 114)
        store.complete(noOwner.state, token().apply { remove("upload_owner") }, 115)
        assertNull(store.uploadIdentity(scope, origin))
        assertNull(store.accessToken(scope, origin, ""))
        assertTrue(store.status(116).getBoolean("signedIn"))
        store.signOut()
        assertNull(store.uploadIdentity(scope, origin))
        val returning = store.start(117)!!
        store.accept(code(returning.state), 118)
        store.complete(returning.state, token(), 119)
        assertEquals(identity, store.uploadIdentity(scope, origin))
        assertFalse(records.value!!.contains("account-1:tenant-1"))
    }

    @Test fun preUpgradeSessionWithoutUploadOwnerReceivesOnlyAnIsolatedFileGrant() {
        val records = Records()
        val store = AndroidSessionStore(settings, records)
        val attempt = store.start(100)!!
        store.accept(code(attempt.state), 101)
        store.complete(attempt.state, token().apply { remove("upload_owner") }, 102)
        val old = JSONObject(records.value!!)
        old.getJSONObject("session").remove("epoch")
        records.value = old.toString()
        val grant = store.fileOwner()
        assertFalse(grant.isNullOrEmpty())
        assertEquals(grant, AndroidSessionStore(settings, records).fileOwner())
        assertNull(store.uploadIdentity("upload:write", "https://upload.example"))
        store.signOut()
        assertNull(store.fileOwner())
        val next = store.start(103)!!
        store.accept(code(next.state), 104)
        store.complete(next.state, token().apply { remove("upload_owner") }, 105)
        assertNotEquals(grant, store.fileOwner())
    }

    @Test fun onlyTheTrustedSessionCanScheduleTransfersAndExpiryPreservesTheLocalPartition() {
        val records = Records()
        val store = AndroidSessionStore(settings, records)
        val scope = settings.uploadScope!!
        val origin = settings.uploadOrigin!!
        fun signIn(owner: String) {
            val attempt = store.start()!!
            store.accept(code(attempt.state))
            store.complete(attempt.state, token().put("upload_owner", owner))
        }
        signIn("account:tenant-1")
        val before = store.uploadGrant(scope, origin)!!
        assertEquals(before, AndroidSessionStore(settings, records).uploadGrant(scope, origin))
        assertFalse(store.status().has("uploadBinding"))
        val binding = store.status(fileDestination = "destination").getJSONObject("uploadBinding")
        assertEquals(setOf("owner", "destination", "authorized"), binding.keys().asSequence().toSet())
        assertEquals(before.identity, binding.getString("owner"))
        assertEquals("destination", binding.getString("destination"))
        assertTrue(binding.getBoolean("authorized"))
        assertFalse(binding.toString().contains("account:tenant-1"))
        assertFalse(binding.toString().contains("test-bearer"))
        assertFalse(binding.toString().contains(before.epoch))
        val expired = store.status(Long.MAX_VALUE, "destination").getJSONObject("uploadBinding")
        assertEquals(before.identity, expired.getString("owner"))
        assertFalse(expired.getBoolean("authorized"))
        val scheduled = UploadRuntime.dispatchKey("queue", before.epoch)
        store.signOut()
        assertNull(store.uploadGrant(scope, origin))
        assertFalse(store.status(fileDestination = "destination").has("uploadBinding"))
        signIn("account:tenant-2")
        assertNotEquals(before.identity, store.uploadGrant(scope, origin)!!.identity)
        signIn("account:tenant-1")
        val after = store.uploadGrant(scope, origin)!!
        assertEquals(before.identity, after.identity)
        assertNotEquals(scheduled, UploadRuntime.dispatchKey("queue", after.epoch))
        assertNotEquals(scheduled, UploadRuntime.dispatchKey("other-target", before.epoch))
        assertNull(store.accessToken(scope, origin, before.identity, before.epoch))
        assertNotNull(store.accessToken(scope, origin, after.identity, after.epoch))
    }

    @Test fun envelopeBindsValueToItsRecordAndRejectsDamage() {
        val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val envelope = SecureStorageEnvelope.encrypt(key, "session", "example")
        assertEquals("example", SecureStorageEnvelope.decrypt(key, "session", envelope))
        assertNotEquals(envelope, SecureStorageEnvelope.encrypt(key, "session", "example"))
        assertThrows(java.security.GeneralSecurityException::class.java) {
            SecureStorageEnvelope.decrypt(key, "different", envelope)
        }
        assertThrows(java.security.GeneralSecurityException::class.java) {
            SecureStorageEnvelope.decrypt(key, "session", envelope.dropLast(8))
        }
    }
}
