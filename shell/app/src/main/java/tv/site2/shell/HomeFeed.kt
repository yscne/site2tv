package tv.site2.shell

import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

data class Card(val link: String, val label: String, val image: String?)
data class Row(val title: String, val cards: List<Card>)

/**
 * Fills the rows of the home screen. Last time's rows appear at once, so the app opens
 * quickly and also offline; fresh ones follow.
 */
class HomeFeed(
    private val sources: List<RowSource>,
    private val cache: File,
    private val userAgent: String,
    private val policy: NavigationPolicy,
    private val host: Host,
) {
    interface Host {
        fun onRow(index: Int, row: Row)
        /** All sources have answered or failed. */
        fun onLoaded()
        /** Opens a page out of sight and reads rows from it. The answer goes to [onPageRows]. */
        fun readPage(url: String, queries: JSONArray)
    }

    private val main = Handler(Looper.getMainLooper())
    private val rows = arrayOfNulls<Row>(sources.size)
    private val pages = ArrayDeque<String>()
    private var waiting = 0
    private var reading: String? = null
    private var loadedAt = 0L

    val isStale get() = System.currentTimeMillis() - loadedAt > MAX_AGE

    fun load() {
        if (waiting > 0) return
        loadedAt = System.currentTimeMillis()
        if (rows.all { it == null }) restore()
        val feeds = sources.withIndex().filter { it.value.feed != null }
        pages.clear()
        pages += sources.mapNotNull { it.page }.distinct()
        waiting = feeds.size + pages.size
        val threads = Executors.newFixedThreadPool(4)
        for ((index, source) in feeds) {
            threads.execute {
                val cards = try {
                    cardsFromJson(source, download(source.feed!!))
                } catch (error: Exception) {
                    Log.w("S2TV", "row \"${source.title}\" failed: $error")
                    emptyList()
                }
                main.post {
                    accept(index, cards)
                    finishOne()
                }
            }
        }
        threads.shutdown()
        nextPage()
    }

    // ---- Rows read from pages, one page after the other in the app's only WebView ----

    private val giveUp = Runnable { onPageRows(null) }

    private fun nextPage() {
        val url = pages.removeFirstOrNull() ?: return
        reading = url
        main.postDelayed(giveUp, 25_000)
        host.readPage(url, JSONArray(sources.filter { it.page == url }.map { it.query() }))
    }

    /** Pages are not trusted: this only counts while one is being read, and links are checked like all others. */
    fun onPageRows(found: JSONArray?) {
        val url = reading ?: return
        reading = null
        main.removeCallbacks(giveUp)
        sources.withIndex().filter { it.value.page == url }.forEachIndexed { at, (index, source) ->
            val cards = found?.optJSONArray(at).objects().map { Card(it.optString("link"), it.optString("label"), it.text("image")) }
            if (cards.isEmpty()) Log.w("S2TV", "row \"${source.title}\" found nothing on $url")
            accept(index, cards)
        }
        finishOne()
        nextPage()
    }

    /** The WebView is needed for something else. Rows still missing are read next time. */
    fun stopReading() {
        if (reading == null) return
        reading = null
        main.removeCallbacks(giveUp)
        waiting -= 1 + pages.size
        pages.clear()
        loadedAt = 0
        if (waiting == 0) finished()
    }

    private fun accept(index: Int, cards: List<Card>) {
        val safe = cards.filter { it.label.isNotBlank() && policy.check(it.link, userAsked = false) == NavigationPolicy.Verdict.ALLOW }
            .map { if (it.image != null && NavigationPolicy.hostOf(it.image) == null) it.copy(image = null) else it }
            .distinctBy { it.link }
        // An empty answer is more likely a hiccup than an empty site, so keep what was there.
        if (safe.isEmpty()) return
        rows[index] = Row(sources[index].title, safe)
        host.onRow(index, rows[index]!!)
    }

    private fun finishOne() {
        if (--waiting == 0) finished()
    }

    private fun finished() {
        save()
        host.onLoaded()
    }

    // ---- Cache ----

    private fun save() = try {
        cache.writeText(toJson(rows.filterNotNull()).toString())
    } catch (error: Exception) {
        Log.w("S2TV", "rows not saved: $error")
    }

    private fun restore() {
        val saved = try {
            fromJson(JSONArray(cache.readText()))
        } catch (_: Exception) {
            return
        }
        // Matched by title, because an update of the app may have changed its rows.
        for ((index, source) in sources.withIndex()) {
            saved.find { it.title == source.title }?.let { accept(index, it.cards) }
        }
    }

    private fun download(url: String): String {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 20_000
        connection.setRequestProperty("User-Agent", userAgent)
        connection.setRequestProperty("Accept", "application/json")
        try {
            check(connection.responseCode == 200) { "answered ${connection.responseCode}" }
            return connection.inputStream.bufferedReader().use { it.readText() }
        } finally {
            connection.disconnect()
        }
    }

    companion object {
        private const val MAX_AGE = 30 * 60_000L
        private val PLACEHOLDER = Regex("\\{([^{}]+)\\}")

        /** Follows a dotted path such as `thumbnails.0.url`. An empty path is the value itself. */
        fun lookup(value: Any?, path: String): Any? {
            var at = value
            for (step in path.split('.').filter { it.isNotEmpty() }) {
                at = when (at) {
                    is JSONObject -> at.opt(step)
                    is JSONArray -> step.toIntOrNull()?.let(at::opt)
                    else -> null
                }
            }
            return at.takeIf { it != JSONObject.NULL }
        }

        /** `/watch/{id}` with the item's own values, or null when one is missing. */
        fun fill(template: String, item: Any): String? {
            var complete = true
            val text = PLACEHOLDER.replace(template) { match ->
                // Some feeds give a list where others give one value.
                val value = lookup(item, match.groupValues[1]).let { if (it is JSONArray) it.opt(0) else it }
                if (value == null || value is JSONObject || value.toString().isEmpty()) complete = false
                value.toString()
            }
            return text.takeIf { complete }
        }

        fun cardsFromJson(source: RowSource, text: String): List<Card> {
            val base = URL(source.feed)
            val list = lookup(JSONTokener(text).nextValue(), source.items) as? JSONArray ?: return emptyList()
            return list.objects().mapNotNull { item ->
                val link = fill(source.link, item) ?: return@mapNotNull null
                val label = fill(source.label, item) ?: return@mapNotNull null
                Card(URL(base, link).toString(), label, source.image?.let { fill(it, item) }?.let { URL(base, it).toString() })
            }
        }

        fun toJson(rows: List<Row>) = JSONArray(rows.map { row ->
            JSONObject().put("title", row.title).put("cards", JSONArray(row.cards.map {
                JSONObject().put("link", it.link).put("label", it.label).put("image", it.image)
            }))
        })

        fun fromJson(json: JSONArray): List<Row> = json.objects().map { row ->
            Row(row.getString("title"), row.optJSONArray("cards").objects().map { Card(it.getString("link"), it.getString("label"), it.text("image")) })
        }
    }
}
