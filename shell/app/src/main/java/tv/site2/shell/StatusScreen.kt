package tv.site2.shell

import android.content.Context
import android.graphics.Color
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/** Full-screen splash while starting, and the message shown when a page cannot be loaded. */
class StatusScreen(context: Context) : LinearLayout(context) {
    private val message = TextView(context).apply {
        setTextColor(Color.WHITE)
        textSize = 20f
        gravity = Gravity.CENTER
    }

    var isError = false
        private set

    init {
        orientation = VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(Color.BLACK)
        val density = resources.displayMetrics.density
        addView(
            ImageView(context).apply { setImageResource(R.drawable.banner) },
            LayoutParams((320 * density).toInt(), (180 * density).toInt()),
        )
        addView(message, LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = (28 * density).toInt() })
    }

    fun splash() {
        isError = false
        message.setText(R.string.loading)
        visibility = VISIBLE
    }

    fun error(text: String) {
        isError = true
        message.text = text
        visibility = VISIBLE
    }

    fun dismiss() {
        isError = false
        visibility = GONE
    }
}
