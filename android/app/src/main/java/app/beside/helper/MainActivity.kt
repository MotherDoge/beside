package app.beside.helper

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.window.OnBackInvokedDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.util.Locale

/** First start and settings. Everything else happens on the card, over the app the person is using. */
class MainActivity : Activity(), CoroutineScope by MainScope() {
    private val app get() = application as BesideApp
    private val prefs get() = app.prefs
    private val t get() = app.words
    private lateinit var kit: Kit
    private lateinit var scroll: ScrollView
    private var where = ""

    companion object {
        /** The person has gone to turn the switch on. The helper brings them back when it starts. */
        var waitingForSwitch = false
        /** One of our own pages with a big button is on the screen. */
        var busy = false
        /** Pages the person went to. Coming back to the app must not take them away. */
        private val INSIDE = setOf("settings", "language", "computer")
    }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        kit = Kit(this, prefs, app.words)
        if (!prefs.langChosen) app.words.useLocal(Locale.getDefault().toLanguageTag())
        scroll = ScrollView(this).apply {
            setBackgroundColor(getColor(R.color.paper)); isFillViewport = true
            setOnApplyWindowInsetsListener { v, i ->
                if (android.os.Build.VERSION.SDK_INT >= 30) i.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime() or WindowInsets.Type.displayCutout()).let { v.setPadding(it.left, it.top, it.right, it.bottom) }
                i
            }
        }
        setContentView(scroll)
        if (android.os.Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
    }

    override fun onResume() { super.onResume(); if (where !in INSIDE) next() else busy(true) }
    override fun onPause() { super.onPause(); busy(false) }
    private fun busy(now: Boolean) { busy = now; HelperService.now?.changed() }
    override fun onDestroy() { cancel(); super.onDestroy() }
    // Android 13 and later use the callback registered in onCreate.
    @android.annotation.SuppressLint("GestureBackNavigation") @Deprecated("Android 12 and older") override fun onBackPressed() = back()
    private fun back() { if (where == "computer") settings() else if (prefs.langChosen && where in INSIDE) next() else moveTaskToBack(true) }

    /** The first thing that is still missing. */
    private fun next(): Unit = when {
        BuildConfig.DEBUG && prefs.server == null -> testServer()
        !prefs.langChosen -> language()
        !prefs.agreed -> privacy()
        !helperOn() -> see()
        !prefs.micAsked && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED -> hear()
        else -> home()
    }

    private fun helperOn(): Boolean {
        if (HelperService.now != null) return true
        val on = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
        return on.split(':').any { it.startsWith("$packageName/") }
    }

    /** Only in test builds, for the person building Beside. A released app knows its server. */
    private fun testServer() {
        val box = kit.box("https://…", BuildConfig.SERVER, InputType.TYPE_TEXT_VARIATION_URI or InputType.TYPE_CLASS_TEXT)
        page("server", kit.title("Test build"), kit.body("The address of the Beside server to use. People who install the released app never see this page."), box,
            kit.touch("Use this server") { prefs.server = box.text.toString().trim().trimEnd('/'); next() })
    }

    // ---- pages --------------------------------------------------------------------
    private fun language() {
        where = "language"
        val now = if (prefs.langChosen) prefs.lang else Locale.getDefault().toLanguageTag()
        val all = app.words.languages(now)
        val mine = all.firstOrNull { it.code == Words.fileKey(now) }
        val list = kit.column()
        val note = kit.body("").apply { visibility = View.GONE }
        fun pick(l: Language) {
            // Keep the region the phone already has for this language: hi becomes hi-IN, for the voice.
            val tag = if (Words.fileKey(now) == l.code) now else l.code
            launch {
                note.text = t["language_getting"]; note.visibility = if (t.has(tag)) View.GONE else View.VISIBLE
                try { t.use(tag); prefs.lang = tag; HelperService.now?.changed(); where = ""; next() }
                catch (e: Trouble) { note.text = t["err_language"]; note.visibility = View.VISIBLE }
            }
        }
        var asked = ""
        fun fill(q: String) {
            list.removeAllViews()
            val find = q.trim().lowercase()
            asked = find
            val (ready, rest) = all.filter { it != mine && (find.isEmpty() || find in it.own.lowercase() || find in it.name.lowercase() || find == it.code) }.partition { it.bundled }
            fun add(some: List<Language>) = some.forEach { l ->
                list.addView(kit.act(if (l.own == l.name) l.own else "${l.own}\n${l.name}") { pick(l) }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { bottomMargin = kit.dp(8) })
            }
            add(ready)
            // The rest a moment later: an old phone needs a while to draw 150 buttons.
            list.post { if (find == asked) add(rest) }
        }
        fill("")
        val find = kit.box(t["find_language"], type = InputType.TYPE_CLASS_TEXT).apply {
            addTextChangedListener(object : TextWatcher {
                override fun afterTextChanged(s: Editable) = fill(s.toString())
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            })
        }
        page("language", kit.title(t["language"]), mine?.let { m -> kit.touch(m.own) { pick(m) } }, note, find, list)
    }

    private fun privacy(): Unit = page("privacy", kit.title(t["privacy_title"]), kit.body(t["privacy_do"]),
        kit.touch(t["agree"]) { prefs.agreed = true; HelperService.now?.changed(); next() }, kit.act(t["disagree"]) { moveTaskToBack(true) })

    private fun see(): Unit = page("see", kit.title(t["setup_see_title"]), kit.body(t["setup_see_body"]), kit.body(t["setup_see_steps"]),
        kit.touch(t["take_me_there"]) { openSwitch() })

    /** The page with the switch, as close to Beside as each phone allows. */
    private fun openSwitch() {
        waitingForSwitch = true
        // Samsung keeps other apps' services one page further in; this goes straight to that page.
        if (android.os.Build.MANUFACTURER.equals("samsung", true)) try {
            return startActivity(Intent("com.samsung.accessibility.installed_service").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {}
        // Many phones slide to this entry and light it up. The others ignore it.
        val me = android.content.ComponentName(this, HelperService::class.java).flattenToString()
        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra(":settings:fragment_args_key", me)
            .putExtra(":settings:show_fragment_args", Bundle().apply { putString(":settings:fragment_args_key", me) }))
    }

    private fun hear(): Unit = page("hear", kit.title(t["setup_mic_title"]), kit.body(t["setup_mic_body"]),
        kit.touch(t["allow"]) { prefs.micAsked = true; requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1) },
        kit.act(t["skip"]) { prefs.micAsked = true; next() })

    override fun onRequestPermissionsResult(code: Int, asked: Array<out String>, got: IntArray) { super.onRequestPermissionsResult(code, asked, got); next() }

    private fun home(): Unit = page("home", kit.title(t["ready_title"]), kit.body(t["ready_body"]), kit.quotes(t["example_1"], t["example_2"], t["example_3"]),
        // Out of the way first, so Beside looks at the phone and not at itself.
        kit.touch(t["ask_button"], mic = true) { startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); HelperService.now?.begin() },
        kit.act(t["settings"]) { settings() })

    private fun settings() {
        val name = kit.box(t["trusted_name"], prefs.trustedName, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PERSON_NAME)
        val phone = kit.box(t["trusted_phone"], prefs.trustedPhone, InputType.TYPE_CLASS_PHONE)
        val half = kit.body(t["trusted_both"]).apply { visibility = View.GONE; accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
        // One without the other is kept too: nobody should have to write it twice.
        fun keep() { prefs.trustedName = name.text.toString().trim(); prefs.trustedPhone = phone.text.toString().trim() }
        fun save() {
            keep()
            val empty = if (prefs.trustedName.isEmpty()) name else phone
            if (prefs.trustedName.isEmpty() == prefs.trustedPhone.isEmpty()) next() else { half.visibility = View.VISIBLE; empty.requestFocus() }
        }
        fun again() { keep(); settings() }
        val sizes = listOf(1f to "text_normal", 1.2f to "text_large", 1.45f to "text_largest").map { (s, k) ->
            kit.choice(t[k], prefs.size == s) { prefs.size = s; again() }
        }
        page("settings", kit.title(t["settings"]),
            kit.act(t["language"]) { keep(); language() },
            kit.column(kit.body(t["text_size"]), kit.pair(*sizes.toTypedArray()), gap = 6),
            kit.choice(t["read_aloud"], prefs.readAloud, "☐ ") { prefs.readAloud = !prefs.readAloud; again() },
            kit.act(t["computer_title"]) { keep(); computer() },
            kit.column(kit.title(t["trusted_title"]), kit.body(t["trusted_body"]), gap = 4),
            kit.column(kit.body(t["trusted_name"]), name, kit.body(t["trusted_phone"]), phone, half, gap = 6),
            kit.touch(t["save"]) { save() })
    }

    private var finding: Job? = null

    /** Connects this phone to the person's computer. */
    private fun computer(trouble: String? = null) {
        finding?.cancel()
        val name = app.computer.name
        if (name != null) return page("computer", kit.title(t["computer_title"]), kit.body(t.named("computer_ready", name)),
            kit.touch(t["close"]) { next() }, kit.act(t.named("computer_forget", name)) { app.computer.forget(); computer() })
        page("computer", kit.title(t["computer_title"]), trouble?.let { kit.body(t[it]) }, kit.body(t["computer_body"]), kit.body(t.named("computer_steps", t["phone_connect"])),
            kit.touch(t["computer_find"]) { find() }, kit.act(t["back"]) { settings() })
    }

    private fun find() {
        fun back() = kit.act(t["back"]) { computer() }
        page("computer", kit.title(t["computer_title"]), kit.body(t["computer_looking"]), back())
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        finding = launch {
            try {
                app.computer.connect { code -> runOnUiThread {
                    if (finding?.isActive == true) page("computer", kit.title(t["computer_title"]), kit.body(t["computer_code"]), kit.number(code), back())
                } }
                computer()
            } catch (e: Trouble) { computer(e.code) }
            finally { window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        }
    }

    private fun page(id: String, vararg views: View?) {
        val same = where == id
        val at = scroll.scrollY
        where = id
        busy(id != "home")
        kit.direction(scroll)
        scroll.removeAllViews()
        val col = kit.column(*views, gap = 16).apply { setPadding(kit.dp(20), kit.dp(24), kit.dp(20), kit.dp(28)) }
        // On a tablet the lines stay short enough to read.
        val wide = resources.displayMetrics.widthPixels
        scroll.addView(FrameLayout(this).apply { addView(col, FrameLayout.LayoutParams(minOf(wide, kit.dp(620)), WRAP_CONTENT, android.view.Gravity.CENTER_HORIZONTAL)) }, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        scroll.post { scroll.scrollTo(0, if (same) at else 0) }
    }
}
