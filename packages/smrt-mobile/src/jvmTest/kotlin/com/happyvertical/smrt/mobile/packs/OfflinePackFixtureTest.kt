package com.happyvertical.smrt.mobile.packs

import com.happyvertical.smrt.mobile.contract.PackLanguage
import com.happyvertical.smrt.mobile.contract.PackLanguageBundle
import com.happyvertical.smrt.mobile.i18n.PackTextResolver
import java.security.MessageDigest
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class OfflinePackFixtureTest {
    @Serializable
    private data class Fixture(
        val manifest: String,
        val sha256: String,
        val language: PackLanguage,
        val bundles: List<PackLanguageBundle>,
        val cases: List<Case>,
    )

    @Serializable
    private data class Case(
        val key: String,
        val sourceText: String = "",
        val text: String,
        val locale: String,
        val reviewState: String,
        val fallbackReason: String,
        val safetyCritical: Boolean,
        val usedFallback: Boolean,
    )

    private val fixture = Json.decodeFromString<Fixture>(
        checkNotNull(javaClass.getResource("/offline-pack.json")).readText(),
    )

    @Test
    fun checksTheReceivedManifestBytes() {
        fun valid(payload: String): Boolean {
            val hash = MessageDigest.getInstance("SHA-256").digest(payload.encodeToByteArray()).toHexString()
            return PackIntegrityCheck().verifyManifestHash(PackIntegrity(hash = hash), fixture.sha256).valid
        }
        assertTrue(valid(fixture.manifest))
        assertFalse(valid(fixture.manifest + " "))
    }

    @Test
    fun keepsReviewProvenanceWhenFallingBack() {
        val resolver = PackTextResolver(fixture.language, fixture.bundles)
        for (expected in fixture.cases) {
            val value = resolver.resolve(expected.key, expected.sourceText)
            assertEquals(expected.text, value.text)
            assertEquals(expected.locale, value.locale)
            assertEquals(expected.reviewState, value.reviewState)
            assertEquals(expected.fallbackReason, value.fallbackReason)
            assertEquals(expected.safetyCritical, value.safetyCritical)
            assertEquals(expected.usedFallback, value.usedFallback)
        }
    }
}
