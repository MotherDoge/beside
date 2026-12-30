package app.beside.helper

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SessionTest {
    private val look = Look(100, 200, 1f, "Mail", null, listOf(Element(7, "button", "Send", Box(1, 2, 30, 40))))
    private fun step(kind: String, say: String = kind, careful: Boolean = false, id: Int? = null, open: Open? = null) =
        Step(kind, say, null, null, careful, open, targetId = id)

    private class Rig(scope: TestScope, val answers: ArrayDeque<Any>, look: Look?) {
        val asked = mutableListOf<Question>()
        val shown = mutableListOf<Showing>()
        val did = mutableListOf<String>()
        var how = "done"
        var hold: CompletableDeferred<Unit>? = null
        var moved = CompletableDeferred<Unit>()
        val session = Session(CoroutineScope(UnconfinedTestDispatcher(scope.testScheduler)), look = { look },
            think = { q -> asked += q; when (val a = answers.removeFirst()) { is Step -> a; else -> throw a as Exception } },
            act = { s, _ -> hold?.await(); did += s.say; how }, watch = { moved.await(); moved = CompletableDeferred() }, show = { shown += it })
        val last get() = shown.last()
    }
    private fun TestScope.rig(vararg a: Any, look: Look? = this@SessionTest.look) = Rig(this, ArrayDeque(a.toList()), look)

    @Test fun `does the whole job by itself and knows what it did`() = runTest {
        val r = rig(step("open", "Opening Mail", open = Open("app", "Mail")), step("tap", "Going on", id = 7), step("done", "Your mail is open"))
        r.session.ask("read my mail")
        assertEquals(listOf("Opening Mail", "Going on"), r.did)
        assertEquals("Your mail is open", (r.last as Showing.Shown).step.say)
        assertEquals(listOf(Past("Opening Mail", "open app Mail: done"), Past("Going on", "tap \"Send\": done")), r.asked[2].history)
        assertTrue(Showing.Working("Opening Mail") in r.shown)
    }

    @Test fun `what it noted on a screen stays with the job`() = runTest {
        val r = rig(step("tap", "Looking", id = 7).copy(note = "Frontier $158"), step("tap", "Choose it?", careful = true, id = 7).copy(note = "United $177"), step("done"))
        r.session.ask("cheapest flight"); r.session.no()
        assertEquals(listOf("Frontier $158", "United $177"), r.asked[2].history.map { it.note })
    }

    @Test fun `sending waits for a yes`() = runTest {
        val r = rig(step("tap", "Send it to Ana?", careful = true, id = 7), step("done"))
        r.session.ask("x")
        assertTrue(r.last is Showing.Confirm)
        assertTrue(r.did.isEmpty())
        r.session.yes()
        assertEquals(listOf("Send it to Ana?"), r.did)
        assertEquals("they said yes, tap \"Send\": done", r.asked[1].history.single().result)
        r.session.yes()   // a second touch does nothing
        assertEquals(1, r.did.size)
    }

    @Test fun `a no is a no`() = runTest {
        val r = rig(step("tap", "Send it?", careful = true, id = 7), step("ask", "What shall I do?"))
        r.session.ask("x"); r.session.no(); r.session.yes()
        assertTrue(r.did.isEmpty())
        assertEquals("they said no, so it was not done", r.asked[1].history.single().result)
    }

    @Test fun `Android's own install and permission pages always wait for a yes`() = runTest {
        val r = rig(step("tap", "Going on", id = 7), look = Look(1, 1, 1f, "x", null, emptyList(), guarded = true))
        r.session.ask("x")
        assertTrue(r.last is Showing.Confirm)
        assertTrue(r.did.isEmpty())
    }

    @Test fun `stop stops, even in the middle of something`() = runTest {
        val r = rig(step("tap", id = 7), step("tap", id = 7), step("answer"))
        r.hold = CompletableDeferred()
        r.session.ask("first"); r.session.stop()
        r.hold!!.complete(Unit)
        assertEquals(Showing.Idle, r.last)
        assertEquals(1, r.asked.size)
        assertTrue(r.did.isEmpty())
        r.hold = null
        r.session.ask("second")
        assertEquals("second", r.asked[1].task)
        assertTrue(r.asked[1].history.isEmpty())
    }

    @Test fun `does not go on for ever`() = runTest {
        val r = rig(*Array(60) { step("scroll") })
        r.session.ask("x")
        assertEquals(40, r.did.size)
        assertEquals(Showing.Error("stuck"), r.last)
    }

    @Test fun `leaves a password to the person, then goes on`() = runTest {
        val r = rig(step("yours", "Write your password", id = 7), step("done"))
        r.session.ask("x")
        assertEquals("yours", (r.last as Showing.Shown).step.kind)
        assertTrue(r.did.isEmpty())
        r.moved.complete(Unit)
        assertEquals("done", (r.last as Showing.Shown).step.kind)
    }

    @Test fun `speaking stops it from moving on, and it remembers what it was doing`() = runTest {
        val r = rig(step("yours"), step("answer"))
        r.session.ask("x"); r.session.pause(); r.moved.complete(Unit)
        assertEquals(1, r.asked.size)
        r.session.reply("where is it?")
        assertEquals("where is it?", r.asked[1].said)
        assertEquals("they said: where is it?", r.asked[1].history[0].result)
    }

    @Test fun `explains trouble and tries again`() = runTest {
        val r = rig(Trouble("offline"), step("answer"))
        r.session.ask("x")
        assertEquals(Showing.Error("offline"), r.last)
        r.session.retry()
        assertEquals("answer", (r.last as Showing.Shown).step.kind)
    }

    // ---- hearing ------------------------------------------------------------------
    private fun ear(vararg parts: Pair<Int, Float>) = Ear().apply { for ((n, l) in parts) repeat(n) { if (!finished) hear(l) } }

    @Test fun `hears when someone has finished`() {
        assertFalse(ear(5 to 60f, 20 to 2000f, 12 to 60f).finished)          // a pause in the middle
        assertTrue(ear(5 to 60f, 20 to 2000f, 18 to 60f).let { it.finished && it.spoken })
        assertTrue(ear(80 to 60f).let { it.finished && !it.spoken })           // silence is never sent
        assertTrue(ear(20 to 400f, 30 to 5000f, 60 to 400f).let { it.finished && it.spoken })   // a noisy room
        assertTrue(ear(900 to 5000f).finished)
    }
}
