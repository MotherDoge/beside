package app.beside.helper

import android.graphics.Rect

/** Where the words go: beside the button, and never over the thing the person has to touch. */
object Place {
    /**
     * [free] is the screen without the status bar, the navigation bar and the
     * keyboard. Returns the top of a panel [h] high whose middle would like to be at [middle].
     */
    fun top(free: Rect, middle: Int, h: Int, target: Rect?, gap: Int): Int {
        val want = (middle - h / 2).coerceIn(free.top, maxOf(free.top, free.bottom - h))
        if (target == null || want + h <= target.top - gap || want >= target.bottom + gap) return want
        val above = target.top - gap - h
        val below = target.bottom + gap
        val canAbove = above >= free.top
        val canBelow = below + h <= free.bottom
        return when {
            canAbove && canBelow -> if (want - above < below - want) above else below
            canAbove -> above
            canBelow -> below
            // Something as tall as the page. Stay in the larger part, at the edge.
            target.top - free.top > free.bottom - target.bottom -> free.top
            else -> maxOf(free.top, free.bottom - h)
        }
    }
}
