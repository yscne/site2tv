package tv.site2.shell

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/** Title, clock and progress bar shown over a playing video. It never takes focus. */
class PlayerOverlay(context: Context) : FrameLayout(context) {
    private val density = resources.displayMetrics.density
    private fun dp(value: Int) = (value * density).toInt()

    private fun label(size: Float, bold: Boolean = false) = TextView(context).apply {
        setTextColor(Color.WHITE)
        textSize = size
        if (bold) typeface = Typeface.DEFAULT_BOLD
        maxLines = 1
        ellipsize = android.text.TextUtils.TruncateAt.END
    }

    private val title = label(20f, bold = true)
    private val state = label(16f)
    private val clock = label(16f)
    private val done = View(context).apply { setBackgroundColor(Color.WHITE) }
    private val rest = View(context).apply { setBackgroundColor(0x55FFFFFF) }
    private val bar = LinearLayout(context).apply {
        addView(done, LinearLayout.LayoutParams(0, MATCH_PARENT, 0f))
        addView(rest, LinearLayout.LayoutParams(0, MATCH_PARENT, 1f))
    }
    private val hide = Runnable { visibility = GONE }

    init {
        visibility = GONE
        isFocusable = false
        val panel = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            // 48 dp keeps text clear of the edges that some TVs cut off.
            setPadding(dp(48), dp(64), dp(48), dp(32))
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(Color.TRANSPARENT, 0xE6000000.toInt()))
            addView(title)
            addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, dp(4)).apply { setMargins(0, dp(14), 0, dp(10)) })
            addView(
                LinearLayout(context).apply {
                    addView(state, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
                    addView(clock)
                },
            )
        }
        addView(panel, LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM))
    }

    /** With [stay] the overlay remains until the next call, as it should while paused. */
    fun show(name: String, status: String, time: Double, duration: Double, stay: Boolean) {
        update(name, status, time, duration)
        visibility = VISIBLE
        removeCallbacks(hide)
        if (!stay) postDelayed(hide, 3500)
    }

    /** Keeps the clock running without putting off the moment the overlay hides. */
    fun update(name: String, status: String, time: Double, duration: Double) {
        title.text = name
        state.text = status
        clock.text = when {
            duration > 0 -> "${format(time)} / ${format(duration)}"
            // Without a length it is a live stream, or has simply not loaded yet.
            time > 0 -> resources.getString(R.string.live)
            else -> ""
        }
        val part = if (duration > 0) (time / duration).coerceIn(0.0, 1.0).toFloat() else 0f
        bar.visibility = if (duration > 0) VISIBLE else INVISIBLE
        (done.layoutParams as LinearLayout.LayoutParams).weight = part
        (rest.layoutParams as LinearLayout.LayoutParams).weight = 1 - part
        bar.requestLayout()
    }

    fun dismiss() {
        removeCallbacks(hide)
        visibility = GONE
    }

    companion object {
        fun format(seconds: Double): String {
            val s = seconds.toInt()
            val clock = "%02d:%02d".format(s / 60 % 60, s % 60)
            return if (s >= 3600) "${s / 3600}:$clock" else clock
        }
    }
}
