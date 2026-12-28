package app.tapalong.helper

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.SpeechRecognizer.ERROR_NO_MATCH
import android.speech.SpeechRecognizer.ERROR_SPEECH_TIMEOUT

/** Hears one question. It starts only when the person presses the button and ends with their answer. */
class Listener(private val context: Context) {
    interface Heard {
        fun level(l: Float)
        fun words(text: String)
        /** true: we listened and heard nothing. false: this phone can't listen just now. */
        fun nothing(listened: Boolean)
    }

    private var mic: SpeechRecognizer? = null

    fun allowed() = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    fun start(lang: String, heard: Heard) {
        cancel()
        if (!allowed() || !SpeechRecognizer.isRecognitionAvailable(context)) return heard.nothing(false)
        var sofar = ""
        mic = SpeechRecognizer.createSpeechRecognizer(context).apply {
            setRecognitionListener(object : RecognitionListener {
                private fun best(b: Bundle?) = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                override fun onRmsChanged(db: Float) = heard.level(((db + 2) / 12).coerceIn(0f, 1f))
                override fun onPartialResults(b: Bundle?) { best(b).let { if (it.isNotEmpty()) sofar = it } }
                override fun onResults(b: Bundle?) = end(best(b).ifEmpty { sofar }, true)
                override fun onError(code: Int) = end(sofar, code == ERROR_NO_MATCH || code == ERROR_SPEECH_TIMEOUT)
                private fun end(text: String, listened: Boolean) {
                    if (mic == null) return
                    cancel()
                    if (text.isNotEmpty()) heard.words(text) else heard.nothing(listened)
                }
                override fun onReadyForSpeech(b: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onBufferReceived(b: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onEvent(type: Int, b: Bundle?) {}
            })
            // Older people pause for longer, so wait longer before deciding they have finished.
            startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L))
        }
    }

    fun finish() { mic?.stopListening() }
    fun cancel() { mic?.destroy(); mic = null }
}
