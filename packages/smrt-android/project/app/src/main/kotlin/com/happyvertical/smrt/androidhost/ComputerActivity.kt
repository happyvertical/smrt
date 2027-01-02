package com.happyvertical.smrt.androidhost

import android.app.AlertDialog
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.os.RemoteException
import android.text.InputType
import android.view.Gravity
import android.view.Menu
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import com.happyvertical.smrt.androidhost.ComputerPolicy.Screen
import com.happyvertical.smrt.androidhost.ComputerPolicy.State

/**
 * Shows the owner's computer. In a process of its own, so that its pages have
 * their own cookies and storage, apart from those of the app on this phone.
 */
class ComputerActivity : HostActivity() {
    override val service = ComputerService::class.java
    override val stoppedText = R.string.computer_stopped
    private lateinit var panel: ScrollView
    private lateinit var column: LinearLayout
    private lateinit var bar: LinearLayout
    private var computer: State? = null
    private var shown: Screen? = null
    private var pairing = false
    private var problem: Int? = null
    private var stale = false

    override fun onCreate(state: Bundle?) {
        separateStorage()
        super.onCreate(state)
        render()
    }

    override fun leave() = false

    // --- the computer -------------------------------------------------------

    /** The state decides when there is a page to open. */
    override fun onReady() = render()

    override fun onGone() {
        computer = null
        pairing = false
        render()
    }

    override fun onUnavailable() {
        stale = true
    }

    override fun onServerMessage(reply: Message) {
        when (reply.what) {
            ComputerService.MSG_STATE -> {
                val next = State.of(reply.data.getString(ComputerService.KEY_STATE)) ?: return
                if (next != computer && !next.paired) wipe()
                if (next == State.REMOVED && !pairing) problem = R.string.computer_removed
                computer = next
            }
            ComputerService.MSG_PAIRED -> {
                pairing = false
                val code = reply.data.getString(ComputerService.KEY_PROBLEM)
                problem = code?.let(ComputerPolicy::problem)
                // The same screen again, with what went wrong.
                shown = null
            }
        }
        render()
    }

    private fun ask(what: Int, data: Bundle = Bundle()): Boolean = try {
        val request = Message.obtain(null, what).also {
            it.replyTo = replies
            it.data = data
        }
        server?.send(request) != null
    } catch (_: RemoteException) {
        // It died already; onGone follows.
        false
    }

    private fun pair(code: String) {
        if (pairing) return
        if (!ComputerPolicy.isCode(code.filterNot(Char::isWhitespace))) {
            problem = R.string.pair_unreadable
            shown = null
            return render()
        }
        pairing = ask(
            ComputerService.MSG_PAIR,
            Bundle().apply {
                putString(ComputerService.KEY_CODE, code)
                putString(ComputerService.KEY_DEVICE, Build.MODEL)
            },
        )
        problem = null
        render()
    }

    /** Pages of a computer that is not ours any more leave nothing here. */
    private fun wipe() {
        dropPage()
        CookieManager.getInstance().removeAllCookies(null)
        WebStorage.getInstance().deleteAllData()
        WebView(this).apply {
            clearCache(true)
            destroy()
        }
    }

    private fun confirmForget() {
        AlertDialog.Builder(this)
            .setTitle(R.string.forget_title)
            .setMessage(R.string.forget_body)
            .setPositiveButton(R.string.forget) { _, _ ->
                problem = null
                ask(ComputerService.MSG_FORGET)
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    // --- screens ------------------------------------------------------------

    private fun render() {
        val screen = ComputerPolicy.screen(computer, pairing)
        if (screen == Screen.PAGE) {
            if (web == null) openPage() else if (stale) web?.reload()
            stale = false
        }
        if (screen == shown) return
        shown = screen
        panel.visibility = if (screen == Screen.PAGE || screen == Screen.STARTING) View.GONE else View.VISIBLE
        column.removeAllViews()
        when (screen) {
            Screen.PAIR -> showPairing()
            Screen.PAIRING -> showWaiting(R.string.pair_working)
            Screen.SEARCHING -> showWaiting(R.string.computer_searching)
            Screen.OFFLINE -> {
                column.addView(Views.title(this, getString(R.string.computer_offline)))
                column.addView(Views.text(this, getString(R.string.computer_offline_help)))
                column.addView(Views.button(this, getString(R.string.retry)) { ask(ComputerService.MSG_LOOK) })
            }
            Screen.PAGE, Screen.STARTING -> {}
        }
    }

    private fun showWaiting(text: Int) {
        column.addView(ProgressBar(this))
        column.addView(Views.text(this, getString(text)))
    }

    private fun showPairing() {
        column.addView(Views.title(this, getString(R.string.pair_title)))
        problem?.let {
            val words = Views.text(this, getString(it))
            words.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            column.addView(words)
        }
        column.addView(Views.text(this, getString(R.string.pair_help)))
        column.addView(Views.button(this, getString(R.string.pair_scan), ::scan))
        val code = EditText(this).apply {
            hint = getString(R.string.pair_paste)
            inputType = InputType.TYPE_CLASS_TEXT or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or
                InputType.TYPE_TEXT_FLAG_MULTI_LINE
            maxLines = 3
            imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                topMargin = Views.dp(context, 24)
            }
        }
        column.addView(code)
        column.addView(Views.button(this, getString(R.string.pair_connect)) { pair(code.text.toString()) })
    }

    override fun frame(pages: View): View {
        val name = TextView(this).apply {
            setText(R.string.computer_bar)
            setTextColor(getColor(R.color.on_surface))
            textSize = 14f
        }
        val options = Views.button(this, getString(R.string.options)) {}.apply {
            setBackgroundColor(0)
            layoutParams = LinearLayout.LayoutParams(WRAP_CONTENT, MATCH_PARENT)
            setTextColor(getColor(R.color.on_surface))
            setOnClickListener(::showOptions)
        }
        bar = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(Views.dp(context, 16), 0, 0, 0)
            addView(name, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(options)
        }
        column = Views.column(this)
        panel = ScrollView(this).apply {
            isFillViewport = true
            isClickable = true
            setBackgroundColor(getColor(R.color.surface))
            addView(column)
        }
        val content = FrameLayout(this).apply {
            addView(pages)
            addView(panel)
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, Views.dp(context, 48)))
            addView(content, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        }
    }

    private fun showOptions(anchor: View) {
        PopupMenu(this, anchor).apply {
            if (computer?.paired == true) {
                menu.add(Menu.NONE, 1, 1, R.string.forget_menu).setOnMenuItemClickListener {
                    confirmForget()
                    true
                }
            }
            menu.add(Menu.NONE, 2, 2, R.string.use_phone).setOnMenuItemClickListener {
                startActivity(StartActivity.choosing(this@ComputerActivity, Place.PHONE))
                true
            }
            show()
        }
    }

    // --- scanning -----------------------------------------------------------

    private fun scan() {
        startActivityForResult(Intent(this, ScanActivity::class.java), REQUEST_SCAN)
    }

    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        if (request != REQUEST_SCAN) return super.onActivityResult(request, result, data)
        when (result) {
            RESULT_OK -> data?.getStringExtra(ScanActivity.EXTRA_CODE)?.let(::pair)
            ScanActivity.RESULT_NO_CAMERA -> {
                problem = R.string.pair_no_camera
                shown = null
                render()
            }
        }
    }

    private companion object {
        const val REQUEST_SCAN = 3
        private var separated = false

        /** Once, and before anything in this process touches a WebView. */
        fun separateStorage() {
            if (!separated) WebView.setDataDirectorySuffix("computer")
            separated = true
        }
    }
}
