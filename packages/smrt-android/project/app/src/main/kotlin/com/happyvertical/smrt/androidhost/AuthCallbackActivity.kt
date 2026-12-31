package com.happyvertical.smrt.androidhost

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/** Exposed exclusively for an opted-in, exact HTTPS Android App Link. */
class AuthCallbackActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (intent.action != Intent.ACTION_VIEW || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) {
            finish()
            return
        }
        val url = intent.dataString ?: run {
            finish()
            return
        }
        // Never carry the inbound intent into the host activity or retain it in a recreated view.
        setIntent(Intent())
        val context = applicationContext
        authRequests.execute {
            val result = runCatching {
                val settings = AuthSettings.read(context) ?: return@runCatching null
                val store = AndroidSessionStore(context)
                val callback = store.accept(url)
                callback.exchange?.let { attempt ->
                    authExchanges.execute {
                        val token = runCatching { exchangeAuthCode(settings, attempt) }.getOrNull()
                        runCatching { store.complete(attempt.state, token) }
                    }
                }
                callback
            }.getOrNull()
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    if (result?.accepted == true) {
                        startActivity(Intent(this, HostActivity::class.java))
                    }
                    finish()
                }
            }
        }
    }
}
