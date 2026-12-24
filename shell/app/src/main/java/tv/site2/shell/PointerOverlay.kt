package tv.site2.shell

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View

/** A mouse pointer moved with the arrows, for the few things focus cannot reach. */
class PointerOverlay(context: Context, private val target: () -> View, private val tap: (Float, Float) -> Unit) : View(context) {
    private val density = resources.displayMetrics.density
    private var px = -1f
    private var py = -1f
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
    private val edge = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.BLACK
        style = Paint.Style.STROKE
        strokeWidth = 2 * density
        strokeJoin = Paint.Join.ROUND
    }
    private val arrow = Path().apply {
        moveTo(0f, 0f); lineTo(0f, 26f); lineTo(6.5f, 20f); lineTo(11f, 30f)
        lineTo(15f, 28f); lineTo(10.5f, 18.5f); lineTo(19f, 18f); close()
        transform(android.graphics.Matrix().apply { setScale(density, density) })
    }

    init {
        visibility = GONE
    }

    val isOn get() = visibility == VISIBLE

    fun toggle() {
        if (px < 0) {
            px = target().width / 2f
            py = target().height / 2f
        }
        visibility = if (isOn) GONE else VISIBLE
    }

    fun onKey(event: KeyEvent): Boolean {
        val (dx, dy) = when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT -> -1 to 0
            KeyEvent.KEYCODE_DPAD_RIGHT -> 1 to 0
            KeyEvent.KEYCODE_DPAD_UP -> 0 to -1
            KeyEvent.KEYCODE_DPAD_DOWN -> 0 to 1
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> {
                if (event.repeatCount == 0) tap(px, py)
                return true
            }
            else -> return false
        }
        // Slow at first for aiming, faster when held for crossing the screen.
        val step = (10 + 4 * event.repeatCount.coerceAtMost(12)) * density
        val y = py + dy * step
        px = (px + dx * step).coerceIn(0f, width - 1f)
        py = y.coerceIn(0f, height - 1f)
        if (y != py) mouse(MotionEvent.ACTION_SCROLL, scroll = if (dy > 0) -1f else 1f)
        else mouse(MotionEvent.ACTION_HOVER_MOVE)
        invalidate()
        return true
    }

    private fun mouse(action: Int, scroll: Float = 0f) = sendMouse(target(), action, px, py, scroll)

    override fun onDraw(canvas: Canvas) {
        canvas.translate(px, py)
        canvas.drawPath(arrow, fill)
        canvas.drawPath(arrow, edge)
    }

    companion object {
        fun sendMouse(view: View, action: Int, x: Float, y: Float, scroll: Float = 0f) {
            val now = SystemClock.uptimeMillis()
            val pointer = MotionEvent.PointerProperties().apply {
                id = 0
                toolType = MotionEvent.TOOL_TYPE_MOUSE
            }
            val at = MotionEvent.PointerCoords().apply {
                this.x = x
                this.y = y
                setAxisValue(MotionEvent.AXIS_VSCROLL, scroll)
            }
            val event = MotionEvent.obtain(now, now, action, 1, arrayOf(pointer), arrayOf(at), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_MOUSE, 0)
            view.dispatchGenericMotionEvent(event)
            event.recycle()
        }
    }
}
