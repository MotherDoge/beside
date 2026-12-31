package app.beside.helper

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.content.res.ColorStateList
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Locale

/**
 * The few pieces every page is made of. Yellow means "touch this", here and in
 * the ring drawn over other apps, and is used for nothing else.
 */
class Kit(val context: Context, private val prefs: Prefs, val words: Words) {
    private val density = context.resources.displayMetrics.density
    private val regular = Typeface.create(context.resources.getFont(R.font.atkinson_medium), Typeface.NORMAL)
    private val bold = Typeface.create(context.resources.getFont(R.font.atkinson_bold), Typeface.NORMAL)
    /** The person's own choice on top of the phone's, but never so big that a word doesn't fit. */
    private val scale get() = (context.resources.configuration.fontScale * prefs.size).coerceIn(1f, 1.9f)

    fun dp(v: Int) = (v * density).toInt()
    fun color(id: Int) = context.getColor(id)
    private val rtl get() = Locale.forLanguageTag(prefs.lang).let { android.text.TextUtils.getLayoutDirectionFromLocale(it) == View.LAYOUT_DIRECTION_RTL }
    fun direction(v: View) { v.layoutDirection = if (rtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR }

    fun shape(fill: Int, line: Int, lineDp: Int, radiusDp: Int): GradientDrawable = GradientDrawable().apply {
        setColor(color(fill)); setStroke(dp(lineDp), color(line)); cornerRadius = dp(radiusDp).toFloat()
    }
    private fun pressable(d: Drawable) = RippleDrawable(ColorStateList.valueOf(0x33000000), d, null)

    fun column(vararg views: View?, gap: Int = 12): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        views.filterNotNull().forEachIndexed { i, v -> addView(v, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { if (i > 0) topMargin = dp(gap) }) }
    }

    /** Two buttons side by side, or one above the other when the writing is too big for that. */
    fun pair(vararg views: View?): LinearLayout = LinearLayout(context).apply {
        val shown = views.filterNotNull()
        val side = scale <= 1.35f
        orientation = if (side) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        shown.forEachIndexed { i, v ->
            addView(v, (if (side) LinearLayout.LayoutParams(0, MATCH_PARENT, 1f) else LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)).apply {
                if (i > 0) { if (side) marginStart = dp(8) else topMargin = dp(8) }
            })
        }
    }

    private fun <T : TextView> T.style(size: Float, heavy: Boolean, ink: Int = R.color.ink) = apply {
        setTextSize(TypedValue.COMPLEX_UNIT_PX, size * density * scale)
        typeface = if (heavy) bold else regular
        setTextColor(color(ink))
        textLocale = Locale.forLanguageTag(prefs.lang)
        includeFontPadding = true
        setLineSpacing(0f, 1.12f)
        textAlignment = View.TEXT_ALIGNMENT_VIEW_START
    }

    fun title(s: String, ink: Int = R.color.ink) = TextView(context).apply { text = s; style(25f, true, ink); if (android.os.Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true }
    fun say(s: String) = TextView(context).apply { text = s; style(22f, false) }
    fun body(s: String) = TextView(context).apply { text = s; style(19f, false) }
    fun write(s: String) = TextView(context).apply {
        text = s; style(22f, true); background = shape(R.color.soft, R.color.soft, 0, 10); setPadding(dp(14), dp(10), dp(14), dp(10)); setTextIsSelectable(true)
    }

    fun act(s: String, ink: Int = R.color.line, press: () -> Unit) = Button(context).apply {
        text = s; style(19f, true, ink); isAllCaps = false; stateListAnimator = null
        background = pressable(shape(R.color.paper, ink, 2, 14))
        minHeight = dp(56); minimumHeight = dp(56); setPadding(dp(12), dp(8), dp(12), dp(8))
        gravity = Gravity.CENTER; textAlignment = View.TEXT_ALIGNMENT_CENTER
        setOnClickListener { press() }
    }

    /** One that is on or off. A screen reader says "selected" and not the name of the sign. */
    fun choice(s: String, on: Boolean, off: String = "", press: () -> Unit) = act((if (on) "✓ " else off) + s, press = press).apply { isSelected = on; contentDescription = s }

    /** Things a person could say. Not buttons: they are here to be read. */
    fun quotes(vararg s: String) = TextView(context).apply {
        text = s.joinToString("\n") { "“$it”" }; style(19f, true); setLineSpacing(dp(6).toFloat(), 1.12f)
        background = shape(R.color.soft, R.color.soft, 0, 10); setPadding(dp(14), dp(10), dp(14), dp(12))
    }

    /** The word on the round button, and how wide it is there. */
    fun onButton() = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { textSize = 17 * density * minOf(scale, 1.35f); typeface = bold; color = color(R.color.ink); textLocale = Locale.forLanguageTag(prefs.lang) }

    /** A button in the small panel. The filled one is the one that goes on. */
    fun key(s: String, main: Boolean = false, press: () -> Unit) = act(s, if (main) R.color.ink else R.color.line, press).apply {
        style(17f, true, if (main) R.color.ink else R.color.line)
        background = pressable(shape(if (main) R.color.touch else R.color.paper, if (main) R.color.ink else R.color.line, 2, 24))
        minHeight = dp(48); minimumHeight = minHeight; minWidth = 0; minimumWidth = 0; setPadding(dp(14), dp(6), dp(14), dp(6))
        textAlignment = View.TEXT_ALIGNMENT_CENTER
    }
    fun line(s: String, ink: Int = R.color.ink, heavy: Boolean = false) = TextView(context).apply { text = s; style(17f, heavy, ink) }

    /** Six digits to copy, in two groups. A screen reader says them one by one. */
    fun number(s: String) = TextView(context).apply {
        text = s.chunked(3).joinToString(" "); style(44f, true); contentDescription = s.toList().joinToString(" ")
        textAlignment = View.TEXT_ALIGNMENT_CENTER; textDirection = View.TEXT_DIRECTION_LTR; setPadding(0, dp(8), 0, dp(8))
    }

    /** The one filled button on a page: the thing to do next. */
    fun touch(s: String, mic: Boolean = false, press: () -> Unit) = act(s, R.color.ink, press).apply {
        style(23f, true)
        background = pressable(shape(R.color.touch, R.color.ink, 3, 18))
        minHeight = dp(if (mic) 116 else 76); minimumHeight = minHeight
        textAlignment = View.TEXT_ALIGNMENT_CENTER
        if (mic) {
            val d = context.getDrawable(R.drawable.mic)!!.apply { setBounds(0, 0, dp(44), dp(44)) }
            setCompoundDrawables(null, d, null, null); compoundDrawablePadding = dp(2)
            setPadding(dp(12), dp(16), dp(12), dp(10))
        }
    }

    fun box(hint: String, value: String = "", type: Int = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES, lines: Int = 1) = EditText(context).apply {
        inputType = if (lines > 1) type or InputType.TYPE_TEXT_FLAG_MULTI_LINE else type
        this.hint = hint; setText(value); minLines = lines; maxLines = maxOf(lines, 4)
        style(21f, false); setHintTextColor(0xFF595959.toInt())
        background = shape(R.color.paper, R.color.line, 2, 10); setPadding(dp(14), dp(12), dp(14), dp(12))
        minHeight = dp(56)
    }
}
