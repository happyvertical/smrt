package com.happyvertical.smrt.androidhost

import com.happyvertical.smrt.androidhost.HostPolicy.Destination
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HostPolicyTest {
    private val origin = "http://127.0.0.1:41234"

    @Test
    fun onlyTheExactOriginStaysInTheApp() {
        assertEquals(Destination.APP, HostPolicy.destination("$origin/orders?x=1", origin))
        for (url in listOf(
            "http://127.0.0.1:41235/",
            "http://localhost:41234/",
            "https://127.0.0.1:41234/",
            "http://127.0.0.1:41234@example.com/",
            "http://user@127.0.0.1:41234/",
            "https://example.com/",
            "mailto:a@example.com",
        )) {
            assertEquals(url, Destination.OUTSIDE, HostPolicy.destination(url, origin))
        }
        assertEquals(Destination.OUTSIDE, HostPolicy.destination("$origin/", null))
    }

    @Test
    fun otherSchemesAreBlocked() {
        for (url in listOf(
            "file:///data/data/x",
            "content://x/y",
            "intent://x#Intent;end",
            "javascript:alert(1)",
            "not a url",
        )) {
            assertEquals(url, Destination.BLOCKED, HostPolicy.destination(url, origin))
        }
    }

    @Test
    fun reopensOnlyOrdinaryPagesOfTheApp() {
        assertEquals("/orders?x=1", HostPolicy.pathWithin("$origin/orders?x=1#y", origin))
        assertEquals("/", HostPolicy.pathWithin(origin, origin))
        assertNull(HostPolicy.pathWithin("$origin/api/_runtime/owner-link?launch=s", origin))
        assertNull(HostPolicy.pathWithin("$origin/setup?token=s", origin))
        assertNull(HostPolicy.pathWithin("https://example.com/", origin))
        assertNull(HostPolicy.pathWithin("about:blank", origin))
        assertNull(HostPolicy.pathWithin(null, origin))
    }

    @Test
    fun acceptListsBecomeMimeTypes() {
        val typeOf = { extension: String -> mapOf("xlsx" to "application/xlsx", "png" to "image/png")[extension] }
        assertArrayEquals(arrayOf("application/xlsx"), HostPolicy.mimeTypes(arrayOf(".XLSX"), typeOf))
        assertArrayEquals(
            arrayOf("image/png", "image/*"),
            HostPolicy.mimeTypes(arrayOf(".png, image/*"), typeOf),
        )
        assertArrayEquals(arrayOf("*/*"), HostPolicy.mimeTypes(arrayOf(".png", ".unknown"), typeOf))
        assertArrayEquals(arrayOf("*/*"), HostPolicy.mimeTypes(arrayOf(""), typeOf))
        assertArrayEquals(arrayOf("*/*"), HostPolicy.mimeTypes(null, typeOf))
    }

    @Test
    fun givesUpAfterThreeFailures() {
        assertTrue(HostPolicy.shouldRestart(1))
        assertTrue(HostPolicy.shouldRestart(2))
        assertFalse(HostPolicy.shouldRestart(3))
    }
}
