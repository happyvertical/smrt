package com.happyvertical.smrt.androidhost

import android.app.Activity
import android.os.Bundle

/** The manifest disables this activity. Do not link the scanner SDK into a client without pairing. */
class ScanActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setResult(RESULT_NO_CAMERA)
        finish()
    }

    internal companion object {
        const val EXTRA_CODE = "code"
        const val RESULT_NO_CAMERA = RESULT_FIRST_USER
    }
}
