package tv.site2.shell

import android.content.Context
import android.util.Log
import android.view.View
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.abs

/** Address of a stream, with the headers the page itself used for it. */
data class Stream(val url: String, val headers: Map<String, String>) {
    val seenAt = android.os.SystemClock.uptimeMillis()
}

/**
 * Plays an unprotected stream with Android's own player, which is smoother than a web page on slow
 * TV boxes. It takes the same commands and sends the same reports as a video in the page, so
 * [PlayerSession] controls both alike. A null report means: cannot play this, use the page.
 */
@OptIn(UnstableApi::class)
class NativePlayer(private val context: Context, private val filter: NetworkFilter, private val report: (JSONObject?) -> Unit) : Player.Listener {
    val view = PlayerView(context).apply {
        useController = false
        isFocusable = false
        setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
        setBackgroundColor(android.graphics.Color.BLACK)
        visibility = View.GONE
    }

    private var player: ExoPlayer? = null
    val isOpen get() = player != null
    private var expected = 0.0
    private var started = false

    /** Counted on loading threads. A slow connection is no reason to give up while data still arrives. */
    private val received = AtomicLong()
    private var patience = 0

    private val tooSlow = object : Runnable {
        override fun run() {
            if (--patience <= 0 || received.getAndSet(0) == 0L) return fail("nothing to show in time")
            view.postDelayed(this, 12_000)
        }
    }

    private val counter = object : TransferListener {
        override fun onTransferInitializing(source: DataSource, spec: DataSpec, isNetwork: Boolean) = Unit
        override fun onTransferStart(source: DataSource, spec: DataSpec, isNetwork: Boolean) = Unit
        override fun onTransferEnd(source: DataSource, spec: DataSpec, isNetwork: Boolean) = Unit
        override fun onBytesTransferred(source: DataSource, spec: DataSpec, isNetwork: Boolean, bytes: Int) {
            received.addAndGet(bytes.toLong())
        }
    }
    private val tick = object : Runnable {
        override fun run() {
            val state = state() ?: return
            if (BuildConfig.DEBUG) Log.d("S2TV", "native $state")
            report(state)
            view.postDelayed(this, 1000)
        }
    }

    /** [duration] is that of the video in the page, or 0 for a live stream. */
    fun open(stream: Stream, userAgent: String, at: Double, duration: Double) {
        close()
        expected = duration
        started = false
        received.set(0)
        patience = 4
        val headers = stream.headers.filterKeys { it.equals("Referer", true) || it.equals("Origin", true) }
        val http = DefaultHttpDataSource.Factory().setUserAgent(userAgent).setDefaultRequestProperties(headers)
            .setTransferListener(counter)
        val filtered = ResolvingDataSource.Factory(http) { spec ->
            if (filter.blocks(spec.uri.host)) throw java.io.IOException("Blocked advertising or analytics host")
            spec
        }
        val sound = AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build()
        player = ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(context).setDataSourceFactory(filtered))
            .setAudioAttributes(sound, true)
            .build()
            .also {
                it.addListener(this)
                val item = MediaItem.fromUri(stream.url)
                if (duration > 0) it.setMediaItem(item, (at * 1000).toLong()) else it.setMediaItem(item)
                it.playWhenReady = true
                it.prepare()
            }
        view.player = player
        view.visibility = View.VISIBLE
        view.postDelayed(tooSlow, 12_000)
        view.postDelayed(tick, 1000)
        Log.i("S2TV", "native player opens ${NavigationPolicy.hostOf(stream.url)} at ${at.toInt()}s")
    }

    fun close() {
        view.removeCallbacks(tooSlow)
        view.removeCallbacks(tick)
        view.player = null
        view.visibility = View.GONE
        player?.release()
        player = null
    }

    fun command(message: JSONObject) {
        val player = player ?: return
        when (message.optString("cmd")) {
            "play" -> player.play()
            "pause" -> player.pause()
            "toggle" -> if (player.playWhenReady) player.pause() else player.play()
            "seekTo" -> player.seekTo((message.optDouble("to") * 1000).toLong())
        }
    }

    private fun state(): JSONObject? {
        val player = player ?: return null
        val live = player.isCurrentMediaItemLive || player.duration == C.TIME_UNSET
        return JSONObject()
            .put("playing", player.playWhenReady && player.playbackState != Player.STATE_ENDED)
            .put("ended", player.playbackState == Player.STATE_ENDED)
            .put("muted", false)
            .put("loading", !started || player.playbackState == Player.STATE_BUFFERING)
            .put("time", player.currentPosition / 1000.0)
            .put("duration", if (live) 0.0 else player.duration / 1000.0)
    }

    private fun fail(why: String) {
        Log.w("S2TV", "native player gives up: $why")
        close()
        report(null)
    }

    override fun onPlaybackStateChanged(playbackState: Int) {
        val player = player ?: return
        if (playbackState == Player.STATE_READY && !started) {
            started = true
            view.removeCallbacks(tooSlow)
            val actual = if (player.duration == C.TIME_UNSET) 0.0 else player.duration / 1000.0
            // An advert, or the stream of the video before this one.
            if (expected > 0 && actual > 0 && abs(actual - expected) > 3) return fail("lasts ${actual}s, the page's video ${expected}s")
        }
        if (started) report(state())
    }

    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        if (started) report(state())
    }

    override fun onPositionDiscontinuity(old: Player.PositionInfo, new: Player.PositionInfo, reason: Int) {
        if (started) report(state())
    }

    override fun onPlayerError(error: PlaybackException) = fail(error.errorCodeName)
}
