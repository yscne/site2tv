package tv.site2.shell

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream

/** Sorted ASCII domain list. Keep one compact string and line offsets, not 95k objects. */
class DomainIndex(text: String) {
    private val data = text.trimEnd()
    private val starts = IntArray(data.count { it == '\n' } + 1)

    init {
        var line = 1
        data.forEachIndexed { index, c -> if (c == '\n') starts[line++] = index + 1 }
    }

    private fun contains(host: String): Boolean {
        var lo = 0
        var hi = starts.lastIndex
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            val start = starts[mid]
            val length = (starts.getOrNull(mid + 1)?.minus(1) ?: data.length) - start
            var order = length - host.length
            for (i in 0 until minOf(length, host.length)) {
                val delta = data[start + i] - host[i]
                if (delta != 0) {
                    order = delta
                    break
                }
            }
            when {
                order < 0 -> lo = mid + 1
                order > 0 -> hi = mid - 1
                else -> return true
            }
        }
        return false
    }

    fun blocks(hostname: String?): Boolean {
        var host = hostname?.lowercase()?.trimEnd('.') ?: return false
        while ('.' in host) {
            if (contains(host) || host in additional) return true
            host = host.substringAfter('.')
        }
        return false
    }

    // Explicit local policy for common ad, crash-reporting and measurement endpoints.
    private val additional = setOf(
        "doubleclick.net", "googlesyndication.com", "googleadservices.com", "googletagservices.com",
        "google-analytics.com", "googletagmanager.com", "cloudflareinsights.com", "sentry.io",
        "analytics.google.com", "connect.facebook.net", "adservice.google.com", "hotjar.com",
        "app-measurement.com", "api.segment.io", "api.mixpanel.com", "api.amplitude.com",
    )
}

class NetworkFilter(context: Context) {
    private val assets = context.applicationContext.assets
    // WebView interception and Media3 loading both run on background threads.
    private val index by lazy {
        DomainIndex(assets.open("filters/domains.txt").bufferedReader().use { it.readText() }.trimEnd())
    }

    fun blocks(host: String?) = index.blocks(host)

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        if (!blocks(request.url.host)) return null
        return WebResourceResponse(
            "text/plain", "UTF-8", 204, "No Content",
            mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)),
        )
    }
}
