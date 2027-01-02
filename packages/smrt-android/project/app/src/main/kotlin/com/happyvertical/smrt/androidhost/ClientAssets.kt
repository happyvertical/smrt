package com.happyvertical.smrt.androidhost

import android.content.res.AssetManager
import android.webkit.MimeTypeMap
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException

/** Unknown or absent packaged resources are terminal, never a network fallback. */
internal class ClientAssets(private val assets: AssetManager) {
    private val access = ClientPolicy.DataAccess(BuildConfig.SMRT_CLIENT_SITE)

    fun response(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url.toString()
        val path = ClientPolicy.asset(url, request.method)
        if (path == null) {
            val destination = request.requestHeaders.entries.firstOrNull {
                it.key.equals("Sec-Fetch-Dest", ignoreCase = true)
            }?.value
            return if (access.allowNetwork(url, request.isForMainFrame, destination)) null else missing()
        }
        val stream = try { assets.open(path, AssetManager.ACCESS_STREAMING) } catch (_: IOException) { return missing() }
        val type = when (val extension = path.substringAfterLast('.', "").lowercase()) {
            "js", "mjs" -> "text/javascript"
            "html" -> "text/html"
            "css" -> "text/css"
            "json" -> "application/json"
            "wasm" -> "application/wasm"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension) ?: "application/octet-stream"
        }
        return WebResourceResponse(type, if (type.startsWith("text/")) "utf-8" else null,
            200, "OK", access.headers, stream)
    }

    private fun missing() = WebResourceResponse(
        "text/plain", "utf-8", 404, "Not Found", access.headers, ByteArrayInputStream(ByteArray(0)),
    )
}
