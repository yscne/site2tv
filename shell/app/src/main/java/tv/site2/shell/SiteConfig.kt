package tv.site2.shell

import org.json.JSONArray
import org.json.JSONObject

/** Where one row of the home screen comes from: a JSON feed, or a page read with CSS selectors. */
class RowSource(row: JSONObject) {
    val title: String = row.getString("title")
    val feed: String? = row.text("json")
    val page: String? = row.text("page")
    val items: String = row.getString("items")
    val link: String = row.getString("link")
    val label: String = row.getString("label")
    val image: String? = row.text("image")

    /** The part the focus engine needs to read this row from a page. */
    fun query(): JSONObject = JSONObject().put("items", items).put("link", link).put("label", label).put("image", image)
}

/** The app's own site, as written by the build tool. See appConfig in cli/src/profile.ts. */
class SiteConfig(json: JSONObject) {
    val url: String = json.getString("url")
    val color: String = json.text("color") ?: "#1f2a44"
    val allow: List<String> = json.optJSONArray("allow").strings()
    val userAgent: String? = json.text("userAgent")
    val stream: Regex? = json.text("stream")?.toRegex()
    val rows: List<RowSource> = json.optJSONArray("rows").objects().map(::RowSource)

    /** Hints for the focus engine, handed over as they are. */
    val page: JSONObject = json.optJSONObject("page") ?: JSONObject()
}

fun JSONObject.text(name: String): String? = if (isNull(name)) null else optString(name).ifEmpty { null }
fun JSONArray?.objects(): List<JSONObject> = List(this?.length() ?: 0) { this!!.optJSONObject(it) }.filterNotNull()
fun JSONArray?.strings(): List<String> = List(this?.length() ?: 0) { this!!.optString(it) }
