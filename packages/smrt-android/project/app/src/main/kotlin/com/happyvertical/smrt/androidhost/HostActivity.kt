package com.happyvertical.smrt.androidhost

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.Process
import android.os.RemoteException
import android.os.SystemClock
import android.provider.MediaStore
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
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
import androidx.core.content.FileProvider
import java.io.ByteArrayInputStream
import java.io.File
import org.json.JSONObject

/** Opens the packaged client directly, or waits for this activity's own server. */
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
    private var foreground = false
    private var failures = 0
    private var readyAt: Long? = null
    private val bundledApp get() = service == ServerService::class.java
    // The entry point is fixed by the installed APK and activity, never by an external intent.
    protected open val packagedClient: Boolean get() = BuildConfig.SMRT_CLIENT && bundledApp
    private val clientAssets by lazy { ClientAssets(assets) }
    private val nativeOptions by lazy {
        packageManager.getApplicationInfo(packageName, PackageManager.GET_META_DATA).metaData
    }

    private fun enabled(capability: String) =
        bundledApp && nativeOptions?.getBoolean("com.happyvertical.smrt.android.$capability") == true

    private val locationEnabled get() = enabled("location")
    private val mediaEnabled get() = enabled("media")
    private val filesEnabled get() = enabled("files")
    private val shareEnabled get() = enabled("share")
    private var sharing: DeviceShare? = null
    private val authEnabled get() = enabled("auth")
    private val updatesEnabled get() = enabled("updates")
    private val uploadsEnabled get() = enabled("uploads")
    private var serverAccess: ServerAccess? = null
    private val serverEnabled get() = ClientPolicy.allowsApi(packagedClient, origin, BuildConfig.SMRT_SERVER_API)
    private var pairedApi: NativePaired? = null
    private val pairedEnabled get() = ClientPolicy.allowsApi(packagedClient, origin, BuildConfig.SMRT_PAIRED_ROUTES.isNotEmpty())
    private val nativeAuth by lazy { NativeAuth(this) }
    private val nativeUpdates by lazy { NativeUpdates(this) }
    private val fileStore by lazy { DeviceFileStore(this) }
    private val uploadBridge by lazy {
        UploadRuntime.config(this)?.let { UploadBridge(this, fileStore, it) }
    }

    private fun resumeUploads() {
        if (HostPolicy.mayResumeUploads(BuildConfig.SMRT_CLIENT, bundledApp) &&
            nativeBridge != null && uploadsEnabled && !isFinishing && !isDestroyed
        ) {
            runCatching { uploadBridge?.resumeWhenVisible() }
        }
    }
    private var nativeMedia: DeviceMedia? = null
    private var nativeLocation: DeviceLocation? = null
    private var nativeBridge: DeviceBridge? = null
    private var locationRequest: Pair<String, GeolocationPermissions.Callback>? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var fileRequest: Int? = null
    private var captureFile: File? = null
    private var captureUri: Uri? = null
    private val captures = mutableListOf<File>()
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
        fileRequest = state?.getInt(STATE_FILE_REQUEST)?.takeIf { it != 0 }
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
        state.putInt(STATE_FILE_REQUEST, fileRequest ?: 0)
    }

    /**
     * Still visible here, which is when Android allows it: by `onStop` the app
     * may count as in the background.
     */
    override fun onPause() {
        foreground = false
        serverAccess?.cancelAll()
        super.onPause()
        if (!isFinishing) tellServer(NodeService.ACTION_AWAY)
    }

    /** Every time: this activity may be new while the service is not. */
    override fun onResume() {
        super.onResume()
        foreground = true
        if (packagedClient && !isFinishing && web == null && status.visibility != View.VISIBLE) openPage()
        tellServer(NodeService.ACTION_BACK)
        resumeUploads()
    }

    override fun onStop() {
        super.onStop()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        disconnect()
        closePage()
        nativeMedia?.dispose()
        super.onDestroy()
    }

    // Newer versions use the callback registered in `onCreate`.
    @SuppressLint("GestureBackNavigation")
    @Deprecated("Used by Android 12 and older only")
    override fun onBackPressed() = goBack()

    private fun goBack() {
        val page = web
        when {
            page != null && page.canGoBack() -> page.goBack()
            this is StandaloneActivity -> finish()
            else -> moveTaskToBack(true)
        }
    }

    // --- server -------------------------------------------------------------

    private fun connect() {
        showProgress(R.string.starting)
        if (packagedClient) {
            origin = ClientPolicy.ORIGIN
            signIn = ClientPolicy.HOME
            openPage()
            return
        }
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
        resumePath = origin?.let { base ->
            HostPolicy.pathWithin(resumePath?.let { base + it }, base, signIn)
        }
        onReady()
        save()
    }

    // --- page ---------------------------------------------------------------

    private fun currentPath(): String? =
        origin?.let { HostPolicy.pathWithin(web?.url, it, signIn) } ?: resumePath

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
        nativeBridge?.close()
        nativeBridge = null
        serverAccess?.close()
        serverAccess = null
        pairedApi?.close()
        pairedApi = null
        sharing?.dispose()
        nativeLocation?.dispose()
        fileCallback?.onReceiveValue(null)
        fileCallback = null
        locationRequest?.let { (address, callback) -> callback.invoke(address, false, false) }
        locationRequest = null
        web?.let {
            pages.removeView(it)
            it.destroy()
        }
        web = null
        captures.forEach { it.delete() }
        captures.clear()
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
        val bridge = origin?.takeIf { mediaEnabled || filesEnabled || shareEnabled || locationEnabled || authEnabled || updatesEnabled || uploadsEnabled || pairedEnabled || serverEnabled }?.let { home ->
            DeviceBridge(this, home) { web === this }.also { device ->
                device.start { method, params, reply -> dispatchNative(method, params, reply, device) }
            }
        }
        nativeBridge = bridge
        webViewClient = PageClient(bridge)
        settings.setGeolocationEnabled(locationEnabled)
        webChromeClient = AppChromeClient()
        if (!packagedClient) {
            setDownloadListener { url, _, disposition, type, _ -> startDownload(url, disposition, type) }
        }
    }

    private fun dispatchNative(method: String, params: JSONObject, reply: DeviceReply, bridge: DeviceBridge) {
        try {
            if (BuildConfig.SMRT_CLIENT && !foreground) {
                reply.failure("inactive", "The trusted page is not active")
                return
            }
            when {
                method == "server.available" -> reply.success(JSONObject().put("available", serverEnabled))
                method.startsWith("server.") && serverEnabled -> {
                    val api = serverAccess ?: ServerAccess(this).also { serverAccess = it }
                    api.call(method, params, reply)
                }
                method == "paired.available" -> reply.success(JSONObject().put("available", pairedEnabled))
                method.startsWith("paired.") && pairedEnabled -> {
                    val api = pairedApi ?: NativePaired(applicationContext, BuildConfig.SMRT_PAIRED_ROUTES.split(',').toSet())
                        .also { pairedApi = it }
                    api.call(method, params, reply)
                }
                method.startsWith("auth.") && authEnabled -> nativeAuth.call(method, params, reply)
                method.startsWith("updates.") && updatesEnabled -> nativeUpdates.call(method, params, reply)
                method.startsWith("uploads.") && uploadsEnabled ->
                    uploadBridge?.dispatch(method, params, reply, bridge.observedUpload)
                        ?: reply.failure("unsupported", "Native uploads are unavailable")
                method == "share" && shareEnabled -> {
                    val chooser = sharing ?: DeviceShare(this, fileStore) {
                        foreground && !isFinishing && !isDestroyed
                    }.also { sharing = it }
                    // Only the packaged client associates captures with native sign-in.
                    chooser.request(params, reply, (mediaEnabled || filesEnabled) && (!authEnabled || BuildConfig.SMRT_CLIENT))
                }
                method == "location.get" && locationEnabled -> {
                    val location = nativeLocation ?: DeviceLocation(this).also { nativeLocation = it }
                    location.get(params, reply)
                }
                (method.startsWith("media.") && mediaEnabled) ||
                    (method in setOf("files.pick", "files.pickTree") && filesEnabled) ||
                    (method in setOf("files.open", "files.metadata", "files.delete") && (mediaEnabled || filesEnabled)) -> {
                    val media = nativeMedia ?: DeviceMedia(this, fileStore).also { nativeMedia = it }
                    media.dispatch(method, params, reply, bridge)
                }
                else -> reply.failure("unsupported", "This device capability is unavailable")
            }
        } catch (_: Exception) {
            reply.failure("io", "Could not use the device capability")
        }
    }

    private inner class PageClient(private val bridge: DeviceBridge?) : WebViewClient() {
        private var settled = false

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val destination = HostPolicy.destination(request.url.toString(), origin)
            if (!request.isForMainFrame) return destination != HostPolicy.Destination.APP
            return when (destination) {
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
            bridge?.intercept(request)?.let { return it }
            if (packagedClient) return clientAssets.response(request)
            val embedded = request.requestHeaders.entries.any { (name, value) ->
                name.equals("Sec-Fetch-Dest", ignoreCase = true) && (value == "iframe" || value == "frame")
            }
            if (!request.isForMainFrame && !embedded) return null
            val destination = HostPolicy.destination(request.url.toString(), origin)
            if (destination == HostPolicy.Destination.APP) return null
            return WebResourceResponse(null, null, 204, "No Content", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        }

        /** A redirected form is not asked about at all, so leave its page. */
        override fun onPageStarted(view: WebView, url: String, icon: Bitmap?) {
            if (view !== web) return
            bridge?.navigate()
            serverAccess?.cancelAll()
            pairedApi?.cancelAll()
            sharing?.dispose()
            nativeLocation?.dispose()
            if (!packagedClient && !url.startsWith("http")) return
            if (HostPolicy.destination(url, origin) != HostPolicy.Destination.APP) openPage()
        }

        /** Not `onPageFinished`: a page with an open event stream may never finish. */
        override fun onPageCommitVisible(view: WebView, url: String) {
            val home = origin
            if (settled || view !== web || home == null) return
            if (HostPolicy.destination(url, home) != HostPolicy.Destination.APP) return
            settled = true
            status.visibility = View.GONE
            resumeUploads()
            // An app that asks the owner to set up first stays on that page.
            if (HostPolicy.pathWithin(url, home, signIn) == null) return
            // Sign-in always lands on the home page; go back to where we were.
            view.clearHistory()
            resumePath?.takeIf { it != "/" }?.let { view.loadUrl(home + it) }
            resumePath = null
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (view !== web || !request.isForMainFrame) return
            if (packagedClient) fail(R.string.client_unavailable)
            else if (response.statusCode == 503) onUnavailable()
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

    private fun canLocate(address: String): Boolean =
        locationEnabled && HostPolicy.destination(address, origin) == HostPolicy.Destination.APP &&
            HostPolicy.destination(web?.url.orEmpty(), origin) == HostPolicy.Destination.APP

    private fun hasLocationPermission(): Boolean =
        checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    private inner class AppChromeClient : WebChromeClient() {
        override fun onGeolocationPermissionsShowPrompt(address: String, callback: GeolocationPermissions.Callback) {
            if (!canLocate(address) || locationRequest != null) {
                callback.invoke(address, false, false)
            } else if (hasLocationPermission()) {
                callback.invoke(address, true, false)
            } else {
                locationRequest = address to callback
                requestPermissions(
                    arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
                    REQUEST_LOCATION_PERMISSION,
                )
            }
        }

        override fun onGeolocationPermissionsHidePrompt() {
            locationRequest = null
        }

        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            parameters: FileChooserParams,
        ): Boolean {
            val page = view.url
            if (view !== web || page == null ||
                HostPolicy.destination(page, origin) != HostPolicy.Destination.APP ||
                fileRequest != null
            ) {
                callback.onReceiveValue(null)
                return true
            }
            val types = HostPolicy.mimeTypes(parameters.acceptTypes) {
                MimeTypeMap.getSingleton().getMimeTypeFromExtension(it)
            }
            val multiple = parameters.mode == FileChooserParams.MODE_OPEN_MULTIPLE
            fileCallback = callback
            when (HostPolicy.fileSource(types, mediaEnabled && parameters.isCaptureEnabled, multiple)) {
                HostPolicy.FileSource.CAMERA -> requestCamera()
                HostPolicy.FileSource.PHOTO_PICKER -> {
                    if (!openPhotoPicker(multiple)) openDocument(types, multiple)
                }
                HostPolicy.FileSource.DOCUMENT -> openDocument(types, multiple)
            }
            return true
        }
    }

    private fun openPhotoPicker(multiple: Boolean): Boolean {
        if (Build.VERSION.SDK_INT < 33) return false
        val intent = Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
        if (multiple) intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit())
        return launchFileRequest(intent, REQUEST_OPEN, reportUnavailable = false)
    }

    private fun openDocument(types: Array<String>, multiple: Boolean) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(types.singleOrNull() ?: "*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, types)
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
        if (!launchFileRequest(intent, REQUEST_OPEN)) finishFileRequest(null)
    }

    private fun requestCamera() {
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            toast(R.string.no_app)
            finishFileRequest(null)
        } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            openCamera()
        } else {
            fileRequest = REQUEST_CAMERA_PERMISSION
            requestPermissions(arrayOf(Manifest.permission.CAMERA), REQUEST_CAMERA_PERMISSION)
        }
    }

    override fun onRequestPermissionsResult(request: Int, names: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(request, names, results)
        if (nativeMedia?.onPermissionResult(request, results) == true ||
            nativeLocation?.onPermissionResult(request) == true
        ) return
        if (request == REQUEST_LOCATION_PERMISSION) {
            locationRequest?.let { (address, callback) ->
                callback.invoke(address, canLocate(address) && hasLocationPermission(), false)
            }
            locationRequest = null
            return
        }
        if (request != REQUEST_CAMERA_PERMISSION || fileRequest != request) return
        if (fileCallback != null && results.singleOrNull() == PackageManager.PERMISSION_GRANTED) {
            openCamera()
        } else {
            finishFileRequest(null)
        }
    }

    private fun openCamera() {
        val launched = runCatching {
            // A file-provider URI lets a camera return a full-resolution image.
            val directory = File(cacheDir, "smrt-photos").apply { mkdirs() }
            val output = File.createTempFile("capture-", ".jpg", directory)
            captureFile = output
            val target = FileProvider.getUriForFile(this, "$packageName.photos", output)
            captureUri = target
            val intent = DeviceIntents.capture(target, video = false)
            launchFileRequest(intent, REQUEST_CAPTURE, reportUnavailable = false)
        }.getOrDefault(false)
        if (!launched) {
            finishCapture(false)
            toast(R.string.no_app)
        }
    }

    private fun launchFileRequest(intent: Intent, request: Int, reportUnavailable: Boolean = true): Boolean {
        if (!launch(intent, request, reportUnavailable)) return false
        fileRequest = request
        return true
    }

    private fun finishCapture(success: Boolean) {
        val file = captureFile
        val uri = captureUri
        captureFile = null
        captureUri = null
        if (uri != null) {
            revokeUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        if (success && fileCallback != null && file != null && file.length() > 0 && uri != null) {
            captures.add(file)
            finishFileRequest(arrayOf(uri))
        } else {
            file?.delete()
            finishFileRequest(null)
        }
    }

    private fun finishFileRequest(files: Array<Uri>?) {
        val callback = fileCallback
        fileCallback = null
        fileRequest = null
        callback?.onReceiveValue(files)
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

    private fun launch(intent: Intent, request: Int, reportUnavailable: Boolean = true): Boolean = try {
        startActivityForResult(intent, request)
        true
    } catch (_: ActivityNotFoundException) {
        if (reportUnavailable) toast(R.string.no_app)
        false
    }

    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        super.onActivityResult(request, result, data)
        if (nativeMedia?.onActivityResult(request, result, data) == true) return
        when (request) {
            REQUEST_CAPTURE -> if (fileRequest == request) finishCapture(result == RESULT_OK)
            REQUEST_OPEN -> {
                if (fileRequest != request) return
                val clip = data?.clipData
                val chosen = when {
                    result != RESULT_OK -> null
                    clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                    else -> data?.data?.let { arrayOf(it) }
                }
                // The provider chose these URIs. Never pass a file path to WebView.
                finishFileRequest(chosen?.takeIf { entries ->
                    entries.all { uri ->
                        uri.scheme == "content" && checkUriPermission(
                            uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION,
                        ) == PackageManager.PERMISSION_GRANTED
                    }
                })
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
    protected open fun frame(pages: View): View {
        if (!BuildConfig.SMRT_CLIENT || (!BuildConfig.SMRT_CLOUD && !BuildConfig.SMRT_SERVER)) return pages
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fun control(label: Int, action: () -> Unit) {
            val button = Views.button(this, getString(label), action).apply { filterTouchesWhenObscured = true }
            bar.addView(button, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        }
        if (!packagedClient) {
            control(R.string.return_client) { finish() }
        } else {
            if (BuildConfig.SMRT_CLOUD) control(R.string.open_cloud) {
                switchTo(Intent().setClassName(packageName, "com.happyvertical.smrt.androidcloud.CloudActivity"))
            }
            if (BuildConfig.SMRT_SERVER) control(R.string.open_standalone) {
                switchTo(Intent(this, StandaloneActivity::class.java))
            }
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(bar, MATCH_PARENT, WRAP_CONTENT)
            addView(pages, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        }
    }

    /** Revoke page-bound streams and bridge replies before leaving trusted assets. */
    private fun switchTo(target: Intent) {
        dropPage()
        status.visibility = View.GONE
        try {
            startActivity(target)
        } catch (_: ActivityNotFoundException) {
            openPage()
            toast(R.string.no_app)
        }
    }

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
        const val REQUEST_CAPTURE = 5
        const val REQUEST_CAMERA_PERMISSION = 4
        const val REQUEST_LOCATION_PERMISSION = 6
        const val STATE_FILE_REQUEST = "fileRequest"
    }
}

/** Reached only by native selection in an APK containing both a client and a server. */
class StandaloneActivity : HostActivity() {
    override val packagedClient = false
    override fun leave() = false
}

/** Private return from the cloud browser. Never consult or change the launcher placement. */
class OfflineActivity : HostActivity() {
    override val packagedClient = true
    override fun leave() = false
}
