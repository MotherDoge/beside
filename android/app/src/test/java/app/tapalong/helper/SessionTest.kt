package app.tapalong.helper

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SessionTest {
    private val look = Look(100, 200, 1f, "Mail", null, emptyList())
    private fun step(kind: String, say: String = kind, open: Open? = null) = Step(kind, say, null, null, false, open)

    private class Rig(scope: TestScope, val answers: ArrayDeque<Any>, look: Look?) {
        val asked = mutableListOf<Question>()
        val shown = mutableListOf<Showing>()
        var moved = CompletableDeferred<Unit>()
        val session = Session(kotlinx.coroutines.CoroutineScope(UnconfinedTestDispatcher(scope.testScheduler)), look = { look },
            think = { q -> asked += q; when (val a = answers.removeFirst()) { is Step -> a; else -> throw a as Exception } },
            watch = { _, _ -> moved.await(); moved = CompletableDeferred() }, show = { shown += it })
        val last get() = shown.last()
    }
    private fun TestScope.rig(vararg a: Any, look: Look? = this@SessionTest.look) = Rig(this, ArrayDeque(a.toList()), look)

    @Test fun `follows along by itself when the screen changes`() = runTest {
        val r = rig(step("tap", "Touch Mail"), step("done"))
        r.session.ask("read my mail")
        r.moved.complete(Unit)
        assertEquals("done", (r.last as Showing.Shown).step.kind)
        assertEquals(listOf(Past("Touch Mail", "the screen changed after this")), r.asked[1].history)
    }

    @Test fun `stops looking by itself after four changes`() = runTest {
        val r = rig(*Array(9) { step("tap") })
        r.session.ask("x")
        repeat(8) { r.moved.complete(Unit) }
        assertEquals(5, r.asked.size)
        r.moved = CompletableDeferred()
        r.session.did()
        assertEquals(6, r.asked.size)
    }

    @Test fun `speaking stops it from moving on`() = runTest {
        val r = rig(step("tap"), step("tap"))
        r.session.ask("x")
        r.session.pause()
        r.moved.complete(Unit)
        assertEquals(1, r.asked.size)
        r.session.reply("where is it?")
        assertEquals("where is it?", r.asked[1].said)
        assertEquals("they said: where is it?", r.asked[1].history[0].result)
    }

    @Test fun `explains trouble and tries again with the same words`() = runTest {
        val r = rig(Trouble("offline"), step("answer"))
        r.session.ask("x")
        assertEquals(Showing.Error("offline"), r.last)
        r.session.retry()
        assertEquals("answer", (r.last as Showing.Shown).step.kind)
    }

    @Test fun `waits for the button when there is something to open`() = runTest {
        val r = rig(step("tap", open = Open("app", "Photos")), step("done"))
        r.session.ask("x")
        r.moved.complete(Unit)
        assertEquals(1, r.asked.size)
        r.session.opened(false)
        assertEquals("it could not be opened", r.asked[1].history[0].result)
    }

    @Test fun `stop forgets everything`() = runTest {
        val r = rig(step("tap"), step("tap"))
        r.session.ask("first"); r.session.stop()
        assertEquals(Showing.Idle, r.last)
        r.session.ask("second")
        assertTrue(r.asked[1].history.isEmpty())
        assertEquals("second", r.asked[1].task)
    }
}
