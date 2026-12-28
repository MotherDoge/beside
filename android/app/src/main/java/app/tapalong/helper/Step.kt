package app.tapalong.helper

import org.json.JSONArray
import org.json.JSONObject

/** A rectangle in whatever pixels the text around it says. */
data class Box(val x: Int, val y: Int, val w: Int, val h: Int) {
    val right get() = x + w
    val bottom get() = y + h
    fun scaled(k: Float) = Box((x * k).toInt(), (y * k).toInt(), (w * k).toInt(), (h * k).toInt())
    fun touches(o: Box) = x < o.right && o.x < right && y < o.bottom && o.y < bottom
}

data class Element(val id: Int, val role: String, val label: String, val box: Box)

/** One look at the screen. Boxes in [elements] and in the answer are in picture pixels; [scale] turns them back. */
class Look(val width: Int, val height: Int, val scale: Float, val app: String?, val jpeg: String?, val elements: List<Element>)

data class Open(val what: String, val value: String)

data class Step(val kind: String, val say: String, val box: Box?, val typeText: String?, val careful: Boolean, val open: Open?) {
    companion object {
        fun from(j: JSONObject) = Step(
            kind = j.getString("kind"),
            say = j.getString("say"),
            box = j.optJSONObject("box")?.let { Box(it.getInt("x"), it.getInt("y"), it.getInt("w"), it.getInt("h")) },
            typeText = if (j.isNull("type_text")) null else j.getString("type_text"),
            careful = j.optBoolean("careful"),
            open = j.optJSONObject("open")?.let { Open(it.getString("what"), it.getString("value")) },
        )
    }
}

data class Past(val say: String, val result: String)

class Question(val task: String, val said: String?, val history: List<Past>, val look: Look?) {
    fun json(lang: String): JSONObject = JSONObject()
        .put("lang", lang).put("platform", "android").put("task", task).putOpt("said", said)
        .put("history", JSONArray(history.map { JSONObject().put("say", it.say).put("result", it.result) }))
        .put("screen", look?.let { l ->
            JSONObject().put("width", l.width).put("height", l.height).putOpt("app", l.app).putOpt("image", l.jpeg)
                .put("elements", JSONArray(l.elements.map { e ->
                    JSONObject().put("id", e.id).put("role", e.role).put("label", e.label)
                        .put("box", JSONArray(listOf(e.box.x, e.box.y, e.box.w, e.box.h)))
                }))
        } ?: JSONObject.NULL)
}

/** Something went wrong that the card can explain: offline, busy, limit, declined, screen. */
class Trouble(val code: String) : Exception(code)
