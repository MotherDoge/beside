package app.tapalong.helper

import android.content.Context
import android.speech.tts.TextToSpeech
import java.util.Locale

/** The phone's own voice. A language it can't speak is shown and not read. */
class Speaker(context: Context, private val prefs: Prefs) {
    private var ready = false
    private var waiting: String? = null
    private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status ->
        ready = status == TextToSpeech.SUCCESS
        waiting?.let(::say)
        waiting = null
    }

    fun say(text: String) {
        if (!ready) { waiting = text; return }
        if (tts.setLanguage(Locale.forLanguageTag(prefs.lang)) < TextToSpeech.LANG_AVAILABLE) return
        tts.setSpeechRate(0.88f)
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "tapalong")
    }

    fun hush() { waiting = null; if (ready) tts.stop() }
    fun close() = tts.shutdown()
}
