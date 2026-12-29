package app.beside.helper

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.SpeechRecognizer.ERROR_NO_MATCH
import android.speech.SpeechRecognizer.ERROR_SPEECH_TIMEOUT
import android.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

/**
 * Hears one request. It starts only when the person presses the button and ends
 * when they stop talking. Our server turns the recording into words (Whisper);
 * if that doesn't work, the phone's own speech service does it from then on.
 */
class Listener(private val context: Context, private val scope: CoroutineScope, private val words: suspend (wav: String) -> String) {
    interface Heard {
        fun level(l: Float)
        /** They have finished, and the words are on their way. */
        fun working()
        fun words(text: String)
        /** true: we listened and heard nothing. false: this phone can't listen just now. */
        fun nothing(listened: Boolean)
        fun trouble(code: String)
    }

    private var job: Job? = null
    private var mic: SpeechRecognizer? = null
    private var phoneOnly = false
    @Volatile private var enough = false

    fun allowed() = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    fun start(lang: String, heard: Heard) {
        cancel()
        if (!allowed()) return heard.nothing(false)
        if (phoneOnly) phone(lang, heard) else record(heard)
    }

    fun finish() { enough = true; mic?.stopListening() }
    fun cancel() { job?.cancel(); job = null; mic?.destroy(); mic = null }

    // ---- our own recording --------------------------------------------------------
    private fun record(heard: Heard) {
        enough = false
        job = scope.launch {
            val ear = Ear()
            val sound = try { withContext(Dispatchers.IO) { take(ear) { l -> scope.launch { if (job?.isActive == true) heard.level(l) } } } }
                catch (_: IllegalStateException) { return@launch heard.nothing(false) }
            if (!ear.spoken) return@launch heard.nothing(true)
            heard.working()
            try { words(Base64.encodeToString(wav(sound), Base64.NO_WRAP)).let { if (it.isEmpty()) heard.nothing(true) else heard.words(it) } }
            catch (e: Trouble) {
                if (e.code != "offline" && SpeechRecognizer.isRecognitionAvailable(context)) phoneOnly = true
                heard.trouble(e.code)
            }
        }
    }

    @SuppressLint("MissingPermission")   // start() has checked
    private suspend fun take(ear: Ear, level: (Float) -> Unit): ByteArray {
        val size = maxOf(AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), RATE)
        val r = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size)
        val out = ByteArrayOutputStream()
        try {
            check(r.state == AudioRecord.STATE_INITIALIZED)
            r.startRecording()
            val part = ShortArray(RATE / 10)
            val bytes = ByteBuffer.allocate(part.size * 2).order(ByteOrder.LITTLE_ENDIAN)
            while (kotlin.coroutines.coroutineContext.isActive && !enough && !ear.finished) {
                val n = r.read(part, 0, part.size)
                check(n > 0)
                var e = 0.0
                for (i in 0 until n) e += part[i].toDouble() * part[i]
                val loud = sqrt(e / n).toFloat()
                ear.hear(loud)
                level((loud / 3500).coerceIn(0f, 1f))
                bytes.clear(); for (i in 0 until n) bytes.putShort(part[i])
                out.write(bytes.array(), 0, n * 2)
            }
        } finally { r.release() }
        return out.toByteArray()
    }

    // ---- the phone's own speech service ----------------------------------------------
    private fun phone(lang: String, heard: Heard) {
        if (!SpeechRecognizer.isRecognitionAvailable(context)) return heard.nothing(false)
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

    companion object {
        const val RATE = 16000

        fun wav(pcm: ByteArray): ByteArray = ByteBuffer.allocate(44 + pcm.size).order(ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray()); putInt(36 + pcm.size); put("WAVEfmt ".toByteArray()); putInt(16)
            putShort(1); putShort(1); putInt(RATE); putInt(RATE * 2); putShort(2); putShort(16)
            put("data".toByteArray()); putInt(pcm.size); put(pcm)
        }.array()
    }
}

/** Decides from the loudness of each tenth of a second whether someone spoke, and when they have finished. */
class Ear {
    private var room = 150f
    private var all = 0
    private var loud = 0
    private var quiet = 0
    /** Whisper makes up sentences when given silence, so silence is never sent. */
    val spoken get() = loud >= 3
    // Older people pause for longer in the middle of a sentence.
    val finished get() = all >= 450 || if (spoken) quiet >= 18 else all >= 80

    fun hear(level: Float) {
        all++
        if (level > maxOf(room * 3, 250f)) { loud++; quiet = 0 } else quiet++
        room = if (level < room) maxOf(level, 20f) else room + (level - room) * 0.01f
    }
}
