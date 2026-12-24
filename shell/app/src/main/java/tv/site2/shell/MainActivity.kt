package tv.site2.shell

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.Network
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.CookieManager
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class MainActivity : ComponentActivity() {
    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var remote: RemoteController
    private lateinit var player: PlayerSession
    private lateinit var pointer: PointerOverlay
    private lateinit var status: StatusScreen
    private lateinit var policy: NavigationPolicy
    private lateinit var site: SiteConfig
    private lateinit var userAgent: String
    private lateinit var startUrl: String

    private lateinit var filter: NetworkFilter
    private lateinit var native: NativePlayer
    private lateinit var home: HomeScreen
    /** Null when the site's profile has no rows. The website itself is the start screen then. */
    private var feed: HomeFeed? = null

    private var fullscreen: Pair<View, WebChromeClient.CustomViewCallback>? = null
    private var settled = false
    private var failedUrl: String? = null
    private var crashes = 0
    private var backPressedAt = 0L

    /** The user is on the website. False on the home screen and while that is being prepared. */
    private var browsing = false
    /** Rows wanted from the page being loaded behind the home screen. */
    private var queries: JSONArray? = null
    /** The page now loading was opened from the home screen, so Back must lead there and not to older pages. */
    private var forgetHistory = false
    /** Name of the card that was opened, and the page it led to. Page titles are full of advertising. */
    private var cardName: String? = null
    private var cardPage: String? = null
    /** A card was opened and its page has not started yet. True once OK has been pressed again meanwhile. */
    private var earlyOk: Boolean? = null
    /** Last request that looked like the stream described in the profile. */
    private var stream: Stream? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        site = SiteConfig(JSONObject(asset("site2tv.json")))
        userAgent = site.userAgent ?: WebSettings.getDefaultUserAgent(this)
        // Debug only: tests choose the page. Release builds always open their own site.
        val debugUrl = if (BuildConfig.DEBUG) intent.getStringExtra("debugUrl") else null
        startUrl = debugUrl ?: site.url
        policy = NavigationPolicy(startUrl, site.allow)

        val overlay = PlayerOverlay(this)
        status = StatusScreen(this)
        remote = RemoteController({ fullscreen?.first ?: web }, RemoteHost())
        player = PlayerSession(overlay, ResumeStore(getSharedPreferences("resume", MODE_PRIVATE)), PlayerHost())
        pointer = PointerOverlay(this, { fullscreen?.first ?: web }, remote::tap)
        filter = NetworkFilter(applicationContext)
        ServiceWorkerController.getInstance().setServiceWorkerClient(FilteredWorker(filter))
        native = NativePlayer(this, filter) { player.onVideo(PlayerSession.NATIVE, it) }
        home = HomeScreen(this, android.graphics.Color.parseColor(site.color), { openFromHome(it.link, it.label) }) { openFromHome(startUrl, null) }

        root = FrameLayout(this)
        listOf(native.view, home.view, overlay, pointer, status).forEach {
            root.addView(it, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        setContentView(root)
        if (site.rows.isNotEmpty() && debugUrl == null) {
            feed = HomeFeed(site.rows, File(filesDir, "rows.json"), userAgent, policy, FeedHost())
        }
        browsing = feed == null
        status.splash()
        openWeb(if (feed == null) startUrl else null)
        feed?.load()
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
    }

    // ---- Home screen ----

    private val openHome = Runnable { if (!browsing && !home.isOpen && !home.isEmpty) showHome() }

    private fun showHome() {
        root.removeCallbacks(openHome)
        browsing = false
        earlyOk = null
        player.reset()
        if (pointer.isOn) pointer.toggle()
        fullscreen?.second?.onCustomViewHidden()
        failedUrl = null
        letWebHaveFocus(false)
        if (queries == null) blankPage()
        status.dismiss()
        home.show()
        if (feed?.isStale == true) feed?.load()
    }

    /** A page behind the home screen must not take keys, nor be read out by a screen reader. */
    private fun letWebHaveFocus(on: Boolean) {
        web.isFocusable = on
        web.importantForAccessibility = if (on) View.IMPORTANT_FOR_ACCESSIBILITY_AUTO else View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        if (on) web.requestFocus()
    }

    /** Stops the page behind the home screen: no sound, no work, little memory. */
    private fun blankPage() {
        web.stopLoading()
        web.loadUrl("about:blank")
    }

    private fun pageRows(found: JSONArray?) {
        queries = null
        feed?.onPageRows(found)
    }

    private fun openFromHome(url: String, name: String?) {
        cardName = name
        earlyOk = if (name == null || !remote.bridge.supported) null else false
        browsing = true
        queries = null
        feed?.stopReading()
        home.hide()
        openPage(url)
    }

    private fun openPage(url: String) {
        browsing = true
        settled = false
        forgetHistory = true
        failedUrl = null
        status.splash()
        letWebHaveFocus(true)
        // The home screen has no pointer, so an old WebView gets it back here.
        if (!remote.bridge.supported && !pointer.isOn) pointer.toggle()
        web.loadUrl(url)
    }

    private inner class FeedHost : HomeFeed.Host {
        override fun onRow(index: Int, row: Row) {
            home.set(index, row)
            if (browsing || home.isOpen) return
            // Best to open with the first row in place, but one slow feed must not hold up the rest.
            if (index == 0) openHome.run() else root.postDelayed(openHome, 3000)
        }

        override fun onLoaded() {
            queries = null
            when {
                browsing -> Unit
                home.isOpen -> blankPage()
                !home.isEmpty -> showHome()
                !isOnline() -> status.error(getString(R.string.offline))
                else -> {
                    // The site has probably changed. Its website still works.
                    Log.w("S2TV", "no rows at all, opening the website instead")
                    feed = null
                    openPage(startUrl)
                }
            }
        }

        override fun readPage(url: String, queries: JSONArray) {
            if (!remote.bridge.supported) return feed!!.onPageRows(null)
            this@MainActivity.queries = queries
            web.loadUrl(url)
        }
    }

    /** Also used to start over after the page's process has died. */
    @SuppressLint("SetJavaScriptEnabled")
    private fun openWeb(url: String?) {
        settled = false
        web = WebView(this)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            // Popups arrive in onCreateWindow, where they are refused.
            setSupportMultipleWindows(true)
            allowFileAccess = false
            allowContentAccess = false
            userAgentString = userAgent
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
        web.webViewClient = Pages()
        web.webChromeClient = Chrome()
        web.setBackgroundColor(android.graphics.Color.BLACK)
        root.addView(web, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        letWebHaveFocus(browsing)
        remote.bridge = FrameBridge(web, "(function (__s2tvProfile) {\n${asset("engine.js")}\n})(${site.page})", remote)
        Log.i("S2TV", "webview=${WebView.getCurrentWebViewPackage()?.versionName} engine=${remote.bridge.supported}")
        if (url == null) return
        status.splash()
        // Without the focus engine the pointer is the only way around the page.
        if (!remote.bridge.supported && !pointer.isOn) root.post { pointer.toggle() }
        web.loadUrl(url)
    }

    // Keys are taken here, before the WebView or a fullscreen video view can see them.
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val down = event.action == KeyEvent.ACTION_DOWN
        return when {
            event.keyCode == KeyEvent.KEYCODE_BACK -> {
                if (!down && !event.isCanceled) back()
                true
            }
            event.keyCode == KeyEvent.KEYCODE_MENU || event.keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                longPress(event)
                true
            }
            status.isError -> {
                if (down && event.repeatCount == 0 && event.keyCode in OK_KEYS) retry()
                event.keyCode in OK_KEYS || super.dispatchKeyEvent(event)
            }
            home.isOpen -> {
                home.onKey()
                super.dispatchKeyEvent(event)
            }
            earlyOk != null && event.keyCode in OK_KEYS -> {
                if (down && event.repeatCount == 0) earlyOk = true
                true
            }
            pointer.isOn && !player.isOpen -> (if (down) pointer.onKey(event) else event.keyCode in OK_KEYS) || super.dispatchKeyEvent(event)
            down && player.onKey(event) -> true
            player.isOpen && event.keyCode in OK_KEYS -> true
            else -> remote.onKey(event) || super.dispatchKeyEvent(event)
        }
    }

    /** Holding Menu or Play/Pause switches the pointer; a short press keeps its usual meaning. */
    private fun longPress(event: KeyEvent) {
        if (home.isOpen) return
        if (event.action == KeyEvent.ACTION_DOWN) {
            // Remotes differ in whether they flag a long press, so count repeats as well.
            val held = event.isLongPress || event.repeatCount >= LONG_PRESS_REPEATS
            if (held && heldAt != event.downTime) {
                pointer.toggle()
                if (pointer.isOn) toast(R.string.pointer_on)
                heldAt = event.downTime
            }
        } else if (heldAt != event.downTime && event.keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
            player.onKey(KeyEvent(KeyEvent.ACTION_DOWN, event.keyCode))
        }
    }

    private var heldAt = 0L

    private fun back() {
        when {
            !browsing -> exit()
            status.isError && feed != null -> showHome()
            status.isError && !web.canGoBack() -> finish()
            pointer.isOn && remote.bridge.supported -> pointer.toggle()
            player.close(pause = true) -> Unit
            fullscreen != null -> fullscreen?.second?.onCustomViewHidden()
            else -> remote.onBack()
        }
    }

    /** Embedded frames add history entries of their own, so go back to a page that really differs. */
    private fun leavePage() {
        val history = web.copyBackForwardList()
        val here = history.currentItem?.url
        val target = (history.currentIndex - 1 downTo 0).firstOrNull { history.getItemAtIndex(it).url !in setOf(here, BLANK) }
        when {
            target != null -> {
                status.dismiss()
                web.goBackOrForward(target - history.currentIndex)
            }
            feed != null -> showHome()
            else -> exit()
        }
    }

    private fun exit() {
        if (SystemClock.uptimeMillis() - backPressedAt < 2500) return finish()
        backPressedAt = SystemClock.uptimeMillis()
        toast(R.string.exit_again)
    }

    private fun retry() {
        if (!browsing) {
            status.splash()
            feed?.load()
            return
        }
        navigation++
        val url = failedUrl ?: web.url?.takeIf { it != BLANK } ?: startUrl
        failedUrl = null
        status.splash()
        web.loadUrl(url)
    }

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runOnUiThread { if (!isDestroyed && status.isError) retry() }
        }
    }

    private fun isOnline() = getSystemService(ConnectivityManager::class.java).activeNetwork != null
    private fun toast(text: Int) = Toast.makeText(this, text, Toast.LENGTH_SHORT).show()
    private fun asset(name: String) = assets.open(name).bufferedReader().use { it.readText() }

    override fun onPause() {
        player.saveNow()
        native.command(JSONObject().put("cmd", "pause"))
        web.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    override fun onDestroy() {
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        native.close()
        root.removeAllViews()
        web.destroy()
        super.onDestroy()
    }

    private inner class RemoteHost : RemoteController.Host {
        override fun onNewPage() {
            player.reset()
            stream = null
            queries?.let(remote::readRows)
            earlyOk?.let {
                remote.expectPlayer(it)
                player.expect()
            }
            earlyOk = null
        }
        override fun onVideo(frame: String, state: JSONObject?) {
            if (browsing) return player.onVideo(frame, state)
            // Pages read for their rows must stay silent.
            if (state?.optBoolean("playing") == true) remote.bridge.send(frame, JSONObject().put("t", "media").put("cmd", "pause"))
        }
        override fun onRows(found: JSONArray?) {
            if (queries != null) pageRows(found)
        }
        override fun onUserPressed() = player.onUserPressed()
        override fun onBackUnhandled() {
            if (player.close(pause = true)) return
            fullscreen?.second?.onCustomViewHidden() ?: leavePage()
        }
    }

    private inner class PlayerHost : PlayerSession.Host {
        override val pageUrl get() = web.url.orEmpty().substringBefore('#')
        override val pageTitle get() = cardName?.takeIf { pageUrl == cardPage } ?: web.title.orEmpty()
        override fun screenShare(width: Double, height: Double): Double {
            val screen = resources.displayMetrics
            val scale = remote.scale ?: screen.density.toDouble()
            return width * height * scale * scale / (screen.widthPixels.toDouble() * screen.heightPixels)
        }
        override fun send(frame: String, message: JSONObject) =
            if (frame == PlayerSession.NATIVE) native.command(message) else remote.bridge.send(frame, message)

        override fun openNative(src: String, time: Double, duration: Double): Boolean {
            val pattern = site.stream ?: return false
            // A page that plays from a blob has fetched the stream itself, which was noticed on the way.
            val observed = stream
            val found = when {
                src.startsWith("blob:") -> observed
                NavigationPolicy.hostOf(src) == null || !pattern.containsMatchIn(src) -> null
                observed?.url == src -> observed
                else -> Stream(src, mapOf("Referer" to pageUrl))
            }
            native.open(found ?: return false, userAgent, time, duration)
            stream = null
            // Some TVs draw the page's video on a hardware layer of its own, which would cover this one.
            web.visibility = View.INVISIBLE
            return true
        }
        override fun closeNative() {
            native.close()
            if (fullscreen != null || web.visibility == View.VISIBLE) return
            web.visibility = View.VISIBLE
            if (browsing) web.requestFocus()
        }
        override fun text(id: Int, vararg args: Any): String = getString(id, *args)
        override fun onPlaying(playing: Boolean) {
            root.keepScreenOn = playing
        }
    }

    // A script-only HTML shell can commit long before a site draws its first screen.
    // Keep the splash only for empty pages, and keep checking even after offering retry.
    private var navigation = 0

    private fun waitForContent(view: WebView, generation: Int, started: Long) {
        fun active() = !isDestroyed && view === web && generation == navigation &&
            browsing && failedUrl == null && status.visibility == View.VISIBLE
        if (!active()) return
        val ready = """
            (() => {
              const body = document.body;
              if (!body) return false;
              if (body.innerText.trim()) return true;
              return Array.from(body.querySelectorAll('img,video,audio,iframe,canvas,svg,input,button,[role],a')).some(
                el => el.getClientRects().length
              ) || Array.from(body.children).some(el => el.shadowRoot || el.offsetHeight > 0);
            })()
        """.trimIndent()
        view.evaluateJavascript(ready) { result ->
            if (!active()) return@evaluateJavascript
            if (result != "false") {
                status.dismiss()
                return@evaluateJavascript
            }
            if (!status.isError && SystemClock.uptimeMillis() - started >= 15000) {
                status.error(getString(R.string.slow_start))
            }
            root.postDelayed({ waitForContent(view, generation, started) }, 500)
        }
    }

    private class FilteredWorker(val filter: NetworkFilter) : ServiceWorkerClient() {
        override fun shouldInterceptRequest(request: WebResourceRequest) = filter.intercept(request)
    }

    private inner class Pages : WebViewClient() {
        /** Runs on a background thread, for every request of every frame. */
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            filter.intercept(request)?.let { return it }
            val url = request.url.toString()
            if (request.method == "GET" && site.stream?.containsMatchIn(url) == true) {
                val candidate = Stream(url, request.requestHeaders)
                root.post { stream = candidate }
            }
            return null
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return NavigationPolicy.hostOf(request.url.toString()) == null && request.url.scheme !in EMBEDDED
            val url = request.url.toString()
            // The very first load may be a site that has moved.
            if (!settled && request.isRedirect) {
                policy.adopt(url)
                return false
            }
            return when (policy.check(url, request.hasGesture() && remote.userJustPressed())) {
                NavigationPolicy.Verdict.ALLOW -> false
                NavigationPolicy.Verdict.BLOCK -> true.also { Log.i("S2TV", "blocked redirect") }
                NavigationPolicy.Verdict.ASK -> true.also { askToLeave(url) }
            }
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            navigation++
            if (!settled) policy.adopt(url)
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            if (url == BLANK || !browsing) return
            if (forgetHistory) {
                view.clearHistory()
                cardPage = url.substringBefore('#')
            }
            forgetHistory = false
            earlyOk = null
            settled = true
            waitForContent(view, ++navigation, SystemClock.uptimeMillis())
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            if (!browsing) {
                if (queries != null) pageRows(null)
                return
            }
            failedUrl = request.url.toString()
            status.error(getString(if (isOnline()) R.string.load_failed else R.string.offline))
        }

        /** Cheap TV boxes run out of memory. Losing the page must not close the app. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w("S2TV", "page process gone, crashed=${detail.didCrash()}")
            val url = view.url ?: startUrl
            fullscreen = null
            player.reset()
            root.removeView(view)
            view.destroy()
            crashes++
            if (!browsing) {
                openWeb(null)
                pageRows(null)
                return true
            }
            // A page that keeps crashing is left for the start page.
            openWeb(if (crashes % 3 == 0) startUrl else url)
            return true
        }
    }

    private fun askToLeave(url: String) {
        AlertDialog.Builder(this)
            .setTitle(R.string.leave_title)
            .setMessage(getString(R.string.leave_message, NavigationPolicy.hostOf(url)))
            .setPositiveButton(R.string.leave_yes) { _, _ ->
                policy.adopt(url)
                web.loadUrl(url)
            }
            .setNegativeButton(R.string.leave_no, null)
            .show()
            .getButton(AlertDialog.BUTTON_NEGATIVE).requestFocus()
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            fullscreen = view to callback
            web.visibility = View.INVISIBLE
            root.addView(view, 1, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }

        override fun onHideCustomView() {
            fullscreen?.let { root.removeView(it.first) }
            fullscreen = null
            web.visibility = View.VISIBLE
            web.requestFocus()
            player.close(pause = false)
        }

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, result: android.os.Message): Boolean {
            Log.i("S2TV", "blocked popup")
            return false
        }

        // Only what protected video needs. Never the camera or microphone.
        override fun onPermissionRequest(request: PermissionRequest) {
            val media = PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID
            if (media in request.resources) request.grant(arrayOf(media)) else request.deny()
        }

        override fun onJsBeforeUnload(view: WebView, url: String, message: String, result: JsResult): Boolean {
            result.confirm()
            return true
        }

        override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
    }

    private companion object {
        const val LONG_PRESS_REPEATS = 10
        val OK_KEYS = setOf(KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER)
        const val BLANK = "about:blank"
        val EMBEDDED = setOf("about", "blob", "data")
    }
}
