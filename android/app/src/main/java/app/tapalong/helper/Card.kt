package app.tapalong.helper

import android.content.Context
import android.net.Uri
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** What the card can ask for. */
interface CardActions {
    fun ask(q: String)
    fun reply(q: String)
    fun did()
    fun notFound()
    fun open(o: Open)
    fun retry()
    fun stop()
    fun sayAgain()
    fun talk(send: (String) -> Unit)
    fun finishTalking()
    fun stopTalking()
    fun callTrusted()
    /** The keyboard may only come up when the card is where the person is writing. */
    fun writing(on: Boolean)
}

/** The card over the other app. One function per page, like desktop/src/ui/card.js. */
class Card(context: Context, private val kit: Kit, private val prefs: Prefs, private val on: CardActions) : FrameLayout(context) {
    private val t get() = kit.words
    private val head = LinearLayout(context)
    private val name = TextView(context)
    private val scroll = ScrollView(context)
    private val inside = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private var pulse: Pulse? = null
    private var again: () -> Unit = {}
    var maxHeight = Int.MAX_VALUE
        set(v) { if (field != v) { field = v; requestLayout() } }

    init {
        clipToOutline = true
        inside.addView(head); inside.addView(scroll, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        addView(inside, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        val line = kit.dp(3); setPadding(line, line, line, line)
        scroll.isScrollbarFadingEnabled = false
        scroll.scrollBarSize = kit.dp(8)
    }

    override fun onMeasure(w: Int, h: Int) {
        // As tall as what is in it, up to the free room, and then it slides.
        val width = MeasureSpec.getSize(w)
        val inner = MeasureSpec.makeMeasureSpec(width - paddingLeft - paddingRight, MeasureSpec.EXACTLY)
        val any = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        head.measure(inner, any)
        val body = scroll.getChildAt(0)?.apply { measure(inner, any) }?.measuredHeight ?: 0
        val height = minOf(head.measuredHeight + body + paddingTop + paddingBottom, maxHeight)
        super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
    }

    fun home() {
        again = ::home
        val send = on::ask
        page(null, kit.title(t["home_title"]), askButton("ask_button", send), writeButton(send),
            *listOf("example_1", "example_2", "example_3").map { k -> kit.act("“${t[k]}”") { on.ask(t[k]) } }.toTypedArray(), end = "close")
    }

    fun thinking(asked: String) = page(null, kit.body(asked), Pulse(context, false), kit.say(t["thinking"]))

    fun shown(s: Step) {
        again = { shown(s) }
        when (s.kind) {
            "answer" -> page(null, kit.say(s.say), askButton("something_else", on::reply), kit.act(t["say_again"], press = on::sayAgain), end = "close")
            "done" -> page(null, kit.title(t["done_title"]), kit.say(s.say), kit.act(t["something_else"]) { home() }, end = "close")
            "danger" -> page(R.color.red, kit.title(t["danger_title"], R.color.red), kit.say(s.say),
                prefs.trustedPhone.takeIf { it.isNotEmpty() }?.let { kit.touch(t.named("call_name", prefs.trustedName), press = on::callTrusted) },
                kit.pair(kit.act(t["say_again"], press = on::sayAgain), kit.act(t["ask_question"]) { talk(on::reply) }), end = "close")
            else -> step(s)
        }
    }

    private fun step(s: Step) {
        val say = if (!s.careful) kit.say(s.say) else kit.column(kit.title(t["careful_title"]), kit.say(s.say), gap = 4).apply {
            background = kit.shape(R.color.amber_soft, R.color.ink, 2, 12); setPadding(kit.dp(12), kit.dp(10), kit.dp(12), kit.dp(12))
        }
        val write = s.typeText?.let { kit.column(kit.body(t["write_this"]), kit.write(it), gap = 4) }
        val open = s.open?.let { o -> kit.touch(openWords(o)) { on.open(o) } }
        if (s.kind == "ask") page(null, say, askButton("reply", on::reply), kit.pair(writeButton(on::reply), kit.act(t["say_again"], press = on::sayAgain)))
        else page(null, say, write, open,
            kit.pair(if (open == null) kit.act(t["next"], press = on::did) else null, kit.act(t["say_again"], press = on::sayAgain)),
            kit.pair(kit.act(t["not_there"], press = on::notFound), kit.act(t["ask_question"]) { talk(on::reply) }))
    }

    private fun openWords(o: Open) = when (o.what) {
        "settings" -> t["open_settings"]
        "dial" -> t.named("call_name", o.value)
        "web" -> t.named("open_name", Uri.parse(o.value).host ?: o.value)
        else -> t.named("open_name", o.value)
    }

    fun error(code: String) {
        val key = "err_" + if (code in setOf("offline", "busy", "limit", "declined", "screen", "open")) code else "busy"
        page(null, kit.say(t[key]), if (code == "limit" || code == "declined") null else kit.touch(t["try_again"], press = on::retry),
            if (code == "limit") null else kit.act(t["something_else"]) { home() }, end = "close")
    }

    // ---- asking -----------------------------------------------------------------
    private fun askButton(key: String, send: (String) -> Unit) = kit.touch(t[key], mic = true) { talk(send) }
    private fun writeButton(send: (String) -> Unit) = kit.act(t["type_instead"]) { typed(send) }

    private fun talk(send: (String) -> Unit) {
        val p = Pulse(context, true)
        page(null, kit.title(t["listening"]), kit.body(t["listening_hint"]), p, kit.touch(t["finished_talking"], press = on::finishTalking),
            kit.act(t["type_instead"]) { on.stopTalking(); typed(send) }, end = "back")
        pulse = p
        on.talk(send)
    }
    fun level(l: Float) { pulse?.level = l }

    /** [listened] is false when this phone can't listen, so writing is the way on. */
    fun heardNothing(listened: Boolean, send: (String) -> Unit) {
        if (!listened) return typed(send, t["err_mic"])
        page(null, kit.say(t["err_no_speech"]), kit.touch(t["ask_button"], mic = true) { talk(send) }, writeButton(send), end = "back")
    }

    fun typed(send: (String) -> Unit, note: String? = null) {
        val box: EditText = kit.box(t["type_hint"], lines = 2)
        val go = { box.text.toString().trim().let { q -> if (q.isNotEmpty()) { on.writing(false); send(q) } } }
        box.imeOptions = EditorInfo.IME_ACTION_SEND
        page(null, note?.let(kit::say), box, kit.touch(t["send_question"]) { go() }, end = "back")
        on.writing(true)
        box.requestFocus()
    }

    // ---- drawing ----------------------------------------------------------------
    private fun page(colour: Int?, vararg views: View?, end: String = "stop") {
        pulse = null
        on.writing(false)
        kit.direction(this)
        val main = colour ?: R.color.pine
        background = kit.shape(R.color.paper, main, 3, 20)
        head.removeAllViews()
        head.gravity = Gravity.CENTER_VERTICAL
        head.setBackgroundColor(kit.color(main))
        name.text = context.getString(R.string.app_name)
        fun light(v: TextView) = v.apply { setTextColor(kit.color(R.color.paper)) }
        head.addView(light(kit.body(name.text.toString())).apply { setPadding(kit.dp(16), 0, kit.dp(8), 0) }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        head.addView(light(kit.act(t[end]) { on.stopTalking(); if (end == "back") again() else on.stop() }).apply {
            background = null; paintFlags = paintFlags or android.graphics.Paint.UNDERLINE_TEXT_FLAG; minWidth = kit.dp(72)
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        scroll.removeAllViews()
        scroll.addView(kit.column(*views).apply { setPadding(kit.dp(14), kit.dp(14), kit.dp(14), kit.dp(16)) }, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        scroll.scrollTo(0, 0)
    }

    override fun dispatchKeyEvent(e: KeyEvent): Boolean {
        if (e.keyCode == KeyEvent.KEYCODE_BACK && e.action == KeyEvent.ACTION_UP) { on.stopTalking(); again(); return true }
        return super.dispatchKeyEvent(e)
    }
}
