package tv.site2.shell

import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONException
import org.json.JSONObject

/**
 * Two-way channel to the focus engine running in every frame of the page, whatever its origin.
 *
 * Page scripts can post here too, so messages may only move focus, tap, or describe playback.
 */
class FrameBridge(private val web: WebView, engineJs: String, private val listener: Listener) {
    interface Listener {
        fun onPageStarted(frame: String)
        fun onMessage(frame: String, type: String, message: JSONObject)
    }

    private val frames = HashMap<String, JavaScriptReplyProxy>()

    val supported = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
        WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)

    init {
        if (supported) {
            // The listener must be added first: the engine looks for it as soon as it runs.
            WebViewCompat.addWebMessageListener(web, "__s2tv", setOf("*")) { _, message, _, isMainFrame, reply ->
                message.data?.let { receive(it, isMainFrame, reply) }
            }
            WebViewCompat.addDocumentStartJavaScript(web, engineJs, setOf("*"))
        }
    }

    private fun receive(data: String, isMainFrame: Boolean, reply: JavaScriptReplyProxy) {
        val message = try {
            JSONObject(data)
        } catch (_: JSONException) {
            return
        }
        val id = message.optString("id").ifEmpty { return }
        if (message.optString("t") == "hello") {
            if (isMainFrame) {
                frames.clear()
                frames[id] = reply
                listener.onPageStarted(id)
            } else {
                frames.putIfAbsent(id, reply)
            }
            return
        }
        if (id in frames) listener.onMessage(id, message.optString("t"), message)
    }

    operator fun contains(frame: String) = frame in frames

    fun send(frame: String, message: JSONObject) {
        frames[frame]?.postMessage(message.toString())
    }
}
