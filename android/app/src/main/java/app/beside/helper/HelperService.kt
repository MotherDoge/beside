package app.beside.helper

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.content.Intent
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock.uptimeMillis
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.view.WindowManager.LayoutParams.*
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityEvent.*
import android.view.accessibility.AccessibilityWindowInfo
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.hypot

/**
 * The small button at the edge of the screen, the words next to it, and the
 * ring for a step only the person can do.
 *
 * It looks, listens and presses while it is doing what the person asked, and
 * at no other time. Sending, buying, deleting and the like wait for a yes.
 */
class HelperService : AccessibilityService(), PanelActions {
    private val app get() = application as BesideApp
    private val prefs get() = app.prefs
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var wm: WindowManager
    private lateinit var kit: Kit
    private lateinit var panel: Panel
    private lateinit var bubble: Bubble
    private lateinit var ring: Ring
    private lateinit var session: Session
    private lateinit var speaker: Speaker
    private lateinit var listener: Listener
    private lateinit var hands: Hands
    private lateinit var opener: Opener
    private var target: Rect? = null
    private var up = false
    private var leaving: Job? = null

    // ---- life -------------------------------------------------------------------
    override fun onServiceConnected() {
        wm = getSystemService(WindowManager::class.java)
        kit = Kit(this, prefs, app.words)
        speaker = Speaker(this, prefs)
        listener = Listener(this, scope, app.api::hear)
        opener = Opener(this)
        hands = Hands(this, opener, ::screen, ::aside)
        val eyes = Eyes(this, ::screen, ::mine)
        session = Session(scope, look = { delay(100); eyes.look() }, think = app.api::step,
            act = { s, look -> var how = ""; settle(s.kind) { how = hands.act(s, look) }; how }, watch = ::watch, show = ::show,
            linked = { app.computer.name != null }, computer = app.computer::send)
        ring = Ring(this)
        panel = Panel(this, kit, prefs, this)
        bubble = Bubble(this).also(::touchable)
        wm.addView(ring, params(MATCH_PARENT, MATCH_PARENT, FLAG_NOT_TOUCHABLE))
        wm.addView(panel, params(1, 1))
        wm.addView(bubble, params(kit.dp(BUBBLE), kit.dp(BUBBLE)))
        ring.visibility = View.GONE; panel.visibility = View.GONE
        up = true
        now = this
        rest()
        if (MainActivity.waitingForSwitch) {
            MainActivity.waitingForSwitch = false
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
    }

    override fun onUnbind(intent: Intent?): Boolean { down(); return super.onUnbind(intent) }
    override fun onDestroy() { down(); super.onDestroy() }
    private fun down() {
        if (!up) return
        up = false
        if (now === this) now = null
        scope.cancel(); listener.cancel(); speaker.close()
        listOf(ring, panel, bubble).forEach { runCatching { wm.removeViewImmediate(it) } }
    }
    override fun onInterrupt() = speaker.hush()
    override fun onConfigurationChanged(c: Configuration) { super.onConfigurationChanged(c); if (up) place() }

    /** Until the person has agreed there is nothing to press, and during setup the page has its own big button. */
    private fun bubbleNow() = if (prefs.agreed && !MainActivity.busy) View.VISIBLE else View.GONE

    /** Language, size or consent changed in the app. */
    fun changed() {
        if (!up) return
        if (panel.visibility != View.VISIBLE) bubble.visibility = bubbleNow()
        bubble.contentDescription = app.words["bubble_label"]
    }

    /** The same as pressing the button. */
    fun begin() { if (up && prefs.agreed) { app.words.useLocal(prefs.lang); talk() } }

    // ---- windows ----------------------------------------------------------------
    private fun params(w: Int, h: Int, more: Int = 0) = WindowManager.LayoutParams(w, h, TYPE_ACCESSIBILITY_OVERLAY,
        FLAG_NOT_FOCUSABLE or FLAG_NOT_TOUCH_MODAL or FLAG_LAYOUT_IN_SCREEN or FLAG_LAYOUT_NO_LIMITS or more, PixelFormat.TRANSLUCENT).apply {
        gravity = Gravity.TOP or Gravity.LEFT
        title = "Beside"
        windowAnimations = 0
        if (Build.VERSION.SDK_INT >= 30) layoutInDisplayCutoutMode = LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
    }

    private fun screen(): Rect = if (Build.VERSION.SDK_INT >= 30) Rect(wm.maximumWindowMetrics.bounds)
        else android.util.DisplayMetrics().let { @Suppress("DEPRECATION") wm.defaultDisplay.getRealMetrics(it); Rect(0, 0, it.widthPixels, it.heightPixels) }

    /** The screen without the bars and without the keyboard. */
    private fun free(): Rect {
        val r = screen()
        if (Build.VERSION.SDK_INT >= 30) {
            val i = wm.maximumWindowMetrics.windowInsets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            r.top += i.top; r.bottom -= i.bottom
        } else { r.top += kit.dp(26); r.bottom -= kit.dp(48) }
        val keys = Rect()
        windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }?.getBoundsInScreen(keys)
        if (!keys.isEmpty && keys.top > r.top + r.height() / 4) r.bottom = minOf(r.bottom, keys.top)
        r.inset(0, kit.dp(6))
        return r
    }

    /** Puts the button at its edge and the words next to it, clear of the thing the person has to touch. */
    private fun place() {
        if (!up) return
        val all = screen(); val free = free()
        val size = kit.dp(BUBBLE); val gap = kit.dp(4)
        val left = prefs.bubbleLeft
        bubble.onLeft = left; bubble.invalidate()
        val wide = size + bubble.more
        val open = panel.visibility == View.VISIBLE
        var top = (all.height() * prefs.bubbleAt).toInt().coerceIn(free.top, maxOf(free.top, free.bottom - size))
        // At rest it is partly over the edge, out of the way.
        val tuck = if (open) -kit.dp(2) else kit.dp(9)
        val p = panel.layoutParams as WindowManager.LayoutParams
        if (open) {
            val room = minOf(all.width() - wide - gap * 3, kit.dp(400))
            panel.measure(View.MeasureSpec.makeMeasureSpec(room, View.MeasureSpec.AT_MOST), View.MeasureSpec.makeMeasureSpec(free.height(), View.MeasureSpec.AT_MOST))
            p.width = if (panel.writing != null) room else panel.measuredWidth
            p.height = panel.measuredHeight
            p.y = Place.top(free, top + size / 2, p.height, target, kit.dp(20))
            p.x = if (left) wide + gap else all.width() - wide - gap - p.width
            top = top.coerceIn(minOf(p.y, p.y + p.height - size), maxOf(p.y, p.y + p.height - size))
            p.flags = if (panel.untouchable) p.flags or FLAG_NOT_TOUCHABLE else p.flags and FLAG_NOT_TOUCHABLE.inv()
            p.flags = if (panel.writing != null) p.flags and FLAG_NOT_FOCUSABLE.inv() else p.flags or FLAG_NOT_FOCUSABLE
            p.flags = if (bubble.mode == Bubble.Mode.WORKING) p.flags or FLAG_KEEP_SCREEN_ON else p.flags and FLAG_KEEP_SCREEN_ON.inv()
            p.softInputMode = if (panel.writing != null) SOFT_INPUT_STATE_ALWAYS_VISIBLE or SOFT_INPUT_ADJUST_NOTHING else SOFT_INPUT_STATE_UNSPECIFIED
            wm.updateViewLayout(panel, p)
        }
        val b = bubble.layoutParams as WindowManager.LayoutParams
        b.width = wide
        b.x = if (left) -tuck else all.width() - wide + tuck
        b.y = top
        wm.updateViewLayout(bubble, b)
    }

    /** Shows what [fill] puts in the panel. */
    private fun say(mode: Bubble.Mode, at: Rect? = null, fill: Panel.() -> Unit) {
        leaving?.cancel()
        target = at
        bubble.word = app.words["stop"]; bubble.pen = kit.onButton()
        bubble.mode = mode
        bubble.contentDescription = app.words[if (mode == Bubble.Mode.WORKING) "stop" else if (mode == Bubble.Mode.LISTENING) "finished_talking" else "bubble_label"]
        bubble.visibility = View.VISIBLE
        panel.fill()
        panel.visibility = View.VISIBLE
        place()
        listen()
        panel.writing?.requestFocus()
        // The box grows with what is written in it, and its buttons must stay in sight.
        panel.writing?.addOnLayoutChangeListener { _, _, top, _, bottom, _, was, _, wasBottom -> if (bottom - top != wasBottom - was) panel.post { if (panel.writing != null) place() } }
    }

    /** Only the small button. */
    private fun rest() {
        leaving?.cancel()
        ring.visibility = View.GONE; panel.visibility = View.GONE
        target = null
        bubble.mode = Bubble.Mode.IDLE
        bubble.contentDescription = app.words["bubble_label"]
        bubble.visibility = bubbleNow()
        speaker.hush(); listener.cancel()
        // The panel must not hold the keyboard once it is gone.
        (panel.layoutParams as WindowManager.LayoutParams).let { it.flags = it.flags or FLAG_NOT_FOCUSABLE; wm.updateViewLayout(panel, it) }
        place(); listen()
    }

    /** For the moment of a real touch, Beside's own windows let it through. */
    private fun aside(on: Boolean) {
        if (!up) return
        for (v in listOf(bubble, panel)) {
            val p = v.layoutParams as WindowManager.LayoutParams
            p.flags = if (on || (v === panel && panel.untouchable)) p.flags or FLAG_NOT_TOUCHABLE else p.flags and FLAG_NOT_TOUCHABLE.inv()
            wm.updateViewLayout(v, p)
        }
    }

    private fun mine() = listOf(bubble, panel).filter { it.visibility == View.VISIBLE }.map { v ->
        val at = IntArray(2).also(v::getLocationOnScreen); Rect(at[0], at[1], at[0] + v.width, at[1] + v.height)
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun touchable(b: Bubble) {
        b.setOnClickListener {
            it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            when (b.mode) { Bubble.Mode.IDLE -> begin(); Bubble.Mode.LISTENING -> listener.finish(); Bubble.Mode.WORKING -> close() }
        }
        // It can be moved, to either side. A shaky touch still counts as a touch.
        val slop = ViewConfiguration.get(this).scaledTouchSlop * 2
        var fromX = 0f; var fromY = 0f; var x = 0; var y = 0; var moved = false
        b.setOnTouchListener { v, e ->
            val lp = v.layoutParams as WindowManager.LayoutParams
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { fromX = e.rawX; fromY = e.rawY; x = lp.x; y = lp.y; moved = false }
                MotionEvent.ACTION_MOVE -> {
                    if (hypot(e.rawX - fromX, e.rawY - fromY) > slop) moved = true
                    if (moved) { lp.x = (x + e.rawX - fromX).toInt(); lp.y = (y + e.rawY - fromY).toInt(); wm.updateViewLayout(v, lp) }
                }
                MotionEvent.ACTION_UP -> if (moved) {
                    prefs.bubbleLeft = e.rawX < screen().width() / 2
                    prefs.bubbleAt = (lp.y.toFloat() / screen().height()).coerceIn(0f, 1f)
                    place()
                } else v.performClick()
                MotionEvent.ACTION_CANCEL -> place()
            }
            true
        }
    }

    // ---- what the session shows ---------------------------------------------------
    private fun show(v: Showing) {
        if (!up) return
        ring.visibility = View.GONE
        when (v) {
            is Showing.Idle -> rest()
            is Showing.Working -> { speaker.hush(); say(Bubble.Mode.WORKING) { working(v.doing, v.far) } }
            is Showing.Confirm -> { say(Bubble.Mode.IDLE) { confirm(v.step, v.far) }; aloud(v.step.say) }
            is Showing.Error -> say(Bubble.Mode.IDLE) { error(v.code) }
            is Showing.Shown -> {
                val s = v.step
                val at = s.box?.let { b -> v.look?.let { b.scaled(it.scale) } }
                say(Bubble.Mode.IDLE, at?.let { Rect(it.x, it.y, it.right, it.bottom) }) { shown(s, v.far) }
                if (at != null) { ring.visibility = View.VISIBLE; ring.point(at) }
                aloud(if (s.kind == "danger") "${app.words["danger_title"]} ${s.say}" else s.say)
                // "All done" goes away by itself, when there has been time to read it.
                if (s.kind == "done") leaving = scope.launch { delay(5000L + s.say.length * 90L); close() }
            }
        }
    }
    private fun aloud(words: String) { if (prefs.readAloud) speaker.say(words) }

    // ---- noticing that something happened --------------------------------------------
    private var acted: CompletableDeferred<Unit>? = null
    private var lastChange = 0L
    private var floor = 0

    override fun onAccessibilityEvent(e: AccessibilityEvent) {
        if (!up || e.packageName == packageName) return
        lastChange = uptimeMillis()
        if (e.eventType == TYPE_WINDOW_STATE_CHANGED || e.eventType == TYPE_VIEW_CLICKED) acted?.complete(Unit)
        // The keyboard came or went: the button must not sit on its keys.
        if (e.eventType == TYPE_WINDOWS_CHANGED) free().bottom.let { if (it != floor) { floor = it; place() } }
    }

    /** Comes back when the person has done something and the screen has stopped moving. */
    private suspend fun watch() {
        val gate = CompletableDeferred<Unit>().also { acted = it }
        listen()
        try { gate.await(); still(5000) } finally { if (acted === gate) acted = null; listen() }
    }

    /** Does [action], then waits for the screen to be still. Another app needs longer to come up. */
    private suspend fun settle(kind: String, action: suspend () -> Unit) {
        val gate = CompletableDeferred<Unit>().also { acted = it }
        listen()
        try {
            action()
            if (kind == "open") withTimeoutOrNull(4000) { gate.await() }
            delay(250)
            still(3500)
        } finally { if (acted === gate) acted = null }
    }

    private suspend fun still(limit: Long) {
        val began = uptimeMillis()
        do delay(100) while (uptimeMillis() - lastChange < 450 && uptimeMillis() - began < limit)
    }

    /** At rest, Android tells Beside only that a window came or went, and Beside only keeps clear of the keyboard. */
    private fun listen() {
        val info = serviceInfo ?: return
        val on = acted != null || panel.writing != null || bubble.mode == Bubble.Mode.WORKING
        val want = if (on) TYPE_VIEW_CLICKED or TYPE_VIEW_SCROLLED or TYPE_WINDOW_STATE_CHANGED or TYPE_WINDOW_CONTENT_CHANGED or TYPE_WINDOWS_CHANGED
            else TYPE_WINDOW_STATE_CHANGED or TYPE_WINDOWS_CHANGED
        if (info.eventTypes == want) return
        info.eventTypes = want
        serviceInfo = info
    }

    // ---- the buttons in the panel -----------------------------------------------------
    override fun yes() = session.yes()
    override fun no() = session.no()
    override fun did() = session.did()
    override fun retry() = session.retry()
    override fun close() = session.stop()
    override fun callTrusted() { opener.open(Open("dial", prefs.trustedPhone)); close() }
    override fun send(q: String) { listener.cancel(); session.reply(q) }

    override fun write() = write(null)
    private fun write(note: String?) {
        session.pause(); listener.cancel(); speaker.hush()
        ring.visibility = View.GONE
        say(Bubble.Mode.IDLE) { typed(note) }
    }

    override fun talk() {
        session.pause()
        ring.visibility = View.GONE
        speaker.hush()
        say(Bubble.Mode.LISTENING) { listening() }
        listener.start(prefs.lang, object : Listener.Heard {
            override fun level(l: Float) { bubble.level = l }
            override fun working() = say(Bubble.Mode.WORKING) { working(null) }
            override fun words(text: String) = send(text)
            override fun nothing(listened: Boolean) = if (listened) say(Bubble.Mode.IDLE) { error("no_speech") } else write(if (listener.allowed()) null else app.words["err_mic"])
            override fun trouble(code: String) = say(Bubble.Mode.IDLE) { error(if (code == "limit" || code == "offline") code else "no_speech") }
        })
    }

    companion object {
        private const val BUBBLE = 62
        /** The running helper, or null when it is turned off in the phone's settings. */
        var now: HelperService? = null
            private set
    }
}
