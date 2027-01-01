package com.happyvertical.smrt.androidhost

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HostModeParityTest {
    private val fixture = JSONObject(checkNotNull(javaClass.getResourceAsStream("/mobile-modes.json"))
        .bufferedReader().use { it.readText() })

    @Test fun standaloneAndPairedAdmitOnlyTheirOwnPages() {
        val pages = fixture.getJSONObject("pages")
        for (mode in listOf("standalone", "paired")) {
            val origin = "http://127.0.0.1:${fixture.getInt(mode)}"
            check(pages.keys().asSequence().any { pages.getString(it) == mode })
            for (url in pages.keys()) {
                val inside = HostPolicy.destination(url, origin) == HostPolicy.Destination.APP
                assertEquals("$mode: $url", pages.getString(url) == mode, inside)
            }
        }
    }

    @Test fun pairingSurvivesLossOfConnectivity() {
        val states = fixture.getJSONObject("pairingStates")
        assertEquals(ComputerPolicy.State.entries.map { it.wire }.toSet(), states.keys().asSequence().toSet())
        for (state in states.keys()) {
            assertEquals(state, states.getBoolean(state), checkNotNull(ComputerPolicy.State.of(state)).paired)
        }
    }

    @Test fun onlyThePackagedMainFrameCanUseTheClientBridge() {
        val pages = fixture.getJSONArray("packagedPages")
        val origin = ClientPolicy.ORIGIN
        check(pages.length() > 0)
        for (index in 0 until pages.length()) {
            val example = pages.getJSONObject(index)
            val page = example.getString("url").replace("{client}", origin)
            val main = example.getBoolean("mainFrame")
            val bridge = example.getBoolean("bridge")
            // Navigation can change the current page independently of the sender.
            assertEquals(page, bridge, HostPolicy.allowsNativeBridge(main, origin, page, origin))
            assertEquals(page, bridge, HostPolicy.allowsNativeBridge(main, page, ClientPolicy.HOME, origin))
        }
    }

    private class Records : AndroidSessionStore.Records {
        private var record: String? = null
        override fun read() = record
        override fun write(value: String) { record = value }
        override fun clear() { record = null }
    }

    private fun session(scope: JSONObject): AndroidSessionStore {
        val origin = scope.getString("destination")
        val settings = AuthSettings(
            "https://accounts.example/authorize", "https://accounts.example/token",
            fixture.getString("nativeCallback"), "client", "upload", "upload", origin,
        )
        val records = Records()
        val store = AndroidSessionStore(settings, records)
        val state = checkNotNull(store.start()).state
        val query = "?state=$state&code=ok"
        // Even the right state on the cloud callback must not authorize a native exchange.
        assertFalse(store.accept(fixture.getJSONObject("cloud").getString("callback") + query).accepted)
        assertTrue(store.accept(settings.redirectUrl + query).accepted)
        // The token service supplies a stable opaque owner for the principal and tenant.
        val owner = scope.getString("principal") + ":" + scope.getString("tenant")
        val token = JSONObject().put("audience", origin).put("scope", "upload").put("token", "fixture")
            .put("upload_owner", owner).put("expiresAt", if (scope.optString("grant") == "expired") 1L else Long.MAX_VALUE)
        store.complete(state, token)
        if (scope.optString("grant") == "absent") store.signOut()
        return AndroidSessionStore(settings, records)
    }

    @Test fun packagedResumeRequiresTrustedRequestAndTheOriginalLiveGrant() {
        val queued = fixture.getJSONObject("queued")
        val identity = checkNotNull(session(queued).uploadIdentity("upload", queued.getString("destination")))
        val cases = fixture.getJSONArray("resume")
        check(cases.length() > 0)
        for (index in 0 until cases.length()) {
            val test = cases.getJSONObject(index)
            val client = ClientPolicy.ORIGIN
            val admitted = when (val trigger = test.getString("trigger")) {
                "foreground" -> HostPolicy.mayResumeUploads(clientPackaged = true, trustedLocal = true)
                "packaged", "cloud", "paired" -> {
                    val source = when (trigger) {
                        "cloud" -> fixture.getJSONObject("cloud").getString("home")
                        "paired" -> "http://127.0.0.1:${fixture.getInt("paired")}"
                        else -> client
                    }
                    HostPolicy.allowsNativeBridge(true, source, ClientPolicy.HOME, client)
                }
                else -> error("Unknown resume trigger $trigger")
            }
            val active = session(test)
            val authorized = active.accessToken("upload", test.getString("destination"), identity) != null
            assertEquals(test.toString(), test.getBoolean("allow"), admitted && authorized)
        }
    }
}
