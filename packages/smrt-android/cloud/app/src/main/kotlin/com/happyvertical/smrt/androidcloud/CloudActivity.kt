package com.happyvertical.smrt.androidcloud

// The combined app imports its generated symbols from the host namespace.
import com.happyvertical.smrt.androidcloud.BuildConfig
import com.happyvertical.smrt.androidcloud.R
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.io.ByteArrayInputStream
import java.io.File

/** A single-task, bridge-free cloud browser. Only a native button can open the provider. */
class CloudActivity : Activity() {
    companion object {
        private val config = CloudBrowserConfiguration(
            BuildConfig.CLOUD_HOME, BuildConfig.CLOUD_SIGN_IN, BuildConfig.CLOUD_AUTHORIZATION,
            BuildConfig.CLOUD_CALLBACK, BuildConfig.CLOUD_LIFETIME_SECONDS, BuildConfig.SMRT_CLIENT,
        )

        init {
            // Set once before creating any WebView, including the login handoff.
            WebView.setDataDirectorySuffix(config.storageSuffix)
        }
    }

    private lateinit var flow: CloudBrowserFlow
    private lateinit var root: LinearLayout
    private lateinit var signIn: Button
    private lateinit var message: TextView
    private lateinit var retry: Button
    private var page: WebView? = null
    private var kickoff: WebView? = null
    private val handler = Handler(Looper.getMainLooper())
    private val expiry = Runnable { refresh() }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        flow = CloudBrowserFlow(config, FileBrowserReturnStore(File(noBackupFilesDir, "cloud-return")), now())
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            if (Build.VERSION.SDK_INT >= 30) {
                setOnApplyWindowInsetsListener { view, insets ->
                    val bars = insets.getInsets(
                        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime(),
                    )
                    view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                    WindowInsets.CONSUMED
                }
            } else {
                fitsSystemWindows = true
            }
        }
        message = TextView(this).apply { gravity = Gravity.CENTER }
        retry = Button(this).apply {
            setText(R.string.cloud_retry)
            setOnClickListener { showPage() }
        }
        signIn = Button(this).apply {
            filterTouchesWhenObscured = true
            setOnClickListener {
                if (flow.active()) {
                    flow.cancel()
                    refresh()
                } else {
                    startSignIn()
                }
            }
        }
        root.addView(message, MATCH_PARENT, WRAP_CONTENT)
        root.addView(retry, MATCH_PARENT, WRAP_CONTENT)
        root.addView(signIn, MATCH_PARENT, WRAP_CONTENT)
        if (BuildConfig.SMRT_CLIENT) {
            root.addView(Button(this).apply {
                setText(R.string.cloud_device)
                filterTouchesWhenObscured = true
                setOnClickListener {
                    // Only a native user action can leave for the trusted client.
                    // Never forward a hosted callback, provider URL or inbound extras.
                    val launcher = packageManager.getLaunchIntentForPackage(packageName)
                        ?.component ?: return@setOnClickListener
                    flow.cancel()
                    startActivity(Intent(Intent.ACTION_MAIN).setComponent(launcher)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
                    finish()
                }
            }, MATCH_PARENT, WRAP_CONTENT)
        }
        setContentView(root)
        handle(intent)
        if (page == null) showPage()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(incoming: Intent) {
        val url = incoming.dataString
        setIntent(Intent(Intent.ACTION_MAIN))
        if (incoming.action == Intent.ACTION_VIEW && url != null && flow.accept(url, now())) {
            // A new, empty view shares the persistent cookies but has no earlier document or scripts.
            showPage(url)
        }
        refresh()
    }

    private fun now() = System.currentTimeMillis()

    private fun refresh() {
        val finishing = flow.status == CloudStatus.FINISHING
        flow.refresh(now())
        if (finishing && flow.status != CloudStatus.FINISHING) discard(page)
        if (flow.status != CloudStatus.STARTING) discard(kickoff)
        signIn.setText(if (flow.active()) R.string.cloud_cancel else R.string.cloud_sign_in)
        signIn.isEnabled = flow.status != CloudStatus.FINISHING
        val text = when {
            flow.status == CloudStatus.STORAGE_UNAVAILABLE -> R.string.cloud_storage
            flow.status == CloudStatus.RESTART_REQUIRED -> R.string.cloud_restart
            page == null -> R.string.cloud_unavailable
            else -> 0
        }
        message.visibility = if (text == 0) View.GONE else View.VISIBLE
        if (text != 0) message.setText(text)
        retry.visibility = if (page == null) View.VISIBLE else View.GONE
        handler.removeCallbacks(expiry)
        if (flow.active()) handler.postDelayed(expiry, (flow.deadline - now()).coerceAtLeast(1L))
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun browser(scripts: Boolean) = WebView(this).apply {
        isSaveEnabled = false
        settings.apply {
            javaScriptEnabled = scripts
            domStorageEnabled = scripts
            setSupportMultipleWindows(true) // No WebChromeClient to grant popups or permissions.
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
    }

    private fun startSignIn() {
        if (flow.start(now())) {
            val view = browser(scripts = false)
            kickoff = view
            view.webViewClient = KickoffClient()
            view.loadUrl(config.signIn, mapOf("Cache-Control" to "no-store"))
        }
        refresh()
    }

    private fun showPage(callback: String? = null) {
        discard(page)
        val view = browser(scripts = true)
        page = view
        view.visibility = View.INVISIBLE
        view.webViewClient = PageClient(callback)
        root.addView(view, 0, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        view.loadUrl(callback ?: config.home, mapOf("Cache-Control" to "no-store"))
        refresh()
    }

    private fun discard(view: WebView?) {
        if (view == null) return
        if (view === kickoff) kickoff = null
        if (view === page) page = null
        root.removeView(view)
        view.destroy()
    }

    private fun failed(view: WebView) {
        if (view !== page && view !== kickoff) return
        if (view === kickoff || flow.status == CloudStatus.FINISHING) flow.cancel()
        discard(view)
        refresh()
    }

    private fun denied() = WebResourceResponse(
        "text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)),
    )

    private open inner class Client : WebViewClient() {
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) failed(view)
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame) failed(view)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            failed(view)
            return true
        }
    }

    private inner class KickoffClient : Client() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            if (request.isForMainFrame && request.method == "GET" && request.url.toString() == config.signIn) null
            else denied()

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (view !== kickoff) return true
            if (!request.isForMainFrame || !request.isRedirect || request.method != "GET" ||
                !flow.prepareHandoff(request.url.toString(), now())
            ) {
                failed(view)
                return true
            }
            CookieManager.getInstance().flush()
            refresh()
            try {
                startActivity(Intent(Intent.ACTION_VIEW, request.url).addCategory(Intent.CATEGORY_BROWSABLE))
            } catch (_: RuntimeException) {
                flow.cancel()
                refresh()
            }
            return true
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (view === kickoff) failed(view) // HTML is never a valid kickoff.
        }
    }

    private inner class PageClient(callback: String?) : Client() {
        private val policy = CloudPagePolicy(config, callback)

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            val deny = view !== page || !policy.canDisplay(url)
            if (deny && request.isForMainFrame && flow.status == CloudStatus.FINISHING) failed(view)
            return deny
        }

        // App-initiated loads and POSTs bypass shouldOverrideUrlLoading. This runs off the UI thread.
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            return if (policy.admitRequest(request.url.toString(), request.isForMainFrame, request.method)) null
            else denied()
        }

        // Redirects after a POST can bypass both request hooks. Never display a
        // redirected foreign document or a callback response containing credentials.
        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            if (view !== page) return
            view.visibility = View.INVISIBLE
            if (!policy.admitStart(url)) failed(view)
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            if (view !== page) return
            if (!policy.canDisplay(url)) return failed(view)
            view.visibility = View.VISIBLE
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (view !== page) return
            if (!policy.canDisplay(url)) return failed(view)
            view.visibility = View.VISIBLE
            if (flow.status == CloudStatus.FINISHING) {
                view.clearHistory()
                flow.completed()
                refresh()
            }
            CookieManager.getInstance().flush()
        }
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    override fun onStop() {
        CookieManager.getInstance().flush()
        super.onStop()
    }

    override fun onDestroy() {
        handler.removeCallbacks(expiry)
        discard(kickoff)
        discard(page)
        super.onDestroy()
    }
}
