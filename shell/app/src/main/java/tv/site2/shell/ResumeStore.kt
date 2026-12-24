package tv.site2.shell

import android.content.SharedPreferences
import org.json.JSONObject

/** Remembers how far each video was watched. */
class ResumeStore(private val prefs: SharedPreferences) {
    data class Spot(val time: Double, val duration: Double)

    fun save(page: String, time: Double, duration: Double) {
        if (duration < MIN_DURATION) return
        val editor = prefs.edit()
        if (isWorthSaving(time, duration)) {
            editor.putString(page, JSONObject().put("t", time).put("d", duration).put("at", System.currentTimeMillis()).toString())
        } else if (time > duration * FINISHED) {
            editor.remove(page)
        }
        editor.apply()
        if (prefs.all.size > MAX_ENTRIES) dropOldest()
    }

    /** The saved spot, only if it belongs to this very video and not to an advert before it. */
    fun find(page: String, duration: Double): Spot? {
        val saved = prefs.getString(page, null)?.let(::JSONObject) ?: return null
        return Spot(saved.getDouble("t"), saved.getDouble("d")).takeIf { matches(it, duration) }
    }

    private fun dropOldest() {
        val oldest = prefs.all.entries
            .sortedBy { (_, value) -> JSONObject(value as String).optLong("at") }
            .take(MAX_ENTRIES / 5)
        prefs.edit().apply { oldest.forEach { remove(it.key) } }.apply()
    }

    companion object {
        const val MIN_DURATION = 60.0
        private const val FINISHED = 0.95
        private const val MAX_ENTRIES = 500

        fun isWorthSaving(time: Double, duration: Double) = time > 10 && time <= duration * FINISHED
        fun matches(spot: Spot, duration: Double) = kotlin.math.abs(spot.duration - duration) < 2
    }
}
