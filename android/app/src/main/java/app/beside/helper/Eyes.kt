package app.beside.helper

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityService.ScreenshotResult
import android.accessibilityservice.AccessibilityService.TakeScreenshotCallback
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.os.Build
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityWindowInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import kotlin.coroutines.resume

/** Takes one look at the screen: a picture (Android 11 and later) and the list of what is on it. */
class Eyes(private val service: AccessibilityService, private val screen: () -> Rect,
           /** Where Beside's own button and words are just now. */
           private val mine: () -> List<Rect>) {

    suspend fun look(): Look {
        val area = screen()
        val windows = service.windows.filter { it.type != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY }.sortedByDescending { it.layer }
        val roots = windows.mapNotNull { it.root }
        val pkg = service.rootInActiveWindow?.packageName?.toString()
        val elements = withContext(Dispatchers.Default) { Elements.of(roots, area) }
        val picture = if (Build.VERSION.SDK_INT >= 30) capture() else null
        if (picture == null && elements.isEmpty()) throw Trouble("screen")

        val k = if (picture == null) 1f else minOf(1f, LONGEST / maxOf(area.width(), area.height()).toFloat())
        val jpeg = picture?.let { withContext(Dispatchers.Default) { encode(it, (area.width() * k).toInt(), (area.height() * k).toInt()) } }
        return Look((area.width() * k).toInt(), (area.height() * k).toInt(), 1 / k, pkg?.let(::appName), jpeg, elements.map { it.copy(box = it.box.scaled(k)) },
            guarded = pkg != null && GUARDED.any { it in pkg })
    }

    private fun appName(pkg: String) = try {
        service.packageManager.run { getApplicationLabel(getApplicationInfo(pkg, 0)).toString() }
    } catch (_: Exception) { null }

    @android.annotation.TargetApi(30)
    private suspend fun capture(): Bitmap? {
        var black = 0
        repeat(8) {
            when (val r = shot()) {
                is Bitmap -> {
                    // Beside stays on the screen while it works, and is painted over in the picture.
                    val own = mine()
                    cover(r, own, Color.BLACK)
                    if (!allBlack(r)) { cover(r, own, Color.GRAY); return r }
                    // An app that is just opening is black for a moment. A private one stays black.
                    if (++black == 4) throw Trouble("screen")
                    delay(600)
                }
                AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT -> delay(400)
                // The app keeps this screen private. Its words are left alone too.
                AccessibilityService.ERROR_TAKE_SCREENSHOT_SECURE_WINDOW -> throw Trouble("screen")
                else -> return null
            }
        }
        return null
    }

    @android.annotation.TargetApi(30)
    private suspend fun shot(): Any = suspendCancellableCoroutine { c ->
        service.takeScreenshot(Display.DEFAULT_DISPLAY, service.mainExecutor, object : TakeScreenshotCallback {
            override fun onSuccess(s: ScreenshotResult) {
                val soft = s.hardwareBuffer.use { b -> Bitmap.wrapHardwareBuffer(b, s.colorSpace)?.copy(Bitmap.Config.ARGB_8888, true) }
                if (c.isActive) c.resume(soft ?: AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERNAL_ERROR)
            }
            override fun onFailure(code: Int) { if (c.isActive) c.resume(code) }
        })
    }

    companion object {
        private const val LONGEST = 1400f
        /** Android's own pages that install apps and hand out permissions. */
        private val GUARDED = listOf("packageinstaller", "permissioncontroller")

        fun cover(b: Bitmap, places: List<Rect>, colour: Int) = Canvas(b).run { val p = Paint().apply { color = colour }; places.forEach { drawRect(it, p) } }

        fun encode(b: Bitmap, w: Int, h: Int): String {
            val out = ByteArrayOutputStream()
            Bitmap.createScaledBitmap(b, w, h, true).compress(Bitmap.CompressFormat.JPEG, 72, out)
            return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        }

        /** Before Android 14 a private screen comes back as plain black, with only the status bar left. */
        fun allBlack(b: Bitmap): Boolean {
            for (y in 1..40) for (x in 1..24)
                if (b.getPixel(x * (b.width - 1) / 25, b.height / 12 + y * (b.height * 10 / 12) / 42) and 0xFFFFFF != 0) return false
            return true
        }
    }
}
