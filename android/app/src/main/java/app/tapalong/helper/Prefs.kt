package app.tapalong.helper

import android.content.Context
import android.content.SharedPreferences

class Prefs(context: Context) {
    private val p = context.getSharedPreferences("tapalong", Context.MODE_PRIVATE)
    var token: String? get() = p.getString("token", null) ; set(v) = p.edit { putString("token", v) }
    /** The person's language, e.g. "hi-IN". Set at first start. */
    var lang: String get() = p.getString("lang", "en")!! ; set(v) = p.edit { putString("lang", v) }
    /** Test builds only: the address of the server being tried out. */
    var server: String? get() = p.getString("server", null) ; set(v) = p.edit { putString("server", v) }
    val langChosen get() = p.contains("lang")
    var agreed: Boolean get() = p.getBoolean("agreed", false) ; set(v) = p.edit { putBoolean("agreed", v) }
    var micAsked: Boolean get() = p.getBoolean("micAsked", false) ; set(v) = p.edit { putBoolean("micAsked", v) }
    var size: Float get() = p.getFloat("size", 1f) ; set(v) = p.edit { putFloat("size", v) }
    var readAloud: Boolean get() = p.getBoolean("readAloud", true) ; set(v) = p.edit { putBoolean("readAloud", v) }
    var trustedName: String get() = p.getString("trustedName", "")!! ; set(v) = p.edit { putString("trustedName", v) }
    var trustedPhone: String get() = p.getString("trustedPhone", "")!! ; set(v) = p.edit { putString("trustedPhone", v) }
}

private inline fun SharedPreferences.edit(change: SharedPreferences.Editor.() -> Unit) = edit().apply(change).apply()
