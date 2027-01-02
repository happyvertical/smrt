package com.happyvertical.smrt.android

import android.speech.RecognitionListener
import android.speech.SpeechRecognizer
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class SpeechTest {
    @Test fun cancellationReleasesOnceAndDiscardsLateCallbacks() = runBlocking {
        lateinit var callback: RecognitionListener
        var releases = 0
        val capture = launch(start = CoroutineStart.UNDISPATCHED) {
            recognize(null, { callback = it }, { releases++ })
        }
        capture.cancelAndJoin()
        callback.onResults(null)
        callback.onError(SpeechRecognizer.ERROR_CLIENT)
        assertEquals(1, releases)
    }

    @Test fun noMatchAndPermissionFailuresAreDistinct() = runBlocking {
        for (code in listOf(SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS)) {
            var releases = 0
            val failure = runCatching {
                recognize(null, { listener ->
                    if (code == SpeechRecognizer.ERROR_NO_MATCH) listener.onResults(null) else listener.onError(code)
                }, { releases++ })
            }.exceptionOrNull() as AndroidSpeechTranscriber.Failure
            assertEquals(code, failure.code)
            assertEquals(1, releases)
        }
    }
}
