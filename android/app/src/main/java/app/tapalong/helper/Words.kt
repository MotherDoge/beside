package app.tapalong.helper

import android.content.Context
import android.icu.util.ULocale
import org.json.JSONObject
import java.io.File
import java.util.Locale

data class Language(val code: String, val own: String, val name: String, val bundled: Boolean)

/** The words on the buttons. 39 languages are in the app; the server makes the rest on first use. */
class Words(private val context: Context, private val api: Api) {
    private val english = JSONObject(asset("en"))
    private var now = english

    operator fun get(key: String): String = now.optString(key).ifEmpty { english.getString(key) }
    fun named(key: String, name: String) = get(key).replace("{name}", name)

    fun bundled(): List<String> = context.assets.list("strings")!!.filter { it.endsWith(".json") }.map { it.removeSuffix(".json") }
    fun has(tag: String) = fileKey(tag).let { it in bundled() || cached(it).exists() }

    /** Loads words that are on the phone. English until then, or if there are none. */
    fun useLocal(tag: String) {
        val key = fileKey(tag)
        now = when { key in bundled() -> JSONObject(asset(key)); cached(key).exists() -> JSONObject(cached(key).readText()); else -> english }
    }

    /** Fetches the words when the phone doesn't have them. Throws [Trouble] without changing anything. */
    suspend fun use(tag: String) {
        if (!has(tag)) {
            val words = api.strings(tag)
            cached(fileKey(tag)).writeText(words.toString())
        }
        useLocal(tag)
    }

    fun languages(inLang: String): List<Language> {
        val here = Locale.forLanguageTag(inLang)
        val bundled = bundled().toSet()
        return (bundled + MORE).map { code ->
            val l = Locale.forLanguageTag(code)
            Language(code, l.getDisplayName(l), l.getDisplayName(here), code in bundled)
        }.filter { it.own != it.code }.sortedWith(compareBy({ !it.bundled }, { it.own.lowercase() }))
    }

    private fun asset(key: String) = context.assets.open("strings/$key.json").use { it.readBytes().decodeToString() }
    private fun cached(key: String) = File(context.filesDir, "words-$key.json")

    companion object {
        /** Script first, region ignored: zh-TW needs zh-Hant, hi-IN is just hi. Same rule as the server. */
        fun fileKey(tag: String): String {
            val l = ULocale.forLanguageTag(tag)
            val lang = l.language
            val script = ULocale.addLikelySubtags(l).script
            return if (script == ULocale.addLikelySubtags(ULocale(lang)).script) lang else "$lang-$script"
        }
        private val MORE = ("af ak am as az be bg bho bm bs ca ceb ckb cy da ee et eu fi fo fy ga gd gl gn ha haw hr ht hy ig ilo is jv ka kk km ku ky lb lg ln lo lt lv mai mg mi mk mn my ne no ny om or ps qu rw sd si sk sl sm sn so sq sr st su tg ti tk to tt ug uz wo xh yi yo yue zu").split(" ")
    }
}
