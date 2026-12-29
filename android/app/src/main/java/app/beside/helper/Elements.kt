package app.beside.helper

import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo

/**
 * The list of things on the screen that has words or can be touched. What is
 * written in a password box is never read, only that the box is there.
 */
object Elements {
    private const val MAX = 200

    /** [roots] are the windows, the one in front first. Boxes come out in screen pixels. */
    fun of(roots: List<AccessibilityNodeInfo>, screen: Rect): List<Element> {
        val out = mutableListOf<Element>()
        val inFront = mutableListOf<Rect>()
        for (root in roots) {
            walk(root, screen, inFront, out, 0)
            inFront += Rect().also(root::getBoundsInScreen)
        }
        return out
    }

    private fun walk(n: AccessibilityNodeInfo, screen: Rect, inFront: List<Rect>, out: MutableList<Element>, depth: Int) {
        if (out.size >= MAX || depth > 60 || !n.isVisibleToUser) return
        val r = Rect().also(n::getBoundsInScreen)
        val acts = acts(n)
        val own = own(n)
        val label = label(n)
        val shown = r.intersect(screen) && r.width() >= 4 && r.height() >= 4 && inFront.none { it.contains(r.centerX(), r.centerY()) }
        if (shown && (label.isNotEmpty() || (acts && n.childCount == 0)))
            out += Element(out.size + 1, role(n), label.take(160), Box(r.left, r.top, r.width(), r.height()), n)
        for (i in 0 until n.childCount) {
            val c = n.getChild(i) ?: continue
            val saidAlready = acts && own.isEmpty() && !(c.isClickable || c.isEditable || c.isCheckable) && c.childCount == 0
            if (!saidAlready) walk(c, screen, inFront, out, depth + 1)
        }
    }

    private fun acts(n: AccessibilityNodeInfo) = n.isClickable || n.isLongClickable || n.isEditable || n.isCheckable

    /** A button's words are often in a child: give them to the button, and don't list them twice. */
    fun label(n: AccessibilityNodeInfo): String = own(n).ifEmpty { if (acts(n)) inside(n) else "" }

    private fun own(n: AccessibilityNodeInfo): String {
        val hint = n.hintText?.toString().orEmpty()
        val text = when {
            n.isPassword -> hint
            else -> listOf(n.text, n.contentDescription, hint).firstOrNull { !it.isNullOrBlank() }?.toString().orEmpty()
        }
        return text.trim()
    }

    private fun inside(n: AccessibilityNodeInfo): String {
        val words = mutableListOf<String>()
        fun collect(x: AccessibilityNodeInfo, depth: Int) {
            if (depth > 6 || words.size >= 6) return
            for (i in 0 until x.childCount) {
                val c = x.getChild(i) ?: continue
                own(c).takeIf { it.isNotEmpty() }?.let(words::add)
                if (!c.isClickable) collect(c, depth + 1)
            }
        }
        collect(n, 0)
        return words.joinToString(", ")
    }

    private fun role(n: AccessibilityNodeInfo): String {
        val kind = n.className?.toString().orEmpty().substringAfterLast('.')
        val base = when {
            n.isPassword -> "password box"
            n.isEditable -> "text box"
            n.isCheckable -> if (n.isChecked) "switch, on" else "switch, off"
            n.isClickable -> if ("Tab" in kind) "tab" else "button"
            "Image" in kind -> "picture"
            else -> "text"
        }
        return base + (if (n.isSelected) ", selected" else "") + (if (n.isEnabled) "" else ", not available")
    }
}
