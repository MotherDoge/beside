package app.beside.helper

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

class Api(private val base: () -> String, private val prefs: Prefs) {
    suspend fun step(q: Question): Step {
        val r = withDevice("POST", "/v1/step", q.json(prefs.lang).toString())
        return try { Step.from(r) } catch (_: JSONException) { throw Trouble("busy") }
    }

    /** [wav] in base64. The words that were said, or nothing. */
    suspend fun hear(wav: String): String =
        withDevice("POST", "/v1/hear", JSONObject().put("lang", prefs.lang).put("wav", wav).toString()).optString("text").trim()

    suspend fun strings(lang: String): JSONObject = withDevice("GET", "/v1/strings?lang=$lang", null)

    private suspend fun withDevice(method: String, path: String, body: String?): JSONObject {
        repeat(2) {
            val token = prefs.token ?: send("POST", "/v1/device", "", null).getString("token").also { t -> prefs.token = t }
            try { return send(method, path, body, token) }
            catch (e: Trouble) { if (e.code != "device") throw e }
            prefs.token = null   // the server no longer knows this phone: ask for a new token, once
        }
        throw Trouble("busy")
    }

    private suspend fun send(method: String, path: String, body: String?, token: String?): JSONObject = runInterruptible(Dispatchers.IO) {
        try {
            val c = URL(base() + path).openConnection() as HttpURLConnection
            try {
                c.requestMethod = method
                c.connectTimeout = 15_000
                c.readTimeout = 100_000
                token?.let { c.setRequestProperty("Authorization", "Bearer $it") }
                if (body != null) { c.doOutput = true; c.outputStream.use { it.write(body.toByteArray()) } }
                val ok = c.responseCode in 200..299
                val text = (if (ok) c.inputStream else c.errorStream)?.use { it.readBytes().decodeToString() }.orEmpty()
                val json = try { JSONObject(text) } catch (_: JSONException) { JSONObject() }
                if (!ok) throw Trouble(json.optString("error").takeIf { it in setOf("limit", "declined", "device") } ?: "busy")
                json
            } finally { c.disconnect() }
        } catch (e: IOException) { throw Trouble("offline") }
    }
}
