package app.beside.helper

import android.app.Application
import android.content.Context
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.ResolveInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h851dp-xhdpi", application = BesideApp::class)
class PhoneTest {
    private lateinit var app: BesideApp
    @Before fun start() { app = RuntimeEnvironment.getApplication() as BesideApp }

    // ---- what is read from the screen ----------------------------------------------
    private fun node(cls: String, r: Rect, text: String? = null, set: AccessibilityNodeInfo.() -> Unit = {}) = AccessibilityNodeInfo.obtain().apply {
        className = cls; setBoundsInScreen(r); this.text = text; isVisibleToUser = true; isEnabled = true; set()
    }
    private val screen = Rect(0, 0, 1000, 2000)

    @Test fun `a password is never read`() {
        val root = node("android.widget.FrameLayout", screen)
        shadowOf(root).addChild(node("android.widget.EditText", Rect(10, 10, 900, 100), "hunter2") { isPassword = true; isEditable = true; isClickable = true; hintText = "Password" })
        val all = Elements.of(listOf(root), screen)
        assertEquals("password box", all.single().role)
        assertEquals("Password", all.single().label)
    }

    @Test fun `a button takes the words inside it, once`() {
        val button = node("android.view.ViewGroup", Rect(0, 100, 500, 200)) { isClickable = true }
        shadowOf(button).addChild(node("android.widget.TextView", Rect(10, 110, 400, 190), "Send"))
        val root = node("android.widget.FrameLayout", screen); shadowOf(root).addChild(button)
        val all = Elements.of(listOf(root), screen)
        assertEquals(listOf("Send"), all.map { it.label })
        assertEquals(Box(0, 100, 500, 100), all.single().box)
    }

    @Test fun `what a dialog covers is left out`() {
        val behind = node("android.widget.FrameLayout", screen); shadowOf(behind).addChild(node("android.widget.Button", Rect(400, 900, 600, 1000), "Hidden") { isClickable = true })
        val dialog = node("android.widget.FrameLayout", Rect(100, 800, 900, 1200)); shadowOf(dialog).addChild(node("android.widget.Button", Rect(200, 900, 400, 1000), "OK") { isClickable = true })
        assertEquals(listOf("OK"), Elements.of(listOf(dialog, behind), screen).map { it.label })
    }

    @Test fun `a black picture counts as private`() {
        val b = Bitmap.createBitmap(200, 400, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.BLACK) }
        assertTrue(Eyes.allBlack(b))
        Canvas(b).drawRect(50f, 100f, 150f, 200f, android.graphics.Paint().apply { color = Color.WHITE })
        assertFalse(Eyes.allBlack(b))
    }

    @Test fun `the picture is one the server takes`() {
        assertTrue(Eyes.encode(Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888), 50, 50).startsWith("/9j/"))
    }

    @Test fun `Beside is painted over in the picture, and does not hide that a screen is private`() {
        val b = Bitmap.createBitmap(200, 400, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.BLACK) }
        Canvas(b).drawRect(50f, 100f, 150f, 200f, android.graphics.Paint().apply { color = Color.YELLOW })
        Eyes.cover(b, listOf(Rect(50, 100, 150, 200)), Color.BLACK)
        assertTrue(Eyes.allBlack(b))
    }

    @Test fun `a changed button is known by its words`() {
        val button = node("android.view.ViewGroup", Rect(0, 100, 500, 200)) { isClickable = true }
        shadowOf(button).addChild(node("android.widget.TextView", Rect(10, 110, 400, 190), "Send"))
        assertEquals("Send", Elements.label(button))
    }

    @Test fun `a recording is a WAV file the server takes`() {
        val w = Listener.wav(ByteArray(3200))
        assertEquals(3244, w.size)
        assertTrue(android.util.Base64.encodeToString(w, android.util.Base64.NO_WRAP).startsWith("UklGR"))
    }

    // ---- where the words go -----------------------------------------------------------
    @Test fun `the words never cover the thing to touch`() {
        val free = Rect(0, 80, 1080, 2200)
        for (y in 80..2100 step 60) for (middle in listOf(100, 700, 1400, 2150)) {
            val target = Rect(100, y, 400, y + 100)
            val top = Place.top(free, middle, 500, target, 40)
            assertFalse("at $y", Rect.intersects(Rect(0, top, 1080, top + 500), target))
            assertTrue(top >= free.top && top + 500 <= free.bottom)
        }
        assertEquals(450, Place.top(free, 700, 500, null, 40))
    }

    // ---- words ------------------------------------------------------------------------
    @Test fun `finds the right words for a phone's language`() {
        assertEquals("hi", Words.fileKey("hi-IN"))
        assertEquals("zh-Hant", Words.fileKey("zh-TW"))
        assertEquals("zh", Words.fileKey("zh-CN"))
        assertEquals("he", Words.fileKey("he-IL"))
        assertEquals("fil", Words.fileKey("fil-PH"))
        assertEquals(39, app.words.bundled().size)
        val all = app.words.languages("en")
        assertTrue(all.size > 100)
        assertEquals("தமிழ்", all.first { it.code == "ta" }.own)
    }

    // ---- opening things -----------------------------------------------------------------
    private fun install(pkg: String, label: String) {
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val pm = shadowOf(app.packageManager)
        val name = ComponentName(pkg, "$pkg.Main")
        pm.addActivityIfNotPresent(name)
        pm.addIntentFilterForActivity(name, IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_LAUNCHER) })
        val info = ActivityInfo().apply { packageName = pkg; this.name = "$pkg.Main"; nonLocalizedLabel = label; applicationInfo = ApplicationInfo().apply { packageName = pkg; nonLocalizedLabel = label } }
        pm.addOrUpdateActivity(info)
        assertNotNull(app.packageManager.queryIntentActivities(main, 0))
    }

    @Test fun `opens the app with the closest name`() {
        install("a.backup", "Photos Backup"); install("a.photos", "Photos"); install("a.x", "X")
        assertTrue(Opener(app).open(Open("app", "Photos")))
        assertEquals("a.photos", shadowOf(app as Application).nextStartedActivity.component!!.packageName)
        assertFalse(Opener(app).open(Open("app", "Firefox")))
    }

    @Test fun `dials but never calls, and opens only safe pages`() {
        val o = Opener(app)
        assertTrue(o.open(Open("dial", "+44 20 1234")))
        assertEquals(Intent.ACTION_DIAL, shadowOf(app as Application).nextStartedActivity.action)
        assertFalse(o.open(Open("web", "http://example.com")))
        assertFalse(o.open(Open("web", "intent://x")))
    }

    // ---- the request --------------------------------------------------------------------
    @Test fun `sends what the server expects`() {
        val look = Look(400, 800, 2.7f, "Mail", "/9j/AAAA", listOf(Element(1, "button", "Send", Box(1, 2, 3, 4))))
        val j = Question("write to Ana", null, listOf(Past("Touch Mail", "ok", "3 new")), look).json("pt-BR")
        assertEquals("android", j.getString("platform"))
        assertFalse(j.has("said"))
        assertEquals("[1,2,3,4]", j.getJSONObject("screen").getJSONArray("elements").getJSONObject(0).getJSONArray("box").toString())
        val s = Step.from(JSONObject("""{"kind":"tap","say":"Touch it","box":null,"type_text":null,"careful":true,"open":null}"""))
        assertNull(s.box); assertNull(s.typeText); assertTrue(s.careful); assertNull(s.targetId)
        val a = Step.from(JSONObject("""{"kind":"type","say":"Writing","box":null,"type_text":"hi","careful":false,"open":null,"target_id":3,"direction":"up","submit":true}"""))
        assertEquals(listOf<Any?>(3, "up", true), listOf(a.targetId, a.direction, a.submit))
        assertEquals("do", j.getString("mode"))
        // The server's tests read this file, so both sides agree on the format.
        System.getProperty("beside.out")?.let { File(it, "android-request.json").writeText(j.toString()) }
    }

    // ---- pictures of every page, and that nothing is cut off -------------------------------
    private val quiet = object : PanelActions {
        override fun talk() {} ; override fun write() {} ; override fun send(q: String) {} ; override fun yes() {} ; override fun no() {}
        override fun did() {} ; override fun retry() {} ; override fun close() {} ; override fun callTrusted() {}
    }

    private fun words(v: View): List<TextView> = when (v) { is TextView -> listOf(v); is ViewGroup -> (0 until v.childCount).flatMap { words(v.getChildAt(it)) }; else -> emptyList() }

    private fun shoot(v: View, name: String, w: Int = 754, max: Int = 1500) {
        v.measure(View.MeasureSpec.makeMeasureSpec(w, if (v is Panel) View.MeasureSpec.AT_MOST else View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(max, View.MeasureSpec.AT_MOST))
        v.layout(0, 0, v.measuredWidth, v.measuredHeight)
        for (t in words(v).filter { it !is EditText }) {
            val l = t.layout ?: continue
            assertTrue("$name: \"${t.text}\" is cut off", l.height <= t.height - t.compoundPaddingTop - t.compoundPaddingBottom + 1)
        }
        val b = Bitmap.createBitmap(v.measuredWidth, v.measuredHeight, Bitmap.Config.ARGB_8888)
        Canvas(b).apply { drawColor(Color.LTGRAY); v.draw(this) }
        val dir = File(System.getProperty("beside.out") ?: "build/pages").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun panel(lang: String, size: Float, show: Panel.() -> Unit): Panel {
        app.prefs.lang = lang; app.prefs.size = size; app.words.useLocal(lang)
        app.prefs.trustedName = "Ana"; app.prefs.trustedPhone = "555 0100"
        val themed = android.view.ContextThemeWrapper(app, R.style.Beside)
        return Panel(themed, Kit(themed, app.prefs, app.words), app.prefs, quiet).apply(show)
    }
    private fun step(kind: String, say: String) = Step(kind, say, null, null, false, null)

    @Test fun `draws the words in several languages and sizes`() {
        fun one(name: String, lang: String = "en", size: Float = 1f, show: Panel.() -> Unit) = shoot(panel(lang, size, show), "panel-$name", 636)
        one("working") { working("Opening YouTube") }
        one("looking") { working(null) }
        one("listening") { listening() }
        one("confirm") { confirm(step("tap", "Send this photo to Maria Lopez?")) }
        one("confirm-ta-largest", "ta", 1.45f) { confirm(step("tap", "இந்தப் படத்தை மரியாவுக்கு அனுப்பவா?")) }
        one("ask-de-largest", "de", 1.45f) { shown(step("ask", "An welche Maria soll ich es schicken?")) }
        one("answer") { shown(step("answer", "Your train leaves at 6:40 from platform 3.")) }
        one("danger-ar", "ar") { shown(step("danger", "هذه الرسالة تطلب رمزًا سريًا. لا ترسله لأحد.")) }
        one("yours-hi", "hi", 1.2f) { shown(step("yours", "यहाँ अपना पासवर्ड लिखिए।")) }
        one("error") { error("offline") }
        one("write") { typed(null) }
        one("far-working") { working("Opening Mail", true) }
        one("far-confirm") { confirm(step("tap", "Send this photo to Maria Lopez?"), true) }
        one("far-off") { error("computer_off") }
    }

    @Test fun `walks through first start in order`() {
        app.prefs.server = "http://localhost"
        val a = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        fun texts() = words(a.window.decorView).map { it.text.toString() }
        fun press(label: String) = words(a.window.decorView).filterIsInstance<Button>().first { it.text.toString() == label }.performClick()
        fun page(n: String) = shoot(a.window.decorView, "app-$n", 786, 1702)
        org.robolectric.shadows.ShadowLooper.idleMainLooper(); page("1-language")
        press("English"); org.robolectric.shadows.ShadowLooper.idleMainLooper()
        assertTrue("What Beside can see" in texts()); page("2-privacy")
        press("I agree")
        assertTrue(app.prefs.agreed)
        assertTrue("Let Beside use your screen" in texts()); page("3-see")
        press("Take me there")
        assertEquals("android.settings.ACCESSIBILITY_SETTINGS", shadowOf(a).nextStartedActivity.action)
    }
}
