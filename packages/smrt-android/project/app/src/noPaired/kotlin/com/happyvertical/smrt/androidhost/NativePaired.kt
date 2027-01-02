package com.happyvertical.smrt.androidhost

import android.content.Context
import org.json.JSONObject

/** Builds without paired API routes exclude the transport and its dependencies. */
@Suppress("UNUSED_PARAMETER")
internal class NativePaired(context: Context, routes: Set<String>) {
    fun call(method: String, params: JSONObject, reply: DeviceReply) =
        reply.failure("unsupported", "The paired API is unavailable.")

    fun cancelAll() {}
    fun close() {}
}
