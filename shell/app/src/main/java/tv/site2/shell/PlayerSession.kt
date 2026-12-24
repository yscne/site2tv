package tv.site2.shell

import android.os.SystemClock
import android.view.KeyEvent
import org.json.JSONObject

/**
 * Turns a playing web video into a TV player: full screen, remote controls, resume.
 * It drives the site's own video element, whatever player is built around it.
 */
class PlayerSession(private val overlay: PlayerOverlay, private val resume: ResumeStore, private val host: Host) {
    interface Host {
        val pageUrl: String
        val pageTitle: String
        /** Part of the screen covered by a box of this many CSS pixels. */
        fun screenShare(width: Double, height: Double): Double
        fun send(frame: String, message: JSONObject)
        fun text(id: Int, vararg args: Any): String
        fun onPlaying(playing: Boolean)
        /** Starts the native player if it can take over the video at this address. It then reports as [NATIVE]. */
        fun openNative(src: String, time: Double, duration: Double): Boolean
        fun closeNative()
    }

    private class Video(val frame: String) {
        var playing = false
        var ended = false
        var loading = false
        var muted = false
        var time = 0.0
        var duration = 0.0
        var share = 0.0
        var src = ""
        var encrypted = false
    }

    private val videos = LinkedHashMap<String, Video>()

    /** Frame whose video fills the screen, or null while browsing. */
    var frame: String? = null
        private set
    val isOpen get() = frame != null

    /** Video the user backed out of. It must not take over the screen again by itself. */
    private var dismissed: String? = null

    /** The page's video that the native player stands in for. It waits, paused, in case it is needed again. */
    private var behind: Video? = null
    private var nativeFailedOn: String? = null
    private var pressedAt = Long.MIN_VALUE / 2

    /** The page was opened from the home screen to watch something, however long it takes to start. */
    private var expected = false
    private var resumedPage: String? = null
    private var savedAt = 0L
    private var target: Double? = null
    private var targetAt = 0L

    fun reset() {
        saveNow()
        videos.clear()
        host.closeNative()
        behind = null
        frame = null
        dismissed = null
        expected = false
        resumedPage = null
        target = null
        overlay.dismiss()
        host.onPlaying(false)
    }

    fun onVideo(from: String, state: JSONObject?) {
        if (from == NATIVE && state == null) return nativeFailed()
        if (frame == NATIVE && from == behind?.frame) {
            if (state == null) behind = null
            // Some sites start their video again by themselves.
            else if (state.optBoolean("playing")) host.send(from, media("pause"))
            return
        }
        if (state == null) {
            videos.remove(from)
            if (frame == from) close(pause = false)
            return
        }
        val video = videos.getOrPut(from) { Video(from) }
        val wasPlaying = video.playing
        val wasLoading = video.loading
        video.playing = state.optBoolean("playing")
        video.ended = state.optBoolean("ended")
        video.loading = state.optBoolean("loading")
        video.muted = state.optBoolean("muted")
        video.time = state.optDouble("time", 0.0)
        video.duration = state.optDouble("duration", 0.0)
        video.src = state.optString("src")
        video.encrypted = state.optBoolean("encrypted")
        video.share = if (from == NATIVE) 1.0 else host.screenShare(state.optDouble("width", 0.0), state.optDouble("height", 0.0))
        host.onPlaying(videos.values.any { it.playing })

        // Small or muted videos are usually previews, unless the user has just asked for one.
        val asked = expected || SystemClock.uptimeMillis() - pressedAt < 15_000
        val isMain = !video.muted && video.share >= if (asked) 0.05 else 0.2
        // A play event may precede the manifest and duration. Try again once
        // metadata arrives, before the web player has advanced appreciably.
        if (video.playing && frame == from && from != NATIVE && wasLoading && !video.loading &&
            video.time < 3 && tryNative(video)) return
        if (video.playing && isMain && !isOpen && dismissed != from) {
            open(video)
            if (frame == NATIVE) return
        }
        if (video.playing && (isMain || frame == from)) keepPlace(video)
        if (frame != from) return

        if (video.ended) {
            close(pause = false)
            return
        }
        if (target != null && SystemClock.uptimeMillis() - targetAt > 900) target = null
        if (wasPlaying != video.playing || wasLoading != video.loading) show(video)
        else if (overlay.visibility == android.view.View.VISIBLE) overlay.update(host.pageTitle, status(video), target ?: video.time, video.duration)
    }

    fun expect() {
        expected = true
    }

    private fun open(video: Video) {
        expected = false
        if (!tryNative(video)) fill(video)
    }

    private fun tryNative(video: Video): Boolean {
        if (video.encrypted || nativeFailedOn == host.pageUrl || !host.openNative(video.src, video.time, video.duration)) return false
        if (frame == video.frame) host.send(video.frame, JSONObject().put("t", "fullscreen").put("on", false))
        host.send(video.frame, media("pause"))
        video.playing = false
        behind = video
        frame = NATIVE
        val native = videos.getOrPut(NATIVE) { Video(NATIVE) }
        native.playing = true
        native.loading = true
        native.time = video.time
        native.duration = video.duration
        show(native)
        return true
    }

    /** Back to the page's own player, at the same spot. Not tried again on this page. */
    private fun nativeFailed() {
        val native = videos.remove(NATIVE)
        val page = behind
        host.closeNative()
        nativeFailedOn = host.pageUrl
        behind = null
        frame = null
        target = null
        if (page == null) return overlay.dismiss()
        if (native != null && native.time > page.time) host.send(page.frame, media("seekTo").put("to", native.time))
        host.send(page.frame, media("play"))
        fill(page)
    }

    /** Lets the page's own video fill the screen. */
    private fun fill(video: Video) {
        frame = video.frame
        host.send(video.frame, JSONObject().put("t", "fullscreen").put("on", true))
        show(video)
    }

    /** Leaves full screen. Returns false when there was nothing to leave. */
    fun close(pause: Boolean): Boolean {
        val open = frame ?: return false
        saveNow()
        frame = null
        target = null
        if (open == NATIVE) {
            val native = videos.remove(NATIVE)
            host.closeNative()
            dismissed = behind?.frame
            // The page shows the picture where the user stopped, and carries on from there.
            if (native != null && !native.ended) behind?.let { host.send(it.frame, media("seekTo").put("to", native.time)) }
            behind = null
            host.onPlaying(false)
            overlay.dismiss()
            return true
        }
        dismissed = open
        if (pause) host.send(open, media("pause"))
        host.send(open, JSONObject().put("t", "fullscreen").put("on", false))
        overlay.dismiss()
        return true
    }

    /** Pressing OK on the page is a fresh wish to watch, so full screen may open again. */
    fun onUserPressed() {
        pressedAt = SystemClock.uptimeMillis()
        dismissed = null
    }

    private fun keepPlace(video: Video) {
        val page = host.pageUrl
        if (resumedPage != page && video.duration >= ResumeStore.MIN_DURATION) {
            resumedPage = page
            // A site that restores the position itself is already past the start.
            val spot = resume.find(page, video.duration)
            if (spot != null && video.time < 8) {
                host.send(video.frame, media("seekTo").put("to", spot.time))
                overlay.show(host.pageTitle, host.text(R.string.resumed, PlayerOverlay.format(spot.time)), spot.time, spot.duration, false)
                return
            }
        }
        if (SystemClock.uptimeMillis() - savedAt > 5000) save(video)
    }

    private fun save(video: Video) {
        savedAt = SystemClock.uptimeMillis()
        resume.save(host.pageUrl, video.time, video.duration)
    }

    fun saveNow() {
        videos[frame ?: return]?.let(::save)
    }

    /** Media keys work everywhere; arrows and OK only while a video fills the screen. */
    fun onKey(event: KeyEvent): Boolean {
        val video = videos[frame] ?: videos.values.maxByOrNull { (if (it.playing) 10 else 0) + it.share }
        val step = when {
            event.repeatCount > 20 -> 60
            event.repeatCount > 6 -> 30
            else -> 10
        }
        when (event.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> once(event, video, "toggle")
            KeyEvent.KEYCODE_MEDIA_PLAY -> once(event, video, "play")
            KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_STOP -> once(event, video, "pause")
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_STEP_FORWARD -> seek(video, step)
            KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_STEP_BACKWARD -> seek(video, -step)
            else -> {
                if (!isOpen || video == null) return false
                when (event.keyCode) {
                    KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_SPACE -> once(event, video, "toggle")
                    KeyEvent.KEYCODE_DPAD_RIGHT -> seek(video, step)
                    KeyEvent.KEYCODE_DPAD_LEFT -> seek(video, -step)
                    KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> show(video)
                    else -> return false
                }
            }
        }
        return true
    }

    private fun once(event: KeyEvent, video: Video?, command: String) {
        if (video != null && event.repeatCount == 0) host.send(video.frame, media(command))
    }

    private fun seek(video: Video?, seconds: Int) {
        if (video == null || video.duration <= 0) return
        // Quick presses add up from where the last one was heading, not from where the video still is.
        val to = ((target ?: video.time) + seconds).coerceIn(0.0, video.duration - 1)
        target = to
        targetAt = SystemClock.uptimeMillis()
        host.send(video.frame, media("seekTo").put("to", to))
        if (isOpen) show(video)
    }

    private fun show(video: Video) =
        overlay.show(host.pageTitle, status(video), target ?: video.time, video.duration, stay = video.loading || !video.playing)

    private fun status(video: Video) =
        host.text(if (video.loading) R.string.loading else if (video.playing) R.string.playing else R.string.paused)

    private fun media(command: String) = JSONObject().put("t", "media").put("cmd", command)

    companion object {
        /** Name under which the native player reports, next to the page's frames. */
        const val NATIVE = "native"
    }
}
