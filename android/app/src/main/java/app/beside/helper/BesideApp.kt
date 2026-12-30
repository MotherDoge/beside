package app.beside.helper

import android.app.Application

class BesideApp : Application() {
    val prefs by lazy { Prefs(this) }
    val api by lazy { Api({ prefs.server.takeIf { BuildConfig.DEBUG } ?: BuildConfig.SERVER }, prefs) }
    val computer by lazy { Computer(this, prefs) }
    val words by lazy { Words(this, api).apply { useLocal(prefs.lang) } }
}
