package app.beside.helper

import android.content.Context
import android.text.TextUtils
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView

/** What the panel can ask for. */
interface PanelActions {
    fun talk()
    fun write()
    fun send(q: String)
    fun yes()
    fun no()
    fun did()
    fun retry()
    fun close()
    fun callTrusted()
}

/** The few words next to the button. One function per state, and as small as each can be. */
class Panel(context: Context, private val kit: Kit, private val prefs: Prefs, private val on: PanelActions) : FrameLayout(context) {
    private val t get() = kit.words
    private val scroll = ScrollView(context)
    /** Only words: touches go through to the app behind. */
    var untouchable = false
        private set
    /** The keyboard may only come up when this is where the person is writing. */
    var writing: EditText? = null
        private set

    init { clipToOutline = true; addView(scroll, LayoutParams(MATCH_PARENT, WRAP_CONTENT)) }

    /** So that nobody looks for it on the phone. */
    private fun where(far: Boolean) = if (far) kit.line(t["on_computer"], R.color.line, true) else null

    fun working(doing: String?, far: Boolean = false) {
        val v = kit.line(if (far) listOfNotNull(t["on_computer"], doing).joinToString("\n") else doing ?: t["thinking"], R.color.paper).apply { maxLines = if (far) 3 else 2; ellipsize = TextUtils.TruncateAt.END }
        fill(R.color.line, R.color.line, v, high = 11)
        untouchable = true
    }

    fun listening() = fill(R.color.paper, R.color.line, kit.line(t["listening"], heavy = true), keys(kit.key(t["type_instead"], press = on::write), kit.key(t["close"], press = on::close)))

    fun confirm(s: Step, far: Boolean = false) = fill(R.color.paper, R.color.ink, where(far), kit.line(s.say, heavy = true),
        keys(kit.key(t["yes"], main = true, press = on::yes), kit.key(t["no"], press = on::no)))

    fun shown(s: Step, far: Boolean = false) = when (s.kind) {
        "danger" -> fill(R.color.paper, R.color.red, where(far), kit.line(t["danger_title"], R.color.red, true), kit.line(s.say),
            keys(prefs.trusted.takeIf { it }?.let { kit.key(t.named("call_name", prefs.trustedName), main = true, press = on::callTrusted) },
                kit.key(t["close"], press = on::close)))
        "ask" -> fill(R.color.paper, R.color.line, where(far), kit.line(s.say), keys(kit.key(t["reply"], main = true, press = on::talk), kit.key(t["type_instead"], press = on::write), kit.key(t["stop"], press = on::close)))
        "yours" -> fill(R.color.paper, R.color.ink, where(far), kit.line(s.say), keys(kit.key(t["next"], press = on::did), kit.key(t["stop"], press = on::close)))
        else -> fill(R.color.paper, R.color.line, where(far), kit.line(s.say), keys(kit.key(t["close"], press = on::close)))
    }

    fun error(code: String) {
        val key = "err_" + if (code in setOf("offline", "busy", "limit", "declined", "screen", "no_speech", "stuck", "computer_off", "computer_locked", "computer_setup", "computer_unknown")) code else "busy"
        val again = when (code) { "limit", "declined", "stuck", "computer_unknown" -> null; "no_speech" -> on::talk; else -> on::retry }
        fill(R.color.paper, R.color.line, kit.line(t[key]), keys(again?.let { kit.key(t["try_again"], main = true, press = it) }, kit.key(t["close"], press = on::close)))
    }

    fun typed(note: String?) {
        val box = kit.box(t["type_hint"], lines = 2)
        val go = { box.text.toString().trim().let { q -> if (q.isNotEmpty()) on.send(q) } }
        box.imeOptions = EditorInfo.IME_ACTION_SEND
        fill(R.color.paper, R.color.line, note?.let { kit.line(it) }, box,
            keys(kit.key(t["send_question"], main = true) { go() }, kit.key(t["close"], press = on::close)))
        writing = box
    }

    /** Side by side if they fit, otherwise one above the other. */
    private fun keys(vararg k: View?): View = Flow(context, kit.dp(8)).apply { k.filterNotNull().forEach { addView(it, LayoutParams(WRAP_CONTENT, WRAP_CONTENT)) } }

    private fun fill(paper: Int, line: Int, vararg views: View?, high: Int = 14) {
        untouchable = false; writing = null
        kit.direction(this)
        background = kit.shape(paper, line, 2, 22)
        scroll.removeAllViews()
        val col = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            views.filterNotNull().forEachIndexed { i, v -> addView(v, LinearLayout.LayoutParams(if (v is EditText) MATCH_PARENT else WRAP_CONTENT, WRAP_CONTENT).apply { if (i > 0) topMargin = kit.dp(12) }) }
            setPadding(kit.dp(17), kit.dp(high), kit.dp(17), kit.dp(high))
        }
        scroll.addView(col, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    }

    override fun dispatchKeyEvent(e: KeyEvent): Boolean {
        if (e.keyCode == KeyEvent.KEYCODE_BACK && e.action == KeyEvent.ACTION_UP) { on.close(); return true }
        return super.dispatchKeyEvent(e)
    }
}

/** Buttons in a row that goes on to the next line when it is full, in the reading direction. */
class Flow(context: Context, private val gap: Int) : android.view.ViewGroup(context) {
    override fun onMeasure(w: Int, h: Int) = pass(MeasureSpec.getSize(w).let { if (MeasureSpec.getMode(w) == MeasureSpec.UNSPECIFIED) Int.MAX_VALUE / 2 else it }, w, false).let { (a, b) -> setMeasuredDimension(a, b) }
    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) { pass(r - l, 0, true) }
    private fun pass(room: Int, spec: Int, place: Boolean): Pair<Int, Int> {
        var x = 0; var y = 0; var row = 0; var widest = 0
        for (i in 0 until childCount) {
            val c = getChildAt(i)
            if (!place) measureChild(c, MeasureSpec.makeMeasureSpec(room, MeasureSpec.AT_MOST), MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
            if (x > 0 && x + c.measuredWidth > room) { x = 0; y += row + gap; row = 0 }
            if (place) { val left = if (layoutDirection == LAYOUT_DIRECTION_RTL) room - x - c.measuredWidth else x; c.layout(left, y, left + c.measuredWidth, y + c.measuredHeight) }
            x += c.measuredWidth + gap; row = maxOf(row, c.measuredHeight); widest = maxOf(widest, x - gap)
        }
        return minOf(widest, room) to y + row
    }
}
