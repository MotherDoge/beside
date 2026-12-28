package app.tapalong.helper

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.View
import kotlin.math.PI
import kotlin.math.sin

/** Waiting and listening: one slow circle, the same shape that points at things. */
class Pulse(context: Context, private val hearing: Boolean) : View(context) {
    private val u = resources.displayMetrics.density
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 11 * u; color = context.getColor(R.color.pine) }
    private val start = System.nanoTime()
    var level = 0f
        set(v) { field += (v - field) * 0.5f; invalidate() }

    init { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }
    override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(MeasureSpec.getSize(w), (124 * u).toInt())
    override fun onDraw(c: Canvas) {
        val still = !ValueAnimator.areAnimatorsEnabled()
        val k = if (hearing) 0.72f + level * 0.28f else if (still) 1f else 0.9f + 0.1f * sin((System.nanoTime() - start) / 1e9 * 2 * PI / 2.4).toFloat()
        c.drawCircle(width / 2f, height / 2f, 48 * u * k, line)
        if (!hearing && !still && isAttachedToWindow) postInvalidateOnAnimation()
    }
}

/** The yellow ring, drawn over the other app. Touches go straight through it. */
class Ring(context: Context) : View(context) {
    private val u = resources.displayMetrics.density
    private fun pen(color: Int, width: Float) = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; this.color = color; strokeWidth = width * u }
    // Dark, yellow, dark: visible on a white page, a black one and a photograph.
    private val dark = pen(Color.parseColor("#10201C"), 13f)
    private val yellow = pen(context.getColor(R.color.yellow), 7f)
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
        c.drawRoundRect(r, 20 * u, 20 * u, yellow)
    }

    override fun onDetachedFromWindow() { anim?.cancel(); super.onDetachedFromWindow() }
}
