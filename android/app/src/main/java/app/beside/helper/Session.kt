package app.beside.helper

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

sealed interface Showing {
    data object Idle : Showing
    /** Busy with this, or with looking when there are no words yet. */
    data class Working(val doing: String?) : Showing
    /** Something for the person: an answer, a question, a warning, the end, or a step only they can do. */
    data class Shown(val step: Step, val look: Look?) : Showing
    /** Nothing happens until they say yes. */
    data class Confirm(val step: Step) : Showing
    data class Error(val code: String) : Showing
}

/** One request, from the question to "all done": look, choose, act, and look again. The twin of desktop/src/lib/session.js. */
class Session(
    private val scope: CoroutineScope,
    private val look: suspend () -> Look?,
    private val think: suspend (Question) -> Step,
    /** Does the action, waits for the screen to settle, and says how it went. */
    private val act: suspend (Step, Look?) -> String,
    /** Returns when the person has done something themselves and the screen has settled. */
    private val watch: suspend () -> Unit,
    private val show: (Showing) -> Unit,
) {
    private var job: Job? = null
    private var task: String? = null
    private val history = mutableListOf<Past>()
    private var lastSaid: String? = null
    private var seen: Look? = null
    private var alone = 0
    private var doing: String? = null
    private var asking = false
    var step: Step? = null
        private set

    fun ask(question: String) { clear(); task = question; next() }

    fun reply(said: String) {
        if (task == null) return ask(said)
        record("they said: $said"); next(said)
    }

    fun yes() {
        val s = step ?: return
        if (!asking) return
        asking = false; alone = 0
        run { carryOut(s, "they said yes, ") ; follow(null) }
    }
    fun no() { if (asking) { record("they said no, so it was not done"); next("No, don't do that.") } }
    fun did() { record("they say they did it"); next() }
    fun retry() = next(lastSaid)
    /** The person has started to speak or write: don't move on under their hands. */
    fun pause() { job?.cancel(); job = null }
    fun stop() { clear(); show(Showing.Idle) }

    private fun clear() { pause(); task = null; history.clear(); step = null; seen = null; lastSaid = null; doing = null; alone = 0; asking = false }

    private fun record(result: String) {
        step?.let { history += Past(it.say, result, it.note) }
        step = null; asking = false; alone = 0
    }

    private fun next(said: String? = null) { if (task != null) { lastSaid = said; doing = null; run { follow(said) } } }
    private fun run(what: suspend () -> Unit) { job?.cancel(); job = scope.launch { what() } }

    private suspend fun follow(firstSaid: String?) {
        var said = firstSaid
        while (true) {
            val what = task ?: return
            val s: Step
            try {
                show(Showing.Working(doing))
                seen = look()
                s = think(Question(what, said, history.toList(), seen))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                return show(Showing.Error((e as? Trouble)?.code ?: "busy"))
            }
            step = s
            said = null; lastSaid = null
            when {
                s.kind in ACTIONS -> {
                    if (s.careful || (seen?.guarded == true && s.kind in TOUCHES)) { asking = true; return show(Showing.Confirm(s)) }
                    // Something has gone wrong if it takes this many. Don't go on for ever at someone's expense.
                    if (++alone > MOST) return show(Showing.Error("stuck"))
                    carryOut(s, "")
                }
                s.kind == "yours" && seen != null -> {
                    show(Showing.Shown(s, seen))
                    if (++alone > MOST) return
                    watch()
                    history += Past(s.say, "the screen changed after this", s.note); step = null
                }
                else -> return show(Showing.Shown(s, seen))
            }
        }
    }

    private suspend fun carryOut(s: Step, before: String) {
        doing = s.say
        show(Showing.Working(doing))
        val how = try { act(s, seen) } catch (e: CancellationException) { throw e } catch (e: Exception) { "it did not work" }
        history += Past(s.say, "${before}${describe(s)}: $how", s.note)
        step = null
    }

    /** What was pressed, for the next choice: the words on show say only what it is for. */
    private fun describe(s: Step): String {
        val on = seen?.elements?.find { it.id == s.targetId }?.label?.takeIf { it.isNotEmpty() }?.let { "\"${it.take(60)}\"" }
            ?: s.box?.let { "the place ${it.x},${it.y},${it.w},${it.h}" }.orEmpty()
        return when (s.kind) {
            "open" -> "open ${s.open?.what} ${s.open?.value?.take(80)}"
            "type" -> "type \"${s.typeText.orEmpty().take(60)}\" in $on" + if (s.submit) " and press Enter" else ""
            "scroll" -> "scroll ${s.direction}"
            else -> "${s.kind} $on".trim()
        }
    }

    private companion object {
        val ACTIONS = setOf("open", "tap", "hold", "type", "scroll", "back", "home", "wait")
        val TOUCHES = setOf("tap", "hold", "type")
        const val MOST = 40
    }
}
