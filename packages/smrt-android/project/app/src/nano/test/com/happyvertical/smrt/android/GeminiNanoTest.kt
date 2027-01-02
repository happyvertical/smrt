package com.happyvertical.smrt.android

import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.GenerativeModel
import com.happyvertical.smrt.android.GeminiNanoLanguageModel.Availability
import java.lang.reflect.Proxy
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GeminiNanoTest {
    @Test fun checksBeforeGenerationAndClosesEveryClient() = runBlocking {
        var status = FeatureStatus.AVAILABLE
        var closes = 0
        val type = GenerativeModel::class.java
        val model = GeminiNanoLanguageModel {
            Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { _, method, _ ->
                when (method.name) {
                    "checkStatus" -> if (status < 0) throw CancellationException() else status
                    "close" -> closes++
                    else -> error("Unexpected model call: ${method.name}")
                }
            } as GenerativeModel
        }
        assertEquals(Availability.AVAILABLE, model.availability())
        status = FeatureStatus.DOWNLOADABLE
        assertEquals(Availability.NOT_READY, model.availability())
        status = FeatureStatus.DOWNLOADING
        assertEquals(Availability.NOT_READY, model.availability())
        status = FeatureStatus.UNAVAILABLE
        assertEquals(Availability.UNAVAILABLE, model.availability())
        assertEquals("Gemini Nano unavailable", runCatching { model.generate("private") }.exceptionOrNull()?.message)
        status = -1
        assertTrue(runCatching { model.availability() }.exceptionOrNull() is CancellationException)
        assertEquals(6, closes)
    }
}
