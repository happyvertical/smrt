package com.happyvertical.smrt.androidhost

import android.app.Activity
import android.app.AlertDialog
import org.json.JSONObject

/** Installation approval belongs to the current packaged document and visible activity. */
internal class ServerAccess(private val activity: Activity) {
    private val api = NativeServer(
        activity.applicationContext,
        activity.assets.open("server-api.json").bufferedReader().use { JSONObject(it.readText()) },
    )
    private var prompt: AlertDialog? = null
    private var pendingId: String? = null

    fun call(method: String, params: JSONObject, reply: DeviceReply) {
        val id = params.opt("requestId") as? String
        if (method == "server.cancel" && id != null && id == pendingId) cancelPrompt()
        if (method != "server.confirm") return api.call(method, params, reply)
        if (prompt != null) {
            reply.failure("server_busy", "Another server confirmation is open.")
            return
        }
        val origin = params.opt("origin") as? String
        val installation = params.opt("installation") as? String
        if (id == null || !DevicePolicy.validId(id) || !ClientPolicy.validServerPin(origin, installation)) {
            reply.failure("server_invalid_request", "Invalid server identity.")
            return
        }

        // The transport rechecks the exact identity and build requirements after approval.
        val dialog = AlertDialog.Builder(activity)
            .setTitle(R.string.confirm_server)
            .setMessage(activity.getString(R.string.server_identity, origin, installation))
            .setNegativeButton(android.R.string.cancel) { current, _ -> current.cancel() }
            .setOnCancelListener { reply.failure("cancelled", "Server confirmation cancelled.") }
            .setPositiveButton(R.string.pair_connect) { current, _ ->
                if (current === prompt && reply.active && !activity.isFinishing && !activity.isDestroyed) {
                    api.call(method, params, reply)
                } else {
                    reply.failure("inactive", "Server confirmation expired.")
                }
            }
            .show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).filterTouchesWhenObscured = true
        dialog.setOnDismissListener {
            if (prompt === dialog) {
                prompt = null
                pendingId = null
            }
        }
        pendingId = id
        prompt = dialog
    }

    private fun cancelPrompt() {
        val current = prompt
        prompt = null
        pendingId = null
        current?.cancel()
    }

    fun cancelAll() {
        cancelPrompt()
        api.cancelAll()
    }

    fun close() {
        cancelAll()
        api.close()
    }
}
