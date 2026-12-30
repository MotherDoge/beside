package app.beside.helper

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

sealed interface Showing {
    data object Idle : Showing
    /** Busy with this, or with looking when there are no words yet. [far]: on the computer, here and below. */
    data class Working(val doing: String?, val far: Boolean = false) : Showing
    /** Something for the person: an answer, a question, a warning, the end, or a step only they can do. */
    data class Shown(val step: Step, val look: Look?, val far: Boolean = false) : Showing
    /** Nothing happens until they say yes. */
    data class Confirm(val step: Step, val far: Boolean = false) : Showing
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
    /** Is there a computer to pass a job to? */
    private val linked: () -> Boolean = { false },
    private val computer: suspend (Order) -> Far = { throw Trouble("computer_unknown") },
) {
    private var job: Job? = null
    private var task: String? = null
    private val history = mutableListOf<Past>()
    private var lastSaid: String? = null
    private var seen: Look? = null
    private var alone = 0
    private var doing: String? = null
    private var asking = false
    /** The job is on the computer: what is still to be said to it, and the number of what it showed last. */
    private var order: Order? = null
    /** The job the computer was given, in case it has forgotten it. */
    private var given: Order? = null
    private var seq = 0
    var step: Step? = null
        private set

    fun ask(question: String) { clear(); task = question; next() }

    fun reply(said: String) {
        if (task == null) return ask(said)
        if (order != null) return far(Order("reply", said))
        record("they said: $said"); next(said)
    }

    fun yes() {
        if (order != null) return far(Order("yes", at = seq))
        val s = step ?: return
        if (!asking) return
        asking = false; alone = 0
        run { carryOut(s, "they said yes, ") ; follow(null) }
    }
    fun no() { if (order != null) far(Order("no", at = seq)) else if (asking) { record("they said no, so it was not done"); next("No, don't do that.") } }
    fun did() { if (order != null) return far(Order("did", at = seq)); record("they say they did it"); next() }
    fun retry() { order?.let { far(it) } ?: next(lastSaid) }
    /** The person has started to speak or write: don't move on under their hands. */
    fun pause() { job?.cancel(); job = null }
    fun stop() {
        val there = order != null
        clear(); show(Showing.Idle)
        // Not part of the job, so nothing calls it off. If it can't be reached, the computer stops by itself.
        if (there) scope.launch { try { computer(Order("stop")) } catch (_: Trouble) {} }
    }

    private fun clear() { pause(); task = null; history.clear(); step = null; seen = null; lastSaid = null; doing = null; alone = 0; asking = false; order = null; given = null }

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
                s = think(Question(what, said, history.toList(), seen, linked()))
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
                s.kind == "computer" -> return onComputer(Order("ask", s.typeText ?: what))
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

    private fun far(o: Order) { order = o; run { onComputer(o) } }

    /** Gives the order, and then shows here what is going on there, until it is over. */
    private suspend fun onComputer(first: Order) {
        order = first
        if (first.what == "ask") given = first
        show(Showing.Working(null, true))
        var shown = -1
        while (true) {
            val f = try { computer(order!!) } catch (e: Trouble) { return show(Showing.Error(e.code)) }
            val sent = order!!
            seq = f.seq
            if (f.refused) return show(Showing.Error(f.code ?: "busy"))
            // Beside was closed and opened again there.
            if (f.view == "rest" && sent.what == "retry" && given != null) { order = given; continue }
            order = Order("look")
            if (f.seq != shown) {
                shown = f.seq
                val s = Step(f.view, f.say.orEmpty(), null, null, false, null)
                when (f.view) {
                    "working" -> show(Showing.Working(f.say, true))
                    "confirm" -> show(Showing.Confirm(s, true))
                    "error" -> { order = Order("retry"); return show(Showing.Error(f.code ?: "busy")) }
                    "rest" -> { clear(); return show(Showing.Idle) }
                    else -> show(Showing.Shown(s, null, true))
                }
                if (f.view in OVER) return
            }
            delay(700)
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
        /** Nothing more comes after these. */
        val OVER = setOf("done", "answer", "danger")
        const val MOST = 40
    }
}
