package app.beside.helper

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * Does one action on the phone and says in a few words how it went. It never
 * writes in a password box, whatever it is told.
 */
class Hands(private val service: AccessibilityService, private val opener: Opener, private val screen: () -> Rect,
            /** Lets a touch go through Beside's own windows for a moment. */
            private val aside: (Boolean) -> Unit) {
    private var last: String? = null

    suspend fun act(s: Step, look: Look?): String = when (s.kind) {
        "open" -> if (s.open != null && opener.open(s.open)) DONE else "it could not be opened"
        "back" -> global(AccessibilityService.GLOBAL_ACTION_BACK)
        "home" -> global(AccessibilityService.GLOBAL_ACTION_HOME)
        "wait" -> { delay(1200); "waited" }
        "scroll" -> scroll(s, look)
        "tap", "hold", "type" -> {
            val el = look?.elements?.find { it.id == s.targetId }
            val at = s.box?.let { b -> look?.let { b.scaled(it.scale) } }
            when {
                at == null -> "there was nothing to press at that place"
                // The person, a call or an advert may have changed the screen since Beside looked.
                el?.node != null && !same(el) -> "the screen had changed, so nothing was pressed"
                s.kind == "type" -> type(s, el?.node, at)
                else -> press(el, at, s.kind == "hold")
            }
        }
        else -> "nothing was done"
    }.also { if (s.kind != "tap") last = null }

    private fun global(what: Int) = if (service.performGlobalAction(what)) DONE else FAILED

    private fun same(e: Element): Boolean { val n = e.node!!; return n.refresh() && n.isVisibleToUser && Elements.label(n).take(160) == e.label }

    private suspend fun press(el: Element?, at: Box, long: Boolean): String {
        val node = el?.node
        val again = el != null && last == el.label
        last = el?.label
        // Asking the button itself can't miss. Some apps ignore that, so the second time it is a real touch.
        if (node != null && !again) {
            val button = generateSequence(node) { it.parent }.take(6).firstOrNull { if (long) it.isLongClickable else it.isClickable || it.isCheckable }
            if (button != null && button.performAction(if (long) ACTION_LONG_CLICK else ACTION_CLICK)) return DONE
        }
        val r = Rect(at.x, at.y, at.right, at.bottom)
        if (node != null) node.getBoundsInScreen(r)
        if (!r.intersect(screen())) return FAILED
        return if (touch(r.exactCenterX(), r.exactCenterY(), r.exactCenterX(), r.exactCenterY(), if (long) 800 else 60)) DONE else FAILED
    }

    private suspend fun type(s: Step, target: AccessibilityNodeInfo?, at: Box): String {
        val words = s.typeText ?: return "there was nothing to write"
        var box = target?.takeIf { it.isEditable }
        if (box?.isPassword == true) return PASSWORD
        if (box?.isFocused != true && box?.performAction(ACTION_CLICK) != true) touch(at.x + at.w / 2f, at.y + at.h / 2f, at.x + at.w / 2f, at.y + at.h / 2f, 60)
        delay(500)
        // A search box often opens a second one when it is pressed. The one that is ready for writing is the right one.
        val ready = service.findFocus(FOCUS_INPUT)?.takeIf { it.isEditable }
        box = ready ?: box?.takeIf { it.refresh() }
        if (box == null) return "there was no place to write there"
        if (box.isPassword) return PASSWORD
        if (!box.performAction(ACTION_SET_TEXT, Bundle().apply { putCharSequence(ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, words) })) return FAILED
        if (!s.submit) return DONE
        delay(300)
        return if (Build.VERSION.SDK_INT >= 30 && box.refresh() && box.performAction(AccessibilityAction.ACTION_IME_ENTER.id)) DONE
            else "it was written, but Enter could not be pressed"
    }

    private suspend fun scroll(s: Step, look: Look?): String {
        val r = screen()
        s.box?.let { b -> look?.let { b.scaled(it.scale) } }?.let { val t = Rect(it.x, it.y, it.right, it.bottom); if (t.intersect(r) && t.width() > r.width() / 3 && t.height() > r.height() / 5) r.set(t) }
        // Away from the edges, where a swipe means "back" or "home".
        r.inset(r.width() / 6, r.height() / 5)
        val x = r.exactCenterX(); val y = r.exactCenterY(); val (l, t, e, b) = listOf(r.left, r.top, r.right, r.bottom).map(Int::toFloat)
        val ok = when (s.direction) {
            "up" -> touch(x, t, x, b, 350)
            "left" -> touch(l, y, e, y, 350)
            "right" -> touch(e, y, l, y, 350)
            else -> touch(x, b, x, t, 350)
        }
        return if (ok) DONE else FAILED
    }

    private suspend fun touch(x: Float, y: Float, x2: Float, y2: Float, ms: Long): Boolean {
        aside(true)
        try {
            delay(60)
            val path = Path().apply { moveTo(x, y); if (x != x2 || y != y2) lineTo(x2, y2) }
            val g = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, ms)).build()
            return suspendCancellableCoroutine { c ->
                val sent = service.dispatchGesture(g, object : AccessibilityService.GestureResultCallback() {
                    override fun onCompleted(d: GestureDescription?) { if (c.isActive) c.resume(true) }
                    override fun onCancelled(d: GestureDescription?) { if (c.isActive) c.resume(false) }
                }, null)
                if (!sent && c.isActive) c.resume(false)
            }
        } finally { aside(false) }
    }

    private companion object {
        const val DONE = "done"
        const val FAILED = "the phone did not let Beside do that"
        const val PASSWORD = "that is a password box, and only they may fill it in"
    }
}
