package app.beside.helper

import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject

/** A rectangle in whatever pixels the text around it says. */
data class Box(val x: Int, val y: Int, val w: Int, val h: Int) {
    val right get() = x + w
    val bottom get() = y + h
    fun scaled(k: Float) = Box((x * k).toInt(), (y * k).toInt(), (w * k).toInt(), (h * k).toInt())
    fun touches(o: Box) = x < o.right && o.x < right && y < o.bottom && o.y < bottom
}

/** [node] stays on the phone: it is the thing itself, to press it. */
data class Element(val id: Int, val role: String, val label: String, val box: Box, val node: AccessibilityNodeInfo? = null)

/**
 * One look at the screen. Boxes in [elements] and in the answer are in picture pixels; [scale] turns them back.
 * [guarded]: Android is asking to install something or to allow something, so every press needs the person's yes.
 */
class Look(val width: Int, val height: Int, val scale: Float, val app: String?, val jpeg: String?, val elements: List<Element>, val guarded: Boolean = false)

data class Open(val what: String, val value: String)

data class Step(val kind: String, val say: String, val box: Box?, val typeText: String?, val careful: Boolean, val open: Open?,
                val targetId: Int? = null, val direction: String = "down", val submit: Boolean = false, val note: String? = null) {
    companion object {
        fun from(j: JSONObject) = Step(
            kind = j.getString("kind"),
            say = j.getString("say"),
            box = j.optJSONObject("box")?.let { Box(it.getInt("x"), it.getInt("y"), it.getInt("w"), it.getInt("h")) },
            typeText = if (j.isNull("type_text")) null else j.getString("type_text"),
            careful = j.optBoolean("careful"),
            open = j.optJSONObject("open")?.let { Open(it.getString("what"), it.getString("value")) },
            targetId = if (j.isNull("target_id")) null else j.getInt("target_id"),
            direction = j.optString("direction", "down"),
            submit = j.optBoolean("submit"),
            note = if (j.isNull("note")) null else j.getString("note"),
        )
    }
}

/** [note] is all that is left of a screen once it is gone. */
data class Past(val say: String, val result: String, val note: String? = null)

class Question(val task: String, val said: String?, val history: List<Past>, val look: Look?, val computer: Boolean = false) {
    fun json(lang: String): JSONObject = JSONObject()
        .put("lang", lang).put("platform", "android").put("mode", "do").put("task", task).putOpt("said", said)
        .put("computer", computer)
        .put("history", JSONArray(history.map { JSONObject().put("say", it.say).put("result", it.result).putOpt("note", it.note) }))
        .put("screen", look?.let { l ->
            JSONObject().put("width", l.width).put("height", l.height).putOpt("app", l.app).putOpt("image", l.jpeg)
                .put("elements", JSONArray(l.elements.map { e ->
                    JSONObject().put("id", e.id).put("role", e.role).put("label", e.label)
                        .put("box", JSONArray(listOf(e.box.x, e.box.y, e.box.w, e.box.h)))
                }))
        } ?: JSONObject.NULL)
}

/** Something went wrong that the panel can explain, by its name in Panel.error. */
class Trouble(val code: String) : Exception(code)
