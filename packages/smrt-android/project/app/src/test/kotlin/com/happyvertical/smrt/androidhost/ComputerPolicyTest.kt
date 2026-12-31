package com.happyvertical.smrt.androidhost

import com.happyvertical.smrt.androidhost.ComputerPolicy.Screen
import com.happyvertical.smrt.androidhost.ComputerPolicy.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComputerPolicyTest {
    @Test
    fun onlyTheTwoUnpairedStatesAskForACode() {
        val screens = State.entries.associateWith { ComputerPolicy.screen(it, pairing = false) }
        assertEquals(
            mapOf(
                State.NONE to Screen.PAIR,
                State.CONNECTING to Screen.SEARCHING,
                State.CONNECTED to Screen.PAGE,
                State.OFFLINE to Screen.OFFLINE,
                State.REMOVED to Screen.PAIR,
            ),
            screens,
        )
        assertEquals(Screen.STARTING, ComputerPolicy.screen(null, pairing = false))
        assertEquals(Screen.PAIRING, ComputerPolicy.screen(State.NONE, pairing = true))
        assertNull(State.of("something new"))
        assertEquals(State.OFFLINE, State.of("offline"))
    }

    @Test
    fun whoHasDataHereIsNotAsked() {
        assertNull(ComputerPolicy.place(null, hasData = false))
        assertEquals(Place.PHONE, ComputerPolicy.place(null, hasData = true))
        assertEquals(Place.COMPUTER, ComputerPolicy.place("COMPUTER", hasData = true))
        assertEquals(Place.PHONE, ComputerPolicy.place("PHONE", hasData = false))
    }

    @Test
    fun everyProblemHasWords() {
        assertEquals(R.string.pair_used, ComputerPolicy.problem("code_used"))
        assertEquals(R.string.pair_expired, ComputerPolicy.problem("code_expired"))
        assertEquals(R.string.pair_offline, ComputerPolicy.problem("computer_offline"))
        assertEquals(R.string.pair_failed, ComputerPolicy.problem("anything"))
    }

    @Test
    fun otherQrCodesAreIgnored() {
        val part = "A".repeat(20)
        assertTrue(ComputerPolicy.isCode("$part.$part.$part\n"))
        assertFalse(ComputerPolicy.isCode("https://example.com/menu"))
        assertFalse(ComputerPolicy.isCode("$part.$part"))
        assertFalse(ComputerPolicy.isCode(null))
    }
}
