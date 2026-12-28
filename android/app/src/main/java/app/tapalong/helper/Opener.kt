package app.tapalong.helper

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import java.util.Locale

/** The one thing Tapalong does by itself, and only when the person presses the button that says so. */
class Opener(private val context: Context) {
    fun open(o: Open): Boolean {
        val intent = when (o.what) {
            "app" -> app(o.value)
            // Opens the phone app with the number filled in. The person presses call.
            "dial" -> Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", o.value, null))
            "web" -> Uri.parse(o.value).takeIf { it.scheme == "https" }?.let { Intent(Intent.ACTION_VIEW, it) }
            "settings" -> Intent(SETTINGS[o.value] ?: Settings.ACTION_SETTINGS)
            else -> null
        } ?: return false
        return try { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true }
        catch (_: ActivityNotFoundException) { false } catch (_: SecurityException) { false }
    }

    private fun app(name: String): Intent? {
        val pm = context.packageManager
        val want = plain(name)
        if (want.isEmpty()) return null
        return pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.activityInfo.packageName to plain(it.loadLabel(pm).toString()) }
            .filter { (_, label) -> label.isNotEmpty() && (want in label || (label.length >= 3 && label in want)) }
            // The exact name first, then the closest one: "Photos" before "Photos Backup".
            .minByOrNull { (_, label) -> kotlin.math.abs(label.length - want.length) }
            ?.let { pm.getLaunchIntentForPackage(it.first) }
    }

    private fun plain(s: String) = s.lowercase(Locale.ROOT).filter { it.isLetterOrDigit() }

    private companion object {
        val SETTINGS = mapOf(
            "wifi" to Settings.ACTION_WIFI_SETTINGS, "bluetooth" to Settings.ACTION_BLUETOOTH_SETTINGS,
            "display" to Settings.ACTION_DISPLAY_SETTINGS, "sound" to Settings.ACTION_SOUND_SETTINGS,
            "apps" to Settings.ACTION_APPLICATION_SETTINGS, "accessibility" to Settings.ACTION_ACCESSIBILITY_SETTINGS,
        )
    }
}
