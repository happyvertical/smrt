package com.happyvertical.smrt.android

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** One utterance per call. Cancelling the caller's job stops capture. */
class AndroidSpeechTranscriber(private val context: Context) {
    class Failure(val code: Int) : Exception("Speech recognition failed ($code)")

    /** Device support and permission are independent. No network-capable recognizer fallback. */
    fun isAvailable(): Boolean = Build.VERSION.SDK_INT >= 31 &&
        SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

    suspend fun listen(locale: String, onPartial: ((String) -> Unit)? = null): String =
        withContext(Dispatchers.Main.immediate) {
            if (Build.VERSION.SDK_INT < 31 || !isAvailable()) error("On-device speech unavailable")
            if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                throw Failure(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS)
            }
            val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
            recognize(onPartial, start = { listener ->
                recognizer.setRecognitionListener(listener)
                recognizer.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale)
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, onPartial != null)
                })
            }, release = {
                try { recognizer.cancel() } finally { recognizer.destroy() }
            })
        }
}

internal suspend fun recognize(
    onPartial: ((String) -> Unit)?,
    start: (RecognitionListener) -> Unit,
    release: () -> Unit,
): String = try {
    suspendCancellableCoroutine { result ->
        start(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEndOfSpeech() = Unit
            override fun onEvent(eventType: Int, params: Bundle?) = Unit

            override fun onPartialResults(partialResults: Bundle?) {
                if (result.isActive && onPartial != null) transcript(partialResults)?.let(onPartial)
            }

            override fun onResults(results: Bundle?) {
                if (!result.isActive) return
                val text = transcript(results)
                if (text == null) onError(SpeechRecognizer.ERROR_NO_MATCH) else result.resume(text)
            }

            override fun onError(error: Int) {
                if (result.isActive) result.resumeWithException(AndroidSpeechTranscriber.Failure(error))
            }
        })
    }
} finally {
    release()
}

private fun transcript(results: Bundle?): String? =
    results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull { it.isNotBlank() }
