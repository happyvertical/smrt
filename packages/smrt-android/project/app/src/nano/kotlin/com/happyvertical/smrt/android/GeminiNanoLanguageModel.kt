package com.happyvertical.smrt.android

import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import kotlinx.coroutines.CancellationException

/** Never initiates a download or forwards prompts to a hosted provider. */
class GeminiNanoLanguageModel internal constructor(private val create: () -> GenerativeModel) {
    constructor() : this({ Generation.getClient() })

    enum class Availability { AVAILABLE, NOT_READY, UNAVAILABLE }

    suspend fun availability(): Availability = try {
        withClient { status(it.checkStatus()) }
    } catch (error: CancellationException) {
        throw error
    } catch (_: GenAiException) {
        Availability.UNAVAILABLE
    } catch (_: RuntimeException) {
        Availability.UNAVAILABLE
    }

    suspend fun generate(prompt: String): String = withClient { client ->
        check(status(client.checkStatus()) == Availability.AVAILABLE) { "Gemini Nano unavailable" }
        checkNotNull(client.generateContent(prompt).candidates.firstOrNull()?.text?.trim()?.ifEmpty { null }) {
            "Gemini Nano returned no text"
        }
    }

    private suspend fun <T> withClient(operation: suspend (GenerativeModel) -> T): T {
        val client = create()
        return try { operation(client) } finally { client.close() }
    }

    private fun status(value: Int) = when (value) {
        FeatureStatus.AVAILABLE -> Availability.AVAILABLE
        FeatureStatus.DOWNLOADABLE, FeatureStatus.DOWNLOADING -> Availability.NOT_READY
        else -> Availability.UNAVAILABLE
    }
}
