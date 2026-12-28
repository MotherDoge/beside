package app.tapalong.helper

import android.graphics.Rect

/** Where the card goes: the bigger free part of the screen, above or below the thing to touch. It never covers it. */
object Place {
    data class Spot(val top: Boolean, val maxHeight: Int)

    /** [free] is the screen without the status bar, the navigation bar and the keyboard. */
    fun card(free: Rect, target: Rect?, gap: Int): Spot {
        if (target == null || target.bottom <= free.top || target.top >= free.bottom) return Spot(false, free.height() * 3 / 4)
        val above = target.top - gap - free.top
        val below = free.bottom - target.bottom - gap
        val room = maxOf(above, below)
        // Something as tall as the page, such as a list to slide: stay low and small.
        if (room < free.height() / 4) return Spot(false, free.height() / 3)
        return Spot(above > below, room)
    }
}
