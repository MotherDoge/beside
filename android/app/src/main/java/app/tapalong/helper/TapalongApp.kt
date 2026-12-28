package app.tapalong.helper

import android.app.Application

class TapalongApp : Application() {
    val prefs by lazy { Prefs(this) }
    val api by lazy { Api({ prefs.server.takeIf { BuildConfig.DEBUG } ?: BuildConfig.SERVER }, prefs) }
    val words by lazy { Words(this, api).apply { useLocal(prefs.lang) } }
}
