package tv.site2.shell

import android.os.SystemClock
import android.util.Log
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import org.json.JSONArray
import org.json.JSONObject

/** Turns remote control keys into focus moves and taps in the right frame of the page. */
class RemoteController(private val touchTarget: () -> View, private val host: Host) : FrameBridge.Listener {
    interface Host {
        fun onNewPage()
        fun onVideo(frame: String, state: JSONObject?)
        fun onUserPressed()
        fun onRows(found: JSONArray?)
        /** The page had nothing to close, so Back should leave it. */
        fun onBackUnhandled()
    }

    /** A frame that has focus, and where its content starts inside its parent, in CSS pixels. */
    private data class Level(val frame: String, val x: Double, val y: Double)

    lateinit var bridge: FrameBridge

    private val levels = ArrayDeque<Level>()
    private val editing = HashSet<String>()

    /** Scale and panning of the top page, which is what places frames on the screen. */
    private var view = JSONObject()

    /** When the user last pressed OK. Links followed right after are the user's own choice. */
    var pressedAt = 0L
        private set

    override fun onPageStarted(frame: String) {
        cancelBack()
        levels.clear()
        editing.clear()
        levels.addLast(Level(frame, 0.0, 0.0))
        host.onNewPage()
    }

    override fun onMessage(frame: String, type: String, message: JSONObject) {
        if (BuildConfig.DEBUG && type != "video" && type != "rows") Log.d("S2TV", "$type depth=${levels.size} $message")
        if (type == "video") return host.onVideo(frame, message.optJSONObject("state"))
        if (type == "rows") {
            if (frame == levels.firstOrNull()?.frame) host.onRows(message.optJSONArray("found"))
            return
        }
        if (type == "text") {
            if (message.optBoolean("editing")) editing += frame else editing -= frame
            return
        }
        // Everything else acts for the user, so only the frame that has focus may do it.
        if (frame != levels.lastOrNull()?.frame) return
        if (levels.size == 1) message.optJSONObject("view")?.let { view = it }
        when (type) {
            "tap" -> place(message)?.let { (x, y) -> tap(x, y) }
            "hover" -> place(message)?.let { (x, y) ->
                PointerOverlay.sendMouse(touchTarget(), MotionEvent.ACTION_HOVER_MOVE, x, y)
            }
            "enter" -> enter(message)
            "exit" -> exit(message.optString("dir"))
            "back" -> {
                if (pendingBack == null) return
                cancelBack()
                if (!message.optBoolean("handled")) host.onBackUnhandled()
            }
        }
    }

    /** Returns true when the key was used. */
    fun onKey(event: KeyEvent): Boolean {
        val name = KEYS[event.keyCode] ?: return false
        // Enter comes from a keyboard, on screen or real. In a text field it means "submit".
        if (event.keyCode == KeyEvent.KEYCODE_ENTER && editing.isNotEmpty()) return false
        if (event.action != KeyEvent.ACTION_DOWN) return true
        if (name == "ok") {
            if (event.repeatCount > 0) return true
            pressedAt = SystemClock.uptimeMillis()
            host.onUserPressed()
        }
        if (BuildConfig.DEBUG) Log.d("S2TV", "key $name depth=${levels.size}")
        key(name)
        return true
    }

    /** Asks the page itself, not the frames in it, for rows of the home screen. */
    fun readRows(queries: JSONArray) {
        levels.firstOrNull()?.let { bridge.send(it.frame, JSONObject().put("t", "rows").put("rows", queries)) }
    }

    /** The page was opened to watch something. [ok] when OK was already pressed on the way there. */
    fun expectPlayer(ok: Boolean) = send(JSONObject().put("t", "expect").put("ok", ok))

    /** Physical pixels per CSS pixel, or null before the page has said. */
    val scale: Double? get() = view.optDouble("scale").takeUnless { it.isNaN() }

    private var pendingBack: View? = null
    private val backTimeout = Runnable {
        pendingBack = null
        host.onBackUnhandled()
    }

    private fun cancelBack() {
        pendingBack?.removeCallbacks(backTimeout)
        pendingBack = null
    }

    /** Lets the page close its own dialog first. A page that has hung must not swallow the key. */
    fun onBack() {
        if (pendingBack != null) return
        val view = touchTarget()
        pendingBack = view
        view.postDelayed(backTimeout, 1200)
        key("back")
    }

    private fun key(name: String) = send(JSONObject().put("t", "key").put("k", name))

    private fun send(message: JSONObject) {
        levels.lastOrNull()?.let { bridge.send(it.frame, message) }
    }

    private fun enter(message: JSONObject) {
        val child = message.optString("child")
        if (child !in bridge || levels.any { it.frame == child }) return
        levels.addLast(Level(child, message.optDouble("x"), message.optDouble("y")))
        send(
            JSONObject().put("t", "enter").put("dir", message.optString("dir"))
                .put("press", message.optBoolean("press")).put("watch", message.optBoolean("watch")),
        )
    }

    private fun exit(dir: String) {
        if (levels.size < 2) return
        levels.removeLast()
        key(dir)
    }

    /** Screen position of a point inside the focused frame. */
    private fun place(message: JSONObject): Pair<Float, Float>? {
        val scale = view.optDouble("scale", 1.0)
        val x = (levels.sumOf { it.x } + message.optDouble("x") - view.optDouble("offsetX", 0.0)) * scale
        val y = (levels.sumOf { it.y } + message.optDouble("y") - view.optDouble("offsetY", 0.0)) * scale
        return if (x.isNaN() || y.isNaN()) null else x.toFloat() to y.toFloat()
    }

    /** A real touch, because players ignore scripted clicks and fullscreen needs a user gesture. */
    fun tap(x: Float, y: Float) {
        val target = touchTarget()
        if (!target.hasFocus()) target.requestFocus()
        val down = SystemClock.uptimeMillis()
        fun touch(action: Int, at: Long) {
            val event = MotionEvent.obtain(down, at, action, x, y, 0)
            event.source = InputDevice.SOURCE_TOUCHSCREEN
            target.dispatchTouchEvent(event)
            event.recycle()
        }
        touch(MotionEvent.ACTION_DOWN, down)
        target.postDelayed({ touch(MotionEvent.ACTION_UP, SystemClock.uptimeMillis()) }, 60)
    }

    fun userJustPressed() = SystemClock.uptimeMillis() - pressedAt < 3000

    private companion object {
        val KEYS = mapOf(
            KeyEvent.KEYCODE_DPAD_UP to "up",
            KeyEvent.KEYCODE_DPAD_DOWN to "down",
            KeyEvent.KEYCODE_DPAD_LEFT to "left",
            KeyEvent.KEYCODE_DPAD_RIGHT to "right",
            KeyEvent.KEYCODE_DPAD_CENTER to "ok",
            KeyEvent.KEYCODE_NUMPAD_ENTER to "ok",
            KeyEvent.KEYCODE_ENTER to "ok",
            KeyEvent.KEYCODE_BUTTON_A to "ok",
        )
    }
}
