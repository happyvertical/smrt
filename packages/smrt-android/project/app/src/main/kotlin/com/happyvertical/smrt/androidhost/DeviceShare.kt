package com.happyvertical.smrt.androidhost

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.Intent
import android.os.SystemClock
import androidx.core.net.toUri
import java.net.URI
import java.util.UUID
import org.json.JSONObject

/** The document supplies content, never an Intent, destination, path or URI grant. */
internal data class ShareRequest(val title: String?, val body: String?, val fileId: String?) {
    companion object {
        fun parse(params: JSONObject): ShareRequest? {
            if (params.keys().asSequence().any {
                    it !in setOf("title", "text", "url", "fileId") || params.opt(it) !is String
                }) return null
            val title = params.opt("title") as? String
            val text = params.opt("text") as? String
            val url = params.opt("url") as? String
            val id = params.opt("fileId") as? String
            if (id != null && !DevicePolicy.validId(id)) return null
            if (url != null) {
                val link = runCatching { URI(url) }.getOrNull() ?: return null
                if (link.scheme != "https" || link.host == null || link.rawUserInfo != null) return null
            }
            val body = listOfNotNull(text, url).joinToString("\n").takeIf { it.isNotBlank() }
            if (body == null && id == null) return null
            return ShareRequest(title, body, id)
        }
    }
}

/** Keep only the latest consent. Restart, navigation and account changes invalidate it. */
internal object DeviceShares {
    private const val LIFETIME_MS = 120_000L
    private data class Grant(val token: String, val file: DeviceFile, val owner: FileGrant, val issued: Long)
    private var grant: Grant? = null
    @Volatile var generation = 0L
        private set

    fun address(app: String, token: String) = "content://$app.share/$token"

    fun readToken(app: String, uri: String, mode: String): String? {
        val token = uri.substringAfterLast('/')
        return token.takeIf { mode == "r" && DevicePolicy.validId(it) && uri == address(app, it) }
    }

    @Synchronized fun clear() {
        generation++
        grant = null
    }

    @Synchronized fun issue(file: DeviceFile, owner: FileGrant, now: Long): String {
        val token = UUID.randomUUID().toString()
        grant = Grant(token, file, owner, now)
        return token
    }

    @Synchronized fun <T> read(
        token: String, files: DeviceFileStore, now: Long, action: (DeviceFile, FileGrant) -> T?,
    ): T? {
        val active = grant?.takeIf { it.token == token } ?: return null
        if (now - active.issued !in 0 until LIFETIME_MS || !files.current(active.owner) ||
            files.metadata(active.file.id, active.owner) != active.file
        ) {
            clear()
            return null
        }
        return action(active.file, active.owner)
    }
}

internal class DeviceShare(
    private val activity: Activity,
    private val files: DeviceFileStore,
    private val foreground: () -> Boolean,
) {
    private var prompt: AlertDialog? = null

    fun dispose() {
        prompt?.dismiss()
        prompt = null
    }

    fun request(params: JSONObject, reply: DeviceReply, allowFiles: Boolean) {
        if (!foreground()) return reply.failure("inactive", "The app is not active")
        if (prompt != null) return reply.failure("busy", "Sharing is already in progress")
        val request = ShareRequest.parse(params) ?: return reply.failure("invalid", "Invalid share request")
        val owner = files.grant()
        val file = request.fileId?.let {
            if (!allowFiles) return reply.failure("denied", "File sharing is unavailable")
            files.metadata(it, owner) ?: return reply.failure("not_found", "Device file is missing")
        }
        val generation = DeviceShares.generation
        fun cancel() = reply.failure("cancelled", "Sharing cancelled")
        prompt = AlertDialog.Builder(activity)
            .setTitle(R.string.confirm_share)
            .setMessage(listOfNotNull(file?.name, request.title, request.body).joinToString("\n"))
            .setOnCancelListener { cancel() }
            .setNegativeButton(android.R.string.cancel) { _, _ -> cancel() }
            .setPositiveButton(android.R.string.ok) { _, _ ->
                if (!reply.active || !foreground() || generation != DeviceShares.generation || !files.current(owner)) {
                    reply.failure("inactive", "The sharing session changed")
                } else {
                    try {
                        val intent = Intent(Intent.ACTION_SEND).setType(file?.mimeType ?: "text/plain")
                        request.title?.let { intent.putExtra(Intent.EXTRA_SUBJECT, it) }
                        request.body?.let { intent.putExtra(Intent.EXTRA_TEXT, it) }
                        if (file != null) {
                            check(files.metadata(file.id, owner) == file)
                            val token = DeviceShares.issue(file, owner, SystemClock.elapsedRealtime())
                            val uri = DeviceShares.address(activity.packageName, token).toUri()
                            intent.putExtra(Intent.EXTRA_STREAM, uri)
                            intent.clipData = ClipData.newRawUri(null, uri)
                            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        activity.startActivity(Intent.createChooser(intent, null))
                        reply.success(true)
                    } catch (_: Exception) {
                        DeviceShares.clear()
                        reply.failure("unavailable", "Could not open sharing")
                    }
                }
            }.show().also { dialog ->
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).filterTouchesWhenObscured = true
                dialog.setOnDismissListener { if (prompt === dialog) prompt = null }
            }
    }
}
