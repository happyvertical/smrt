package com.happyvertical.smrt.androidcloud

import android.webkit.WebViewClient
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CloudSessionTest {
    @get:Rule val folder = TemporaryFolder()
    private val home = "https://cloud.example/"
    private val start = "${home}start"
    private val callback = "${home}return"
    private val provider = "https://login.example/authorize"
    private val email = "${home}login/email"
    private val link = "$email#proof=once"
    private val query = "$email?ticket=once"
    private val file get() = File(folder.root, "spent")
    private fun config(endpoint: String? = email) =
        CloudBrowserConfiguration(home, start, provider, callback, emailSignIn = endpoint)
    private fun links() = CloudEmailLinks(config(), file)

    @Test fun emailIsOptInAndSeparateFromTheBrowserReturn() {
        assertFalse(config(null).isEmailLink(link))
        for (endpoint in listOf(home, start, "$callback/", provider, "${home}login/%65mail", "${email}?ticket")) {
            assertThrows(IllegalArgumentException::class.java) { config(endpoint) }
        }
        val config = config()
        for (url in listOf(
            email, "$email#", "$email?", "$email/child#proof", "$email/#proof", "$query#ignored", "$query#",
            "$callback?code=ok&state=ok", "${home}login/%65mail#proof", "${home}login/../login/email#proof",
            "https://cloud.example:8443/login/email#proof", "https://user@cloud.example/login/email#proof",
            "https://cloud.example.test/login/email#proof", "intent:$link", "$email#${"p".repeat(8192)}",
        )) assertFalse(url, config.isEmailLink(url))
        assertTrue(config.isEmailLink(link))
        assertTrue(config.isEmailLink(query))
        val flow = CloudBrowserFlow(config, FileBrowserReturnStore(File(folder.root, "pending")), 0)
        assertFalse(flow.accept(link, 0))
        assertTrue(flow.start(0))
        assertTrue(flow.prepareHandoff("$provider?state=ok&redirect_uri=$callback", 1))
        assertFalse(flow.accept(link, 2))
        assertFalse(links().canOffer(link, false, flow.active()))
        assertFalse(links().confirm(link, flow.active()))
        assertTrue(flow.accept("$callback?code=ok&state=ok", 3))
    }

    @Test fun onlyTheFreshConfirmedViewCanMakeOneMainFrameGet() {
        val config = config()
        val ordinary = CloudPagePolicy(config, null)
        for (url in listOf(link, query, email, "${home}login/%65mail")) {
            assertFalse(ordinary.canDisplay(url))
            assertFalse(ordinary.admitStart(url))
            assertFalse(ordinary.admitRequest(url, true, "GET"))
            assertFalse(ordinary.admitRequest(url, false, "POST"))
        }
        val page = CloudPagePolicy(config, link)
        assertFalse(page.admitRequest(email, false, "GET"))
        assertTrue(page.admitRequest(email, true, "GET"))
        assertTrue(page.admitStart(link))
        assertTrue(page.admitCommit(link))
        assertTrue(page.admitCommit(email))
        assertFalse(page.admitCommit(query))
        assertFalse(page.admitCommit("https://other.example/"))
        assertFalse(page.admitCommit("$callback?code=ok&state=ok"))
        assertFalse(page.admitCommit("file:///data"))
        page.finish()
        assertFalse(page.admitRequest(link, true, "GET"))
        assertFalse(page.admitStart(link))
        assertTrue(page.admitStart(home))
        assertTrue(page.admitCommit(home))
        assertFalse(page.admitCommit(link))
        assertFalse(page.admitCommit(email))
        assertFalse(CloudPagePolicy(config, link).admitRequest(link, true, "POST"))
    }

    @Test fun warmAndColdReplayAreDeniedEvenAfterSignOutAndNoRawLinkIsSaved() {
        val queue = links()
        assertFalse(queue.canOffer(link, true, false))
        assertTrue(queue.canOffer(link, false, false))
        assertFalse(file.exists())
        assertTrue(queue.confirm(link, false))
        assertFalse(queue.canOffer(query, false, false))
        assertFalse(links().confirm(link, false)) // Rebuilt before the first load finishes.
        queue.finish()
        assertFalse(queue.canOffer(link, false, false))
        assertTrue(links().confirm(query, false))
        assertFalse(links().confirm(query, false))
        assertEquals(listOf(digest(link), digest(query)), file.readLines())
        file.writeText("bad")
        assertFalse(links().confirm(link, false))
        assertTrue(file.delete())
        assertTrue(file.mkdir())
        assertFalse(links().confirm(query, false))
    }

    @Test fun retryOnlyAfterInitialConnectionFailure() {
        for (code in listOf(WebViewClient.ERROR_HOST_LOOKUP, WebViewClient.ERROR_CONNECT)) {
            val queue = links()
            assertTrue(queue.confirm(link, false))
            queue.failed(email, false, code)
            assertTrue(links().canOffer(link, false, false))
        }
        for ((index, failure) in listOf(
            Triple(email, false, WebViewClient.ERROR_FAILED_SSL_HANDSHAKE),
            Triple(email, false, WebViewClient.ERROR_TIMEOUT),
            Triple(home, false, WebViewClient.ERROR_CONNECT),
            Triple(email, true, WebViewClient.ERROR_CONNECT),
        ).withIndex()) {
            val url = "$link$index"
            val queue = links()
            assertTrue(queue.confirm(url, false))
            queue.failed(failure.first, failure.second, failure.third)
            assertFalse(links().canOffer(url, false, false))
        }
    }

    @Test fun asynchronousSetRotationAndRevocationFlushWithoutAnotherNavigation() {
        val config = config()
        val current = "${home}area/private"
        assertEquals(setOf(home, start, callback, email, current), config.cookiePaths("$current?query#private"))
        assertEquals(config.cookiePaths(null), config.cookiePaths("https://foreign.example/"))
        var jar = emptyMap<String, String>()
        var disk = jar
        var writes = 0
        val watch = CloudCookieWatch({ config.cookiePaths(current) }, { jar[it] }) {
            disk = jar
            writes++
        }
        watch.check(force = true)
        for (path in listOf(current, email, home)) {
            for (value in listOf("new", "rotated", null)) {
                jar = if (value == null) emptyMap() else mapOf(path to value)
                val before = writes
                watch.check()
                assertEquals(jar, disk)
                watch.check()
                assertEquals(before + 1, writes)
            }
        }
        watch.check(force = true)
        assertEquals(11, writes)
    }
}
