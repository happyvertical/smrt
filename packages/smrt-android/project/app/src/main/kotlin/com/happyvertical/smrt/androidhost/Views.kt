package com.happyvertical.smrt.androidhost

import android.content.Context
import android.graphics.Insets
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.Window
import android.view.WindowInsets
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** The few native screens, in the app's own colours. */
internal object Views {
    fun dp(context: Context, size: Int) = (size * context.resources.displayMetrics.density).toInt()

    fun column(context: Context) = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        val space = dp(context, 24)
        setPadding(space, space, space, space)
        setBackgroundColor(context.getColor(R.color.surface))
        // Whatever is behind it takes no touches.
        isClickable = true
    }

    fun title(context: Context, words: String) = text(context, words).apply {
        textSize = 22f
        isAccessibilityHeading = true
    }

    fun text(context: Context, words: String = "") = TextView(context).apply {
        text = words
        textSize = 16f
        gravity = Gravity.CENTER
        setTextColor(context.getColor(R.color.on_surface))
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
            topMargin = dp(context, 24)
        }
    }

    fun button(context: Context, words: String, action: () -> Unit) = Button(context).apply {
        text = words
        isAllCaps = false
        setOnClickListener { action() }
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
            topMargin = dp(context, 8)
        }
    }

    /** Android 15 draws apps edge to edge; keep the content off the bars. */
    fun keepClearOfSystemBars(window: Window, root: View) {
        if (Build.VERSION.SDK_INT < 30) {
            root.fitsSystemWindows = true
            return
        }
        window.setDecorFitsSystemWindows(false)
        root.setOnApplyWindowInsetsListener { view, insets ->
            val bars: Insets = insets.getInsets(
                WindowInsets.Type.systemBars() or
                    WindowInsets.Type.displayCutout() or
                    WindowInsets.Type.ime(),
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsets.CONSUMED
        }
    }
}
