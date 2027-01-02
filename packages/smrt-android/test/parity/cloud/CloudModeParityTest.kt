package com.happyvertical.smrt.androidcloud

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CloudModeParityTest {
    @get:Rule val temporary = TemporaryFolder()
    private val fixture = JSONObject(checkNotNull(javaClass.getResourceAsStream("/mobile-modes.json"))
        .bufferedReader().use { it.readText() })
    private val endpoints = fixture.getJSONObject("cloud")
    private val config = with(endpoints) {
        CloudBrowserConfiguration(getString("home"), getString("signIn"), getString("authorization"), getString("callback"))
    }

    @Test fun onlyOrdinaryHostedPagesStayInTheCloudView() {
        val pages = fixture.getJSONObject("pages")
        check(pages.keys().asSequence().any { pages.getString(it) == "cloud" })
        for (url in pages.keys()) {
            assertEquals(url, pages.getString(url) == "cloud", CloudPagePolicy(config, null).canDisplay(url))
        }
    }

    @Test fun warmAndColdBrowserReturnsAreSingleUse() {
        val cases = fixture.getJSONArray("returns")
        check(cases.length() > 0)
        for (index in 0 until cases.length()) {
            val test = cases.getJSONObject(index)
            val store = FileBrowserReturnStore(temporary.newFolder().resolve("pending"))
            val now = 100000L
            var flow = CloudBrowserFlow(config, store, now)
            assertTrue(flow.start(now))
            assertTrue(flow.prepareHandoff(fixture.getString("handoff"), now))
            val returned = now + 1000 * test.getLong("seconds")
            if (test.getBoolean("cold")) flow = CloudBrowserFlow(config, store, returned)
            val url = test.optString("callback", endpoints.getString("callback")) + "?" + test.getString("query")
            assertEquals(url, test.getBoolean("load"), flow.accept(url, returned))
            assertFalse(url, flow.accept(url, returned))
        }
    }
}
