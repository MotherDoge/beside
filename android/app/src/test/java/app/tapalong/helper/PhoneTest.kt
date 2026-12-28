package app.tapalong.helper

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
@Config(sdk = [34], qualifiers = "w393dp-h851dp-xhdpi", application = TapalongApp::class)
class PhoneTest {
    private lateinit var app: TapalongApp
    @Before fun start() { app = RuntimeEnvironment.getApplication() as TapalongApp }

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

    // ---- where the card goes ----------------------------------------------------------
    @Test fun `the card never covers the thing to touch`() {
        val free = Rect(0, 80, 1080, 2200)
        for (y in 80..2100 step 60) {
            val target = Rect(100, y, 400, y + 100)
            val spot = Place.card(free, target, 40)
            val card = if (spot.top) Rect(0, free.top, 1080, free.top + spot.maxHeight) else Rect(0, free.bottom - spot.maxHeight, 1080, free.bottom)
            assertFalse("at $y", Rect.intersects(card, target))
            assertTrue(spot.maxHeight > 900)
        }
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
        val j = Question("write to Ana", null, listOf(Past("Touch Mail", "ok")), look).json("pt-BR")
        assertEquals("android", j.getString("platform"))
        assertFalse(j.has("said"))
        assertEquals("[1,2,3,4]", j.getJSONObject("screen").getJSONArray("elements").getJSONObject(0).getJSONArray("box").toString())
        val s = Step.from(JSONObject("""{"kind":"tap","say":"Touch it","box":null,"type_text":null,"careful":true,"open":null}"""))
        assertNull(s.box); assertNull(s.typeText); assertTrue(s.careful)
        // The server's tests read this file, so both sides agree on the format.
        System.getProperty("tapalong.out")?.let { File(it, "android-request.json").writeText(j.toString()) }
    }

    // ---- pictures of every page, and that nothing is cut off -------------------------------
    private val quiet = object : CardActions {
        override fun ask(q: String) {} ; override fun reply(q: String) {} ; override fun did() {} ; override fun notFound() {}
        override fun open(o: Open) {} ; override fun retry() {} ; override fun stop() {} ; override fun sayAgain() {}
        override fun talk(send: (String) -> Unit) {} ; override fun finishTalking() {} ; override fun stopTalking() {}
        override fun callTrusted() {} ; override fun writing(on: Boolean) {}
    }

    private fun words(v: View): List<TextView> = when (v) { is TextView -> listOf(v); is ViewGroup -> (0 until v.childCount).flatMap { words(v.getChildAt(it)) }; else -> emptyList() }

    private fun shoot(v: View, name: String, w: Int = 754, max: Int = 1500) {
        v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(max, View.MeasureSpec.AT_MOST))
        v.layout(0, 0, v.measuredWidth, v.measuredHeight)
        for (t in words(v).filter { it !is EditText }) {
            val l = t.layout ?: continue
            assertTrue("$name: \"${t.text}\" is cut off", l.height <= t.height - t.compoundPaddingTop - t.compoundPaddingBottom + 1)
        }
        val b = Bitmap.createBitmap(v.measuredWidth, v.measuredHeight, Bitmap.Config.ARGB_8888)
        Canvas(b).apply { drawColor(Color.LTGRAY); v.draw(this) }
        val dir = File(System.getProperty("tapalong.out") ?: "build/pages").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun card(lang: String, size: Float, show: Card.() -> Unit): Card {
        app.prefs.lang = lang; app.prefs.size = size; app.words.useLocal(lang)
        app.prefs.trustedName = "Ana"; app.prefs.trustedPhone = "555 0100"
        val themed = android.view.ContextThemeWrapper(app, R.style.Tapalong)
        return Card(themed, Kit(themed, app.prefs, app.words), app.prefs, quiet).apply(show).apply { maxHeight = 1500 }
    }

    @Test fun `draws the card in several languages and sizes`() {
        shoot(card("en", 1f) { home() }, "card-home-en")
        shoot(card("en", 1f) { shown(Step("tap", "Touch the green button with the white phone on it, at the bottom.", Box(0, 0, 1, 1), null, false, null)) }, "card-step-en")
        shoot(card("es", 1f) { shown(Step("tap", "Esto envía la foto a María. Si es correcto, toque la flecha azul.", null, null, true, null)) }, "card-careful-es")
        shoot(card("hi", 1.2f) { shown(Step("type", "सफ़ेद डिब्बे में यह लिखिए।", null, "नमस्ते", false, null)) }, "card-type-hi")
        shoot(card("ar", 1f) { shown(Step("danger", "هذه الرسالة تطلب رمزًا سريًا. لا ترسله لأحد.", null, null, false, null)) }, "card-danger-ar")
        shoot(card("ta", 1.45f) { shown(Step("tap", "கீழே உள்ள பச்சை பொத்தானைத் தொடுங்கள்.", null, null, false, null)) }, "card-step-ta-largest")
        shoot(card("de", 1.45f) { shown(Step("tap", "Drücken Sie auf den großen Knopf.", null, null, false, Open("settings", "wifi"))) }, "card-open-de-largest")
        shoot(card("en", 1f) { thinking("Make the writing bigger") }, "card-thinking-en")
        shoot(card("en", 1f) { typed({}) }, "card-type-en")
        shoot(card("en", 1f) { error("screen") }, "card-error-en")
    }

    @Test fun `walks through first start in order`() {
        app.prefs.server = "http://localhost"
        val a = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        fun texts() = words(a.window.decorView).map { it.text.toString() }
        fun press(label: String) = words(a.window.decorView).filterIsInstance<Button>().first { it.text.toString() == label }.performClick()
        fun page(n: String) = shoot(a.window.decorView, "app-$n", 786, 1702)
        org.robolectric.shadows.ShadowLooper.idleMainLooper(); page("1-language")
        press("English"); org.robolectric.shadows.ShadowLooper.idleMainLooper()
        assertTrue("What Tapalong can see" in texts()); page("2-privacy")
        press("I agree")
        assertTrue(app.prefs.agreed)
        assertTrue("Let Tapalong see your screen" in texts()); page("3-see")
        press("Take me there")
        assertEquals("android.settings.ACCESSIBILITY_SETTINGS", shadowOf(a).nextStartedActivity.action)
    }
}
