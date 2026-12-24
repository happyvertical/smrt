package com.happyvertical.smrt.androidhost

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.RemoteException
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import java.io.ByteArrayInputStream

/** Shows the app's own pages once its server is ready. */
open class HostActivity : Activity() {
    /** What this activity shows the pages of. */
    protected open val service: Class<out NodeService> = ServerService::class.java
    protected open val stoppedText = R.string.stopped
    private lateinit var root: FrameLayout
    /** Holds the page, below anything a subclass keeps on screen. */
    protected lateinit var pages: FrameLayout
    private lateinit var status: LinearLayout
    private lateinit var progress: ProgressBar
    private lateinit var message: TextView
    private lateinit var retry: Button
    protected var web: WebView? = null
        private set

    /** Read on the WebView's own thread too. */
    @Volatile private var origin: String? = null
    protected var server: Messenger? = null
        private set
    private var signIn: String? = null
    private var resumePath: String? = null
    private var bound = false
    private var failures = 0
    private var readyAt: Long? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    /** The path being saved and, once chosen, the file it goes to. */
    private var pendingDownload: String? = null
    private var pendingTarget: String? = null

    protected val replies = Messenger(
        Handler(Looper.getMainLooper()) { reply ->
            // The service may live on, and so may an answer on its way.
            if (isDestroyed) return@Handler true
            when (reply.what) {
                NodeService.MSG_UNPACKING -> showProgress(R.string.unpacking)
                NodeService.MSG_READY -> open(reply.data)
                NodeService.MSG_NO_SPACE -> fail(R.string.no_space)
                NodeService.MSG_SAVED -> saved(reply.data)
                else -> onServerMessage(reply)
            }
            true
        },
    )

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, service: IBinder) {
            val messenger = Messenger(service).also { server = it }
            val watch = Message.obtain(null, NodeService.MSG_WATCH).also { it.replyTo = replies }
            try {
                messenger.send(watch)
            } catch (_: RemoteException) {
                // It died already; onServiceDisconnected follows.
            }
        }

        /** The server's process ended. Android starts and connects it again. */
        override fun onServiceDisconnected(name: ComponentName) {
            // Nothing of ours listens on the port now, so leave its page and
            // send nothing more to it until the next server reports ready.
            closePage()
            server = null
            origin = null
            signIn = null
            onGone()
            if (mayRestart()) showProgress(R.string.starting) else fail(stoppedText)
        }
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (leave()) return finish()
        resumePath = state?.getString(STATE_PATH)
        pendingDownload = state?.getString(STATE_DOWNLOAD)
        pendingTarget = state?.getString(STATE_TARGET)
        buildViews()
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(0, ::goBack)
        }
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        connect()
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        state.putString(STATE_PATH, currentPath())
        state.putString(STATE_DOWNLOAD, pendingDownload)
        state.putString(STATE_TARGET, pendingTarget)
    }

    /**
     * Still visible here, which is when Android allows it: by `onStop` the app
     * may count as in the background.
     */
    override fun onPause() {
        super.onPause()
        if (!isFinishing) tellServer(NodeService.ACTION_AWAY)
    }

    /** Every time: this activity may be new while the service is not. */
    override fun onResume() {
        super.onResume()
        tellServer(NodeService.ACTION_BACK)
    }

    override fun onStop() {
        super.onStop()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        disconnect()
        closePage()
        super.onDestroy()
    }

    // Newer versions use the callback registered in `onCreate`.
    @SuppressLint("GestureBackNavigation")
    @Deprecated("Used by Android 12 and older only")
    override fun onBackPressed() = goBack()

    private fun goBack() {
        val page = web
        if (page != null && page.canGoBack()) page.goBack() else moveTaskToBack(true)
    }

    // --- server -------------------------------------------------------------

    private fun connect() {
        showProgress(R.string.starting)
        bound = bindService(Intent(this, service), connection, Context.BIND_AUTO_CREATE)
        if (!bound) fail(stoppedText)
    }

    private fun disconnect() {
        try {
            server?.send(Message.obtain(null, NodeService.MSG_UNWATCH).also { it.replyTo = replies })
        } catch (_: RemoteException) {
            // It died already.
        }
        server = null
        if (bound) unbindService(connection)
        bound = false
    }

    /** Commands, unlike messages, arrive in the order they were sent. */
    private fun tellServer(action: String) {
        if (!bound) return
        try {
            startService(Intent(this, service).setAction(action))
        } catch (_: IllegalStateException) {
            // Android already counts the app as in the background.
        }
    }

    /** Count one failure; a long healthy run before it clears earlier ones. */
    private fun mayRestart(): Boolean {
        val healthyFor = readyAt?.let { SystemClock.elapsedRealtime() - it } ?: 0
        failures = if (healthyFor > HEALTHY_MS) 1 else failures + 1
        readyAt = null
        return HostPolicy.shouldRestart(failures)
    }

    /** True when another activity takes over, which this started. */
    protected open fun leave(): Boolean = Place.start(this)

    protected open fun onServerMessage(reply: Message) {}

    /** The server is ready. */
    protected open fun onReady() = openPage()

    /** The server answered that it cannot show the page now. */
    protected open fun onUnavailable() {}

    /** The server ended; nothing it said counts any more. */
    protected open fun onGone() {}

    private fun open(data: Bundle) {
        readyAt = SystemClock.elapsedRealtime()
        origin = data.getString(NodeService.KEY_ORIGIN)
        signIn = data.getString(NodeService.KEY_SIGN_IN)
        onReady()
        save()
    }

    // --- page ---------------------------------------------------------------

    private fun currentPath(): String? =
        origin?.let { HostPolicy.pathWithin(web?.url, it) } ?: resumePath

    protected fun openPage() {
        val address = signIn ?: return
        closePage()
        val page = createPage()
        web = page
        pages.addView(page, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        page.loadUrl(address)
    }

    protected fun closePage() {
        resumePath = currentPath()
        fileCallback?.onReceiveValue(null)
        fileCallback = null
        web?.let {
            pages.removeView(it)
            it.destroy()
        }
        web = null
    }

    /** Close the page and do not come back to it. */
    protected fun dropPage() {
        closePage()
        resumePath = null
        forgetDownload()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createPage() = WebView(this).apply {
        setBackgroundColor(getColor(R.color.surface))
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        webViewClient = PageClient()
        webChromeClient = FileChooserClient()
        setDownloadListener { url, _, disposition, type, _ -> startDownload(url, disposition, type) }
    }

    private inner class PageClient : WebViewClient() {
        private var settled = false

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false
            val url = request.url.toString()
            return when (HostPolicy.destination(url, origin)) {
                HostPolicy.Destination.APP -> false
                HostPolicy.Destination.OUTSIDE -> true.also { openOutside(request.url) }
                HostPolicy.Destination.BLOCKED -> true
            }
        }

        /**
         * Android does not ask `shouldOverrideUrlLoading` about a submitted
         * form. "No content" leaves the page where it is.
         */
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            if (!request.isForMainFrame) return null
            val destination = HostPolicy.destination(request.url.toString(), origin)
            if (destination == HostPolicy.Destination.APP) return null
            return WebResourceResponse(null, null, 204, "No Content", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        }

        /** A redirected form is not asked about at all, so leave its page. */
        override fun onPageStarted(view: WebView, url: String, icon: Bitmap?) {
            if (view !== web || !url.startsWith("http")) return
            if (HostPolicy.destination(url, origin) != HostPolicy.Destination.APP) openPage()
        }

        /** Not `onPageFinished`: a page with an open event stream may never finish. */
        override fun onPageCommitVisible(view: WebView, url: String) {
            val home = origin
            if (settled || view !== web || home == null) return
            if (HostPolicy.destination(url, home) != HostPolicy.Destination.APP) return
            settled = true
            status.visibility = View.GONE
            // An app that asks the owner to set up first stays on that page.
            if (HostPolicy.pathWithin(url, home) == null) return
            // Sign-in always lands on the home page; go back to where we were.
            view.clearHistory()
            resumePath?.takeIf { it != "/" }?.let { view.loadUrl(home + it) }
            resumePath = null
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (view === web && request.isForMainFrame && response.statusCode == 503) onUnavailable()
        }

        /** Without this, Android ends the whole app when a page crashes. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view !== web) return true
            closePage()
            if (mayRestart()) openPage() else fail(stoppedText)
            return true
        }
    }

    private fun openOutside(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
            toast(R.string.no_app)
        }
    }

    // --- files --------------------------------------------------------------

    private inner class FileChooserClient : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            parameters: FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            val types = HostPolicy.mimeTypes(parameters.acceptTypes) {
                MimeTypeMap.getSingleton().getMimeTypeFromExtension(it)
            }
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(types.singleOrNull() ?: "*/*")
                .putExtra(Intent.EXTRA_MIME_TYPES, types)
                .putExtra(
                    Intent.EXTRA_ALLOW_MULTIPLE,
                    parameters.mode == FileChooserParams.MODE_OPEN_MULTIPLE,
                )
            if (!launch(intent, REQUEST_OPEN)) {
                fileCallback = null
                return false
            }
            return true
        }
    }

    private fun startDownload(url: String, disposition: String?, type: String?) {
        val home = origin ?: return
        if (HostPolicy.destination(url, home) != HostPolicy.Destination.APP) return
        pendingDownload = url.removePrefix(home)
        pendingTarget = null
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type?.substringBefore(';')?.ifBlank { null } ?: "application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, URLUtil.guessFileName(url, disposition, type))
        if (!launch(intent, REQUEST_SAVE)) pendingDownload = null
    }

    /**
     * Ask the server's process to write the chosen file. It stays pending until
     * that process answers, so a server that stops first is asked again.
     */
    private fun save() {
        val path = pendingDownload ?: return
        val target = pendingTarget ?: return
        val home = origin ?: return
        val request = Message.obtain(null, NodeService.MSG_SAVE).also {
            it.replyTo = replies
            it.data = Bundle().apply {
                putString(NodeService.KEY_PATH, path)
                putString(NodeService.KEY_TARGET, target)
                putString(NodeService.KEY_COOKIE, CookieManager.getInstance().getCookie(home + path))
            }
        }
        try {
            server?.send(request)
        } catch (_: RemoteException) {
            // It died already; the next server is asked.
        }
    }

    private fun saved(data: Bundle) {
        if (data.getString(NodeService.KEY_TARGET) == pendingTarget) forgetDownload()
        toast(if (data.getBoolean(NodeService.KEY_SAVED)) R.string.saved else R.string.save_failed)
    }

    private fun forgetDownload() {
        pendingDownload = null
        pendingTarget = null
    }

    private fun launch(intent: Intent, request: Int): Boolean = try {
        startActivityForResult(intent, request)
        true
    } catch (_: ActivityNotFoundException) {
        toast(R.string.no_app)
        false
    }

    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        when (request) {
            REQUEST_OPEN -> {
                val clip = data?.clipData
                val chosen = when {
                    result != RESULT_OK -> null
                    clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                    else -> data?.data?.let { arrayOf(it) }
                }
                fileCallback?.onReceiveValue(chosen)
                fileCallback = null
            }
            REQUEST_SAVE -> {
                val target = data?.data
                if (result == RESULT_OK && target != null) {
                    pendingTarget = target.toString()
                    save()
                } else {
                    forgetDownload()
                }
            }
        }
    }

    // --- views --------------------------------------------------------------

    private fun buildViews() {
        progress = ProgressBar(this)
        message = TextView(this).apply {
            textSize = 16f
            gravity = Gravity.CENTER
            setTextColor(getColor(R.color.on_surface))
        }
        retry = Button(this).apply {
            setText(R.string.retry)
            setOnClickListener {
                failures = 0
                disconnect()
                connect()
            }
        }
        val space = (24 * resources.displayMetrics.density).toInt()
        status = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(space, space, space, space)
            setBackgroundColor(getColor(R.color.surface))
            // The page is behind it until it has loaded.
            isClickable = true
            addView(progress, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
            addView(
                message,
                LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { setMargins(0, space, 0, space) },
            )
            addView(retry, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        }
        pages = FrameLayout(this).apply {
            addView(status, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        root = FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.surface))
            addView(frame(pages), FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        setContentView(root)
        Views.keepClearOfSystemBars(window, root)
    }

    /** What goes around the pages. */
    protected open fun frame(pages: View): View = pages

    protected fun showProgress(text: Int) {
        message.setText(text)
        progress.visibility = View.VISIBLE
        retry.visibility = View.GONE
        status.visibility = View.VISIBLE
    }

    private fun fail(text: Int) {
        // Unbinding stops Android from starting the server again by itself.
        disconnect()
        closePage()
        message.setText(text)
        progress.visibility = View.GONE
        retry.visibility = View.VISIBLE
        status.visibility = View.VISIBLE
    }

    protected fun toast(text: Int) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    private companion object {
        const val HEALTHY_MS = 60_000L
        const val STATE_PATH = "path"
        const val STATE_DOWNLOAD = "download"
        const val STATE_TARGET = "target"
        const val REQUEST_OPEN = 1
        const val REQUEST_SAVE = 2
    }
}
