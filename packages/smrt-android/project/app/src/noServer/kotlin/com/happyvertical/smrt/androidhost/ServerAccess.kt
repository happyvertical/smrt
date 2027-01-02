package com.happyvertical.smrt.androidhost

import android.app.Activity
import org.json.JSONObject

/** No network client, storage or consent UI in a build without serverApi. */
@Suppress("UNUSED_PARAMETER")
internal class ServerAccess(activity: Activity) {
    fun call(method: String, params: JSONObject, reply: DeviceReply) =
        reply.failure("unsupported", "Server access is unavailable.")

    fun cancelAll() {}
    fun close() {}
}
