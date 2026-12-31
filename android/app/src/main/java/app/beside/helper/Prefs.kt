package app.beside.helper

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject

class Prefs(context: Context) {
    private val p = context.getSharedPreferences("beside", Context.MODE_PRIVATE)
    var token: String? get() = p.getString("token", null) ; set(v) = p.edit { putString("token", v) }
    /** The person's language, e.g. "hi-IN". Set at first start. */
    var lang: String get() = p.getString("lang", "en")!! ; set(v) = p.edit { putString("lang", v) }
    /** Test builds only: the address of the server being tried out. */
    var server: String? get() = p.getString("server", null) ; set(v) = p.edit { putString("server", v) }
    val langChosen get() = p.contains("lang")
    /** To Beside seeing, hearing and pressing. An older yes was only to seeing. */
    var agreed: Boolean get() = p.getBoolean("agreedToActing", false) ; set(v) = p.edit { putBoolean("agreedToActing", v) }
    /** Where the person put the button: which side, and how far down (0 to 1). */
    var bubbleLeft: Boolean get() = p.getBoolean("bubbleLeft", false) ; set(v) = p.edit { putBoolean("bubbleLeft", v) }
    var bubbleAt: Float get() = p.getFloat("bubbleAt", 0.62f) ; set(v) = p.edit { putFloat("bubbleAt", v) }
    var micAsked: Boolean get() = p.getBoolean("micAsked", false) ; set(v) = p.edit { putBoolean("micAsked", v) }
    var size: Float get() = p.getFloat("size", 1f) ; set(v) = p.edit { putFloat("size", v) }
    var readAloud: Boolean get() = p.getBoolean("readAloud", true) ; set(v) = p.edit { putBoolean("readAloud", v) }
    /** The connected computer: its name, where it was last, and the keys. It never leaves this phone. */
    var computer: JSONObject? get() = p.getString("computer", null)?.let(::JSONObject) ; set(v) = p.edit { putString("computer", v?.toString()) }
    var trustedName: String get() = p.getString("trustedName", "")!! ; set(v) = p.edit { putString("trustedName", v) }
    var trustedPhone: String get() = p.getString("trustedPhone", "")!! ; set(v) = p.edit { putString("trustedPhone", v) }
    /** Someone to call. Only with both a name and a number. */
    val trusted get() = trustedName.isNotEmpty() && trustedPhone.isNotEmpty()
}

private inline fun SharedPreferences.edit(change: SharedPreferences.Editor.() -> Unit) = edit().apply(change).apply()
