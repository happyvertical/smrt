package com.happyvertical.smrt.androidcloud

import java.io.File
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CloudBrowserTest {
    @get:Rule val folder = TemporaryFolder()
    private val home = "https://work.example:8443/"
    private val kickoff = "${home}auth/start"
    private val provider = "https://accounts.example:9443/oidc/authorize"
    private val callback = "${home}auth/callback"
    private val authorization = "$provider?state=valid-state&redirect_uri=$callback"
    private val returned = "$callback?state=valid-state&code=returned-proof"
    private val config = CloudBrowserConfiguration(home, kickoff, provider, callback, 30)
    private val now = 10_000L
    private val file get() = File(folder.root, "pending")
    private val store get() = FileBrowserReturnStore(file)

    @Test fun composedStorageAndPendingReturnBelongToOneCloudDestination() {
        val client = CloudBrowserConfiguration(home, kickoff, provider, callback, 30, true)
        val upgrade = CloudBrowserConfiguration(home, kickoff, provider, callback, 45, true)
        val changed = CloudBrowserConfiguration(home + "other", kickoff, provider, callback, 30, true)
        assertEquals("smrt-cloud", config.storageSuffix)
        assertTrue(client.storageSuffix.matches(Regex("smrt-cloud-[a-zA-Z0-9_-]{43}")))
        assertEquals(client.storageSuffix, upgrade.storageSuffix)
        assertFalse(client.storageSuffix == changed.storageSuffix)
        handoff()
        assertFalse(CloudBrowserFlow(client, store, now + 20).accept(returned, now + 21))
    }

    @Test fun rejectInvalidConfiguration() {
        for (value in listOf(
            "http://work.example:8443/", "${home}a//b", "${home}x/../y", "${home}%2f",
            "${home}#fragment", "${home}?query", "https://work.example:8444/", callback, kickoff, provider, "$kickoff/",
        )) {
            assertThrows(value, IllegalArgumentException::class.java) {
                CloudBrowserConfiguration(value, kickoff, provider, callback)
            }
        }
        for (seconds in listOf(0, 901)) {
            assertThrows(IllegalArgumentException::class.java) {
                CloudBrowserConfiguration(home, kickoff, provider, callback, seconds)
            }
        }
    }

    @Test fun onlyExactHttpsOriginNavigatesAndAuthPathsStayReserved() {
        assertTrue(config.isCloud("${home}work?q=1#today"))
        assertFalse(config.isReserved(home))
        for (value in listOf(
            "http://work.example:8443/", "https://person@work.example:8443/", "https://work.example.:8443/",
            "https://work.example:08443/", "https://work.example/", "https://work.example.test:8443/",
            "https://work.example:8443\\@foreign.example/", "file:///tmp", "javascript:void(0)", "data:text/html,x",
        )) assertFalse(value, config.isCloud(value))
        for (value in listOf(
            kickoff, returned, "${home}auth/%63allback", "${home}auth//start/", "${home}x/../auth/start",
            "${home}auth%2fcallback", "${home}auth/%2e/start",
        )) assertTrue(value, config.isReserved(value))
    }

    @Test fun postRedirectsAndReservedReentryCannotBecomeVisible() {
        val page = CloudPagePolicy(config, null)
        assertTrue(page.admitRequest(home, true, "POST"))
        for (url in listOf("https://foreign.example/", kickoff, returned, "data:text/html,x")) {
            assertFalse(page.admitRequest(url, true, "POST"))
            assertFalse(page.admitStart(url))
            assertFalse(page.canDisplay(url))
        }
        val fresh = CloudPagePolicy(config, returned)
        assertFalse(fresh.admitRequest(returned, false, "GET"))
        assertTrue(fresh.admitStart(returned))
        assertTrue(fresh.admitRequest(returned, true, "GET"))
        assertFalse(fresh.canDisplay(returned))
        assertTrue(fresh.admitStart(home))
        assertTrue(fresh.canDisplay(home))
        assertFalse(fresh.admitStart(returned))
        assertFalse(fresh.admitRequest(returned, true, "GET"))
        assertFalse(CloudPagePolicy(config, returned).admitRequest(returned, true, "POST"))
    }

    @Test fun providerAndReturnRejectAmbiguousOrForeignUrls() {
        assertEquals("valid-state", config.authorizationState(authorization))
        assertEquals("valid-state", config.authorizationState(
            "$provider?redirect_uri=https%3A%2F%2Fwork.example%3A8443%2Fauth%2Fcallback&state=valid-state",
        ))
        for (value in listOf(
            "$authorization&st%61te=other", "$authorization&redirect_uri=other", "$authorization#",
            authorization.replace("authorize?", "authorize/extra?"), authorization.replace("9443", "9444"),
            authorization.replace("accounts", "x@accounts"), authorization.replace("callback", "other"),
            authorization.replace("https:", "http:"), authorization.replace("valid-state", "x".repeat(513)),
        )) assertNull(value, config.authorizationState(value))
        assertEquals(CallbackPayload("valid-state", false), config.callbackPayload(returned))
        assertEquals(CallbackPayload("a+b", true), config.callbackPayload("$callback?state=a%2Bb&error=cancel"))
        for (value in listOf(
            "$returned&code=duplicate", "$returned&error=denied", "$returned&st%61te", "$returned#",
            "$callback?code=only", "$callback?state=x&code=%0A", "$callback?state=x&code=",
            "$callback?state=x&error=denied&error=denied", "$callback?state=x&code=${"x".repeat(4097)}",
            returned.replace("8443", "443"), returned.replace("callback", "%63allback"),
            returned.replace("callback", "callback/"), returned.replace("work", "x@work"),
        )) assertNull(value, config.callbackPayload(value))
    }

    private fun handoff(storage: BrowserReturnStore = store): CloudBrowserFlow {
        val flow = CloudBrowserFlow(config, storage, now)
        assertFalse(flow.prepareHandoff(authorization, now))
        assertFalse(flow.accept(returned, now))
        assertTrue(flow.start(now))
        assertTrue(flow.prepareHandoff(authorization, now + 10))
        assertFalse(flow.prepareHandoff(authorization, now + 10))
        assertFalse(flow.start(now + 10))
        return flow
    }

    @Test fun warmAndColdReturnsAreBoundAndConsumedBeforeLoading() {
        for (cold in listOf(false, true)) {
            val original = handoff()
            val persisted = file.readText()
            assertFalse(persisted.contains("valid-state"))
            assertFalse(persisted.contains("https"))
            val flow = if (cold) CloudBrowserFlow(config, store, now + 20) else original
            assertEquals(CloudStatus.AWAITING_RETURN, flow.status)
            assertFalse(flow.accept(returned.replace("valid-state", "wrong"), now + 21))
            assertTrue(flow.accept(returned, now + 22))
            assertFalse(file.exists())
            assertEquals(CloudStatus.FINISHING, flow.status)
            assertFalse(flow.accept(returned, now + 23))
            assertFalse(original.accept(returned, now + 23))
            assertFalse(CloudBrowserFlow(config, store, now + 24).accept(returned, now + 24))
            flow.completed()
            assertEquals(CloudStatus.IDLE, flow.status)
        }
    }

    @Test fun cancellationProviderErrorExpiryRollbackAndConfigurationChangeDisarmColdRecovery() {
        handoff().cancel()
        assertFalse(file.exists())
        val error = handoff()
        assertFalse(error.accept("$callback?state=valid-state&error=denied", now + 10))
        assertEquals(CloudStatus.RESTART_REQUIRED, error.status)
        assertFalse(file.exists())
        handoff().refresh(now + 30_000)
        assertFalse(file.exists())
        handoff()
        val rolledBack = CloudBrowserFlow(config, store, now + 9)
        assertEquals(CloudStatus.RESTART_REQUIRED, rolledBack.status)
        assertFalse(CloudBrowserFlow(config, store, now + 11).accept(returned, now + 11))
        handoff()
        val changed = CloudBrowserConfiguration(home, kickoff, provider, callback, 15)
        assertFalse(CloudBrowserFlow(changed, store, now + 11).accept(returned, now + 11))
        assertFalse(file.exists())
    }

    @Test fun failedPersistenceNeverOpensTheBrowserOrLoadsTheReturn() {
        val blocked = object : BrowserReturnStore by store {
            var denyWrite = true
            override fun save(record: BrowserReturn) {
                if (denyWrite) throw IOException()
                store.save(record)
            }
            override fun revoke() {
                if (file.exists()) throw IOException()
            }
        }
        val flow = CloudBrowserFlow(config, blocked, now)
        assertTrue(flow.start(now))
        assertFalse(flow.prepareHandoff(authorization, now))
        assertEquals(CloudStatus.STORAGE_UNAVAILABLE, flow.status)
        blocked.denyWrite = false
        val pending = handoff(blocked)
        assertFalse(pending.accept(returned, now + 11))
        assertEquals(CloudStatus.STORAGE_UNAVAILABLE, pending.status)
        assertFalse(pending.accept(returned, now + 12))
    }
}
