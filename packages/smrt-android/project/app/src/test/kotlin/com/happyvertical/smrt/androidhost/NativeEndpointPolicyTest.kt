package com.happyvertical.smrt.androidhost

import org.junit.Assert.*
import org.junit.Test
import java.net.URI

class NativeEndpointPolicyTest {
    @Test fun oauthUsesS256AndExactUnambiguousCallback() {
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            AuthPolicy.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"))
        val endpoint = "https://client.example/oauth/callback"
        assertEquals(AuthPolicy.Callback.Code("test+code"),
            AuthPolicy.callback("$endpoint?state=known&code=test%2Bcode", endpoint, "known"))
        val invalid = listOf(
            "$endpoint?state=known&state=known&code=x",
            "$endpoint?state=known&%73tate=known&code=x",
            "$endpoint?state=known&code=x&error=access_denied",
            "$endpoint?state=known&code=x#fragment",
            "$endpoint?state=known&code=%0d",
            "$endpoint/?state=known&code=x",
            "https://other.example/oauth/callback?state=known&code=x",
            "https://client.example:443/oauth/callback?state=known&code=x",
            "https://client.example/oauth/%63allback?state=known&code=x",
        )
        invalid.forEach { assertNull(it, AuthPolicy.callback(it, endpoint, "known")) }
    }

    @Test fun updaterRejectsAlternateRoutesBuildsDigestsAndSigners() {
        val base = URI("https://releases.example/latest.json")
        val prefix = "/signed/"
        assertNotNull(UpdatePolicy.apkUrl(base, prefix, "https://releases.example/signed/v3/test.apk"))
        listOf(
            "https://releases.example/signed-other/test.apk",
            "https://releases.example/signed/../test.apk",
            "https://releases.example/signed/%2e%2e/test.apk",
            "https://other.example/signed/test.apk",
            "http://releases.example/signed/test.apk",
            "https://releases.example/signed/test.apk?token=x",
        ).forEach { assertNull(it, UpdatePolicy.apkUrl(base, prefix, it)) }
        val hash = UpdatePolicy.checksum("ab".repeat(32))!!
        assertTrue(UpdatePolicy.verifiedDigest(hash, hash.copyOf()))
        assertFalse(UpdatePolicy.verifiedDigest(hash, ByteArray(32)))
        assertNull(UpdatePolicy.checksum("abc"))
        val current = UpdatePolicy.App("app.example", 3, setOf("signer"))
        val archive = current.copy(build = 4)
        assertTrue(UpdatePolicy.accepts(current, archive, 4, "signer"))
        assertFalse(UpdatePolicy.accepts(current, current, 3, null))
        assertFalse(UpdatePolicy.accepts(current, archive, 5, null))
        assertFalse(UpdatePolicy.accepts(current, archive.copy(id = "other.app"), 4, null))
        assertFalse(UpdatePolicy.accepts(current, archive.copy(signers = setOf("other")), 4, "signer"))
    }
}
