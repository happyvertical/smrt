package com.happyvertical.smrt.androidhost

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.widget.ScrollView

/** Asks where the owner's data is. Shown once, and from the app's shortcut. */
class StartActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        intent.getStringExtra(EXTRA_PLACE)?.let { return choose(Place.valueOf(it)) }
        val name = getString(R.string.app_name)
        val column = Views.column(this).apply {
            addView(Views.title(context, getString(R.string.place_title)))
            addView(Views.text(context, getString(R.string.place_phone_help, name)))
            addView(Views.button(context, getString(R.string.place_phone)) { choose(Place.PHONE) })
            addView(Views.text(context, getString(R.string.place_computer_help, name)))
            addView(Views.button(context, getString(R.string.place_computer)) { choose(Place.COMPUTER) })
            addView(Views.text(context, getString(R.string.place_later)))
        }
        val root = ScrollView(this).apply {
            isFillViewport = true
            addView(column)
        }
        setContentView(root)
        Views.keepClearOfSystemBars(window, root)
    }

    private fun choose(place: Place) {
        Place.choose(this, place)
        place.open(this)
    }

    companion object {
        private const val EXTRA_PLACE = "place"

        /** Also from another process, which cannot save the choice itself. */
        internal fun choosing(context: Context, place: Place) =
            Intent(context, StartActivity::class.java).putExtra(EXTRA_PLACE, place.name)
    }
}
