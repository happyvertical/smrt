package com.happyvertical.smrt.androidhost

import org.json.JSONObject
import org.junit.Assert.assertEquals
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
}
