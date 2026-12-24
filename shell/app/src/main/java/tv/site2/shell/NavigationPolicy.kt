package tv.site2.shell

import java.net.URI

/** Decides which addresses may replace the page. Ads love to send TV users somewhere else. */
class NavigationPolicy(startUrl: String, private val allowed: List<String> = emptyList()) {
    enum class Verdict { ALLOW, ASK, BLOCK }

    private val homes = mutableSetOf(siteOf(hostOf(startUrl).orEmpty()))

    /** A site may move to a new address by itself, for example from .com to .org. */
    fun adopt(url: String) {
        hostOf(url)?.let { homes += siteOf(it) }
    }

    fun check(url: String, userAsked: Boolean): Verdict {
        val host = hostOf(url) ?: return if (url == "about:blank") Verdict.ALLOW else Verdict.BLOCK
        val known = siteOf(host) in homes || allowed.any { host == it || host.endsWith(".$it") }
        return when {
            known -> Verdict.ALLOW
            userAsked -> Verdict.ASK
            else -> Verdict.BLOCK
        }
    }

    companion object {
        /** Null for anything that is not a web address, such as intent: or market: links. */
        fun hostOf(url: String): String? = try {
            URI(url.substringBefore('?').substringBefore('#').replace(" ", "%20"))
                .takeIf { it.scheme.equals("http", true) || it.scheme.equals("https", true) }
                ?.host?.lowercase()
        } catch (_: Exception) {
            null
        }

        private val SHARED = setOf("co", "com", "org", "net", "gov", "edu", "ac", "ne", "or", "go", "gob", "nom")

        /** `video.bbc.co.uk` and `www.bbc.co.uk` are one site: `bbc.co.uk`. */
        fun siteOf(host: String): String {
            val labels = host.removePrefix("www.").split('.')
            if (labels.size <= 2 || labels.all { it.toIntOrNull() != null }) return host.removePrefix("www.")
            val keep = if (labels.last().length == 2 && labels[labels.size - 2] in SHARED) 3 else 2
            return labels.takeLast(keep).joinToString(".")
        }
    }
}
