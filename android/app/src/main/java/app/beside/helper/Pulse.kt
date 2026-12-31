package app.beside.helper

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.View
import android.graphics.drawable.Drawable

/**
 * The small button at the edge of the screen. It shows what Beside is doing:
 * a microphone, a circle that grows with the voice, or a line going round
 * while it works, with a square in the middle and the word for it, to stop it.
 */
class Bubble(context: Context) : View(context) {
    enum class Mode { IDLE, LISTENING, WORKING }
    private val u = resources.displayMetrics.density
    private fun pen(c: Int, width: Float) = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = width * u; color = context.getColor(c); strokeCap = Paint.Cap.ROUND }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = context.getColor(R.color.touch) }
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = context.getColor(R.color.ink) }
    private val edge = pen(R.color.ink, 2.5f)
    private val track = pen(R.color.ink, 6f)
    private val line = pen(R.color.touch, 4f)
    private val arc = pen(R.color.ink, 3.5f)
    private val halo = Paint(fill).apply { alpha = 110 }
    private val mic: Drawable = context.getDrawable(R.drawable.mic)!!
    var mode = Mode.IDLE
        set(v) { field = v; level = 0f; alpha = if (v == Mode.IDLE) 0.88f else 1f; invalidate() }
    /** What the button does, written next to the square while it works. */
    var word = ""
    var pen = Paint()
    /** The square is at the edge of the screen, and the word on the inside. */
    var onLeft = false
    /** How much wider the button is with the word. */
    val more get() = if (mode == Mode.WORKING && word.isNotEmpty()) (pen.measureText(word) + 16 * u).toInt() else 0
    var level = 0f
        set(v) { field = if (v == 0f) 0f else field + (v - field) * 0.5f; invalidate() }

    override fun onDraw(c: Canvas) {
        val y = height / 2f; val r = 23 * u
        val x = if (onLeft) height / 2f else width - height / 2f
        if (more > 0) {
            val far = if (onLeft) width - 3 * u else 3 * u
            val pill = RectF(minOf(x, far), y - r, maxOf(x, far), y + r).apply { if (onLeft) left -= r else right += r }
            c.drawRoundRect(pill, r, r, fill); c.drawRoundRect(pill, r, r, edge)
            // The same distance to the round end as to the circle that turns.
            c.drawText(word, if (onLeft) x + 27 * u else far + 18 * u, y - (pen.ascent() + pen.descent()) / 2, pen)
        }
        if (mode == Mode.LISTENING) c.drawCircle(x, y, r + 8 * u * level, halo)
        if (more == 0) c.drawCircle(x, y, r, fill)
        if (mode == Mode.WORKING) {
            val still = !ValueAnimator.areAnimatorsEnabled()
            val turn = if (still) 0f else (System.nanoTime() / 1_000_000 % 1100) / 1100f * 360
            if (more > 0) c.drawArc(x - 16 * u, y - 16 * u, x + 16 * u, y + 16 * u, turn, 110f, false, arc)
            else {
                c.drawCircle(x, y, r + 3 * u, track)
                c.drawArc(x - r - 3 * u, y - r - 3 * u, x + r + 3 * u, y + r + 3 * u, turn, 110f, false, line)
            }
            c.drawRoundRect(x - 7 * u, y - 7 * u, x + 7 * u, y + 7 * u, 2 * u, 2 * u, ink)
            if (!still && isAttachedToWindow) postInvalidateOnAnimation()
        } else {
            c.drawCircle(x, y, r, edge)
            val m = (13 * u).toInt()
            mic.setBounds(x.toInt() - m, y.toInt() - m, x.toInt() + m, y.toInt() + m)
            mic.draw(c)
        }
    }
}

/** The ring, drawn over the other app. Touches go straight through it. */
class Ring(context: Context) : View(context) {
    private val u = resources.displayMetrics.density
    private fun pen(color: Int, width: Float) = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; this.color = color; strokeWidth = width * u }
    // Dark, bright, dark: visible on a white page, a black one and a photograph.
    private val dark = pen(Color.parseColor("#111111"), 13f)
    private val bright = pen(context.getColor(R.color.touch), 7f)
    private var at = RectF()
    private var grow = 0f
    private var anim: ValueAnimator? = null

    /** [target] in screen pixels. */
    fun point(target: Box) {
        val pad = 9 * u
        at = RectF(target.x - pad, target.y - pad, target.right + pad, target.bottom + pad)
        anim?.cancel()
        grow = 0f
        if (ValueAnimator.areAnimatorsEnabled()) anim = ValueAnimator.ofFloat(26f, 0f, 5f, 0f, 5f, 0f, 5f, 0f).apply {
            duration = 5600; addUpdateListener { grow = it.animatedValue as Float * u; invalidate() }; start()
        }
        invalidate()
    }

    override fun onDraw(c: Canvas) {
        // The ring stays on the screen when the thing is right at the edge.
        val edge = 7 * u
        val here = IntArray(2).also(::getLocationOnScreen)
        val r = RectF(at).apply { offset(-here[0].toFloat(), -here[1].toFloat()); inset(-grow, -grow); intersect(edge, edge, width - edge, height - edge) }
        c.drawRoundRect(r, 20 * u, 20 * u, dark)
        c.drawRoundRect(r, 20 * u, 20 * u, bright)
    }

    override fun onDetachedFromWindow() { anim?.cancel(); super.onDetachedFromWindow() }
}
