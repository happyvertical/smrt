package com.happyvertical.smrt.androidhost

import org.junit.Assert.*
import org.junit.Test

class ClientPolicyTest {
    private val origin = ClientPolicy.ORIGIN

    @Test fun apiTransportsAreOnlyAvailableOnTheOptedInInstalledDocument() {
        assertTrue(ClientPolicy.allowsApi(true, origin, true))
        assertFalse(ClientPolicy.allowsApi(true, origin, false))
        assertFalse(ClientPolicy.allowsApi(false, origin, true))
        for (other in listOf(null, "https://cloud.example", "http://127.0.0.1:48000")) {
            assertFalse(ClientPolicy.allowsApi(true, other, true))
        }
    }

    @Test fun serverConfirmationShowsOnlyExactHttpsOriginsAndPrintableInstallationIds() {
        val server = "https://api.example:8443"
        assertTrue(ClientPolicy.validServerPin(server, "server_1"))
        for (address in listOf(null, origin, "https://SITE.example", "http://site.example", "$server/", "$server/path", "$server#fragment",
            "https://user@site.example", "https://site.example:443", "https://site.example\n.example")) {
            assertFalse(ClientPolicy.validServerPin(address, "one"))
        }
        for (id in listOf(null, "", "server 2", "site\nother", "\u202eone", "a".repeat(257))) {
            assertFalse(ClientPolicy.validServerPin(server, id))
        }
    }

    @Test fun onlyLiteralAssetsResolveAndNothingElseInTheApkIsServed() {
        assertEquals("smrt-client/index.html", ClientPolicy.asset("$origin/", "GET"))
        assertEquals("smrt-client/news/index.html", ClientPolicy.asset("$origin/news/", "GET"))
        assertEquals("smrt-client/_app/start.js", ClientPolicy.asset("$origin/_app/start.js?v=2", "GET"))
        assertNull(ClientPolicy.asset("$origin/index.html", "POST"))
        for (address in listOf(
            "$origin//example.com", "$origin/../uploads.json", "$origin/a/./app", "$origin/a/../app",
            "$origin/%2e%2e/smrt-native-session.json", "$origin/a%2fb", "$origin/a%5cb", "$origin/a\\b",
            "$origin/page%00.html", "$origin:444/", "$origin@evil.example/", "$origin.evil.example/",
            "https://host.example/", "http://127.0.0.1:8080/", "file:///android_asset/client/index.html",
        )) assertNull(address, ClientPolicy.asset(address, "GET"))
    }

    @Test fun missingAssetsCannotFallThroughAndOnlyConfiguredHttpsDataRequestsCanLeave() {
        val access = ClientPolicy.DataAccess("https://api.example/home")
        for (url in listOf(
            "$origin/missing.js", "$origin.:443/missing", "$origin:443/x", "$origin:999/x", "$origin/%20",
            "http://127.0.0.1:8080/", "https://name@host.example/", "javascript:alert(1)", "file:///private",
            "https://not-api.example/", "https://api.example.evil.test/", "https://api.example:8888/probe",
            "https://api.example@other.example/", "https://user@api.example/probe", "http://api.example/probe",
        )) {
            assertFalse(url, access.allowNetwork(url, false, "empty"))
            assertFalse(url, access.allowNetwork(url, false, null))
        }
        val api = "https://api.example/session"
        assertTrue(access.allowNetwork(api, false, "empty"))
        assertFalse(access.allowNetwork(api, true, "empty"))
        // API 36 WebView 133 omitted Sec-Fetch-Dest on the proof's CORS fetch.
        assertTrue(access.allowNetwork(api, false, null))
        assertFalse(access.allowNetwork(api, true, null))
        for (dest in listOf("frame", "iframe", "document", "script", "worker", "object")) {
            assertFalse(access.allowNetwork(api, false, dest))
        }
        val policy = access.headers.getValue("Content-Security-Policy")
        assertTrue(policy.contains("connect-src 'self' https://api.example;"))
        assertFalse(policy.contains("connect-src 'self' https:;"))
        for (guard in listOf("script-src 'self';", "frame-src 'none';", "worker-src 'none';", "form-action 'none'")) {
            assertTrue(policy.contains(guard))
        }
    }

    @Test fun absentOrInvalidSitePermitsNoNetworkAndExplicitPortsAreExact() {
        for (site in listOf("", origin, "https://user@site.example", "http://api.example", "malformed")) {
            val access = ClientPolicy.DataAccess(site)
            assertFalse(access.allowNetwork("https://api.example/probe", false, null))
            assertTrue(access.headers.getValue("Content-Security-Policy").contains("connect-src 'self';"))
        }
        val explicit = ClientPolicy.DataAccess("https://api.example:8443/home")
        assertTrue(explicit.allowNetwork("https://api.example:8443/probe", false, null))
        assertFalse(explicit.allowNetwork("https://api.example/probe", false, null))
    }

    @Test fun onlyTrustedClientMainFrameMayRequestDeviceOperations() {
        val page = "$origin/index.html"
        assertTrue(HostPolicy.allowsNativeBridge(true, origin, page, origin))
        assertFalse(HostPolicy.allowsNativeBridge(false, origin, page, origin))
        for (other in listOf("https://cloud.example/", "$origin.evil.example", "http://127.0.0.1:3000/")) {
            assertFalse(HostPolicy.allowsNativeBridge(true, other, page, origin))
            assertFalse(HostPolicy.allowsNativeBridge(true, origin, other, origin))
        }
        assertFalse(HostPolicy.mayResumeUploads(clientPackaged = true, trustedLocal = true))
        assertFalse(HostPolicy.mayResumeUploads(clientPackaged = false, trustedLocal = false))
        assertTrue(HostPolicy.mayResumeUploads(clientPackaged = false, trustedLocal = true))
    }
}
