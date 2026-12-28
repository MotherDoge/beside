package app.tapalong.helper

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.PixelFormat
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock.uptimeMillis
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.view.WindowManager.LayoutParams.*
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityEvent.*
import android.view.accessibility.AccessibilityWindowInfo
import android.widget.ImageView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.abs

/**
 * The yellow button at the edge of the screen, the card and the ring.
 *
 * It looks when the person asks and while it is helping with what they asked,
 * and at no other time. It never presses, swipes or types in another app.
 */
class HelperService : AccessibilityService(), CardActions {
    private val app get() = application as TapalongApp
    private val prefs get() = app.prefs
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var wm: WindowManager
    private lateinit var kit: Kit
    private lateinit var card: Card
    private lateinit var bubble: View
    private lateinit var ring: Ring
    private lateinit var session: Session
    private lateinit var speaker: Speaker
    private lateinit var listener: Listener
    private lateinit var opener: Opener
    private var target: Rect? = null
    private var up = false

    // ---- life -------------------------------------------------------------------
    override fun onServiceConnected() {
        wm = getSystemService(WindowManager::class.java)
        kit = Kit(this, prefs, app.words)
        speaker = Speaker(this, prefs)
        listener = Listener(this)
        opener = Opener(this)
        val eyes = Eyes(this, ::screen)
        session = Session(scope, look = { unseen { eyes.look() } }, think = app.api::step, watch = ::watch, show = ::show)
        ring = Ring(this)
        card = Card(this, kit, prefs, this)
        bubble = makeBubble()
        wm.addView(ring, params(MATCH_PARENT, MATCH_PARENT, FLAG_NOT_TOUCHABLE or FLAG_LAYOUT_NO_LIMITS))
        wm.addView(card, params(cardWidth(), WRAP_CONTENT))
        wm.addView(bubble, params(kit.dp(76), kit.dp(76)).apply { gravity = Gravity.TOP or Gravity.END; y = screen().height() * 3 / 5 })
        ring.visibility = View.GONE; card.visibility = View.GONE
        // Until the person has agreed to what Tapalong sees, there is nothing to press.
        bubble.visibility = bubbleNow()
        up = true
        now = this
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
        listOf(ring, card, bubble).forEach { runCatching { wm.removeViewImmediate(it) } }
    }
    override fun onInterrupt() = speaker.hush()

    /** One yellow thing at a time: during setup the page has its own. */
    private fun bubbleNow() = if (prefs.agreed && !MainActivity.busy) View.VISIBLE else View.GONE

    /** Language, size or consent changed in the app. */
    fun changed() {
        if (!up) return
        if (card.visibility != View.VISIBLE) bubble.visibility = bubbleNow()
        bubble.contentDescription = app.words["bubble_label"]
    }

    fun openCard() {
        if (!up || !prefs.agreed) return
        app.words.useLocal(prefs.lang)
        card.home(); showCard(null)
    }

    // ---- windows ----------------------------------------------------------------
    private fun params(w: Int, h: Int, more: Int = 0) = WindowManager.LayoutParams(w, h, TYPE_ACCESSIBILITY_OVERLAY,
        FLAG_NOT_FOCUSABLE or FLAG_NOT_TOUCH_MODAL or FLAG_LAYOUT_IN_SCREEN or more, PixelFormat.TRANSLUCENT).apply {
        gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        title = "Tapalong"
        if (Build.VERSION.SDK_INT >= 30) layoutInDisplayCutoutMode = LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
    }

    private fun cardWidth() = minOf(screen().width() - kit.dp(16), kit.dp(560))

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

    private fun showCard(at: Rect?) {
        target = at
        bubble.visibility = View.GONE
        card.visibility = View.VISIBLE
        place()
    }

    private fun place() {
        if (card.visibility != View.VISIBLE) return
        val free = free()
        val spot = Place.card(free, target, kit.dp(22))
        card.maxHeight = spot.maxHeight
        val p = card.layoutParams as WindowManager.LayoutParams
        p.width = cardWidth()
        p.gravity = (if (spot.top) Gravity.TOP else Gravity.BOTTOM) or Gravity.CENTER_HORIZONTAL
        p.y = if (spot.top) free.top else screen().bottom - free.bottom
        wm.updateViewLayout(card, p)
    }

    private fun toBubble() {
        ring.visibility = View.GONE
        card.visibility = View.GONE
        bubble.visibility = bubbleNow()
        speaker.hush(); listener.cancel()
    }

    /** Tapalong takes itself off the screen for the moment it looks, so the picture shows what the person was looking at. */
    private suspend fun <T> unseen(look: suspend () -> T): T {
        ring.visibility = View.GONE; card.visibility = View.INVISIBLE; bubble.visibility = View.GONE
        writing(false)
        try { delay(180); return look().also { card.visibility = View.VISIBLE } }
        catch (e: CancellationException) { throw e }   // stopped, or a new question: whoever did that decides what shows
        catch (e: Exception) { card.visibility = View.VISIBLE; throw e }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun makeBubble() = ImageView(this).apply {
        val b = kit.shape(R.color.yellow, R.color.ink, 4, 38)
        background = b
        setImageResource(R.drawable.mic); val p = kit.dp(17); setPadding(p, p, p, p)
        contentDescription = app.words["bubble_label"]
        setOnClickListener { openCard() }
        // It can be moved up and down, out of the way. A shaky touch still counts as a touch.
        val slop = ViewConfiguration.get(context).scaledTouchSlop * 2
        var from = 0f; var start = 0; var moved = false
        setOnTouchListener { v, e ->
            val lp = layoutParams as WindowManager.LayoutParams
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { from = e.rawY; start = lp.y; moved = false }
                MotionEvent.ACTION_MOVE -> {
                    if (abs(e.rawY - from) > slop) moved = true
                    if (moved) { lp.y = (start + e.rawY - from).toInt().coerceIn(kit.dp(40), screen().height() - kit.dp(140)); wm.updateViewLayout(v, lp) }
                }
                MotionEvent.ACTION_UP -> if (!moved) v.performClick()
            }
            true
        }
    }

    // ---- what the session shows ---------------------------------------------------
    private fun show(v: Showing) {
        if (!up) return
        ring.visibility = View.GONE
        when (v) {
            is Showing.Idle -> toBubble()
            is Showing.Thinking -> { speaker.hush(); card.thinking(v.asked); showCard(target) }
            is Showing.Error -> { card.error(v.code); showCard(null) }
            is Showing.Shown -> {
                val at = v.step.box?.let { b -> v.look?.let { b.scaled(it.scale) } }
                card.shown(v.step)
                showCard(at?.let { Rect(it.x, it.y, it.right, it.bottom) })
                if (at != null) { ring.visibility = View.VISIBLE; ring.point(at) }
                if (prefs.readAloud) sayAgain()
            }
        }
    }

    // ---- noticing that the step was done --------------------------------------------
    private var acted: CompletableDeferred<Unit>? = null
    private var writing = false
    private var waitingFor: String? = null
    private var lastChange = 0L

    override fun onAccessibilityEvent(e: AccessibilityEvent) {
        if (!up || e.packageName == packageName) return
        lastChange = uptimeMillis()
        val did = when (e.eventType) {
            TYPE_WINDOW_STATE_CHANGED -> true
            TYPE_VIEW_CLICKED -> waitingFor != "open"
            TYPE_VIEW_SCROLLED -> waitingFor == "scroll"
            TYPE_WINDOW_CONTENT_CHANGED -> waitingFor == "wait"
            else -> false
        }
        if (did) acted?.complete(Unit)
        if (e.eventType == TYPE_WINDOWS_CHANGED) place()   // the keyboard came or went
    }

    /** Comes back when the person has done the step and the screen has stopped moving. */
    private suspend fun watch(step: Step, look: Look) = settle(step.kind, null) {}

    /** Does [start], waits for something to happen (at most [limit] ms), then for the screen to be still. */
    private suspend fun settle(kind: String, limit: Long?, start: () -> Unit) {
        val gate = CompletableDeferred<Unit>().also { acted = it; waitingFor = kind }
        listen()
        try {
            start()
            if (limit == null) gate.await() else withTimeoutOrNull(limit) { gate.await() }
            val began = uptimeMillis()
            do delay(150) while (uptimeMillis() - lastChange < 700 && uptimeMillis() - began < 5000)
        } finally { if (acted === gate) { acted = null; waitingFor = null; listen() } }
    }

    /** Outside a step, Android tells Tapalong only that a window opened, and Tapalong does nothing with that. */
    private fun listen() {
        val info = serviceInfo ?: return
        val on = acted != null || writing
        info.eventTypes = if (on) TYPE_VIEW_CLICKED or TYPE_VIEW_SCROLLED or TYPE_WINDOW_STATE_CHANGED or TYPE_WINDOW_CONTENT_CHANGED or TYPE_WINDOWS_CHANGED
            else TYPE_WINDOW_STATE_CHANGED
        serviceInfo = info
    }

    // ---- the buttons on the card ------------------------------------------------------
    override fun ask(q: String) = session.ask(q)
    override fun reply(q: String) = session.reply(q)
    override fun did() = session.did()
    override fun notFound() = session.notFound()
    override fun retry() = session.retry()
    override fun stop() = session.stop()
    override fun open(o: Open) {
        // A slow phone needs seconds to show the other app. Look when it is there, not before.
        scope.launch {
            var ok = false
            settle("open", 8000) { ok = opener.open(o); if (!ok) acted?.complete(Unit) }
            session.opened(ok)
        }
    }
    override fun sayAgain() {
        val s = session.step ?: return
        speaker.say(if (s.kind == "danger") "${app.words["danger_title"]} ${s.say}" else s.say)
    }
    override fun callTrusted() { opener.open(Open("dial", prefs.trustedPhone)); toBubble() }

    override fun talk(send: (String) -> Unit) {
        session.pause()
        ring.visibility = View.GONE
        speaker.hush()
        listener.start(prefs.lang, object : Listener.Heard {
            override fun level(l: Float) = card.level(l)
            override fun words(text: String) = send(text)
            override fun nothing(listened: Boolean) { card.heardNothing(listened, send); place() }
        })
    }
    override fun finishTalking() = listener.finish()
    override fun stopTalking() = listener.cancel()

    override fun writing(on: Boolean) {
        if (!up) return
        val p = card.layoutParams as? WindowManager.LayoutParams ?: return
        val flags = if (on) p.flags and FLAG_NOT_FOCUSABLE.inv() else p.flags or FLAG_NOT_FOCUSABLE
        if (flags == p.flags) return
        p.flags = flags
        p.softInputMode = if (on) SOFT_INPUT_STATE_ALWAYS_VISIBLE or SOFT_INPUT_ADJUST_PAN else SOFT_INPUT_STATE_UNSPECIFIED
        writing = on
        if (on) session.pause()
        listen()
        wm.updateViewLayout(card, p)
    }

    companion object {
        /** The running helper, or null when it is turned off in the phone's settings. */
        var now: HelperService? = null
            private set
    }
}
