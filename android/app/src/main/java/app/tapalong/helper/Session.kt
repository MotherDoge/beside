package app.tapalong.helper

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

sealed interface Showing {
    data object Idle : Showing
    data class Thinking(val asked: String) : Showing
    /** A step, an answer, a warning or the end: [Step.kind] says which. */
    data class Shown(val step: Step, val look: Look?) : Showing
    data class Error(val code: String) : Showing
}

/** One request for help, from the question to "all done". The twin of desktop/src/lib/session.js. */
class Session(
    private val scope: CoroutineScope,
    private val look: suspend () -> Look?,
    private val think: suspend (Question) -> Step,
    /** Returns when the person has done something and the screen has settled. */
    private val watch: suspend (Step, Look) -> Unit,
    private val show: (Showing) -> Unit,
) {
    private var job: Job? = null
    private var task: String? = null
    private val history = mutableListOf<Past>()
    private var lastSaid: String? = null
    private var autoLooks = 0
    var step: Step? = null
        private set

    fun ask(question: String) { clear(); task = question; next() }

    fun reply(said: String) {
        if (task == null) return ask(said)
        record("they said: $said"); next(said)
    }

    fun did() { record("they say they did it"); next() }
    fun opened(ok: Boolean) { record(if (ok) "they pressed the button and it opened" else "it could not be opened"); next() }
    fun notFound() { record("they could not find it"); next("I can't find it.") }
    fun retry() = next(lastSaid)
    /** The person has started to speak or write: don't move on under their hands. */
    fun pause() { job?.cancel(); job = null }
    fun stop() { clear(); show(Showing.Idle) }

    private fun clear() { job?.cancel(); job = null; task = null; history.clear(); step = null; lastSaid = null; autoLooks = 0 }

    private fun record(result: String, person: Boolean = true) {
        step?.let { history += Past(it.say, result) }
        step = null
        if (person) autoLooks = 0
    }

    private fun next(said: String? = null) {
        val what = task ?: return
        job?.cancel()
        lastSaid = said
        job = scope.launch { follow(what, said) }
    }

    private suspend fun follow(what: String, firstSaid: String?) {
        var said = firstSaid
        while (true) {
            val seen: Look?
            val s: Step
            try {
                // Look first: the "thinking" card would otherwise be in the picture.
                seen = look()
                show(Showing.Thinking(said ?: what))
                s = think(Question(what, said, history.toList(), seen))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                show(Showing.Error((e as? Trouble)?.code ?: "busy"))
                return
            }
            step = s
            show(Showing.Shown(s, seen))
            // Looking again by itself is a kindness, not something to do for ever.
            if (seen == null || s.kind !in MOVES_ON || s.open != null || autoLooks >= 4) return
            watch(s, seen)
            autoLooks++
            record("the screen changed after this", person = false)
            said = null
            lastSaid = null
        }
    }

    private companion object { val MOVES_ON = setOf("tap", "scroll", "wait") }
}
