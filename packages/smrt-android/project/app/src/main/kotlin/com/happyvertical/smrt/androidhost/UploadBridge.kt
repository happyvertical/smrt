package com.happyvertical.smrt.androidhost

import android.app.Activity
import android.app.AlertDialog
import java.io.File
import java.io.IOException
import java.time.Instant
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/** Native bridge dispatch. Call only from the opted-in app's trusted main frame. */
internal class UploadBridge(
    private val activity: Activity,
    private val files: DeviceFileStore,
    private val config: JSONObject,
) {
    private val app = activity.applicationContext

    fun dispatch(method: String, params: JSONObject, reply: DeviceReply, observed: FileGrant?) {
        val current = files.grant()
        if (BuildConfig.SMRT_CLIENT && current.owner != null && current != observed) {
            reply.failure("sign-in-required", "Check the native session before using uploads.")
            return
        }
        dispatch(method, params, reply, current, false)
    }

    private fun dispatch(
        method: String, params: JSONObject, reply: DeviceReply, expected: FileGrant, confirmed: Boolean,
    ) {
        queue.execute {
            if (!reply.active) return@execute
            try {
                val binding = UploadRuntime.binding(app, files, config)
                if (binding == null && method == "uploads.list") {
                    reply.success(JSONObject().put("uploads", JSONArray()))
                    return@execute
                }
                if (binding == null || !files.current(expected) || !binding.active()) {
                    reply.failure("sign-in-required", "Sign in to use native uploads.")
                    return@execute
                }
                if (BuildConfig.SMRT_CLIENT && method != "uploads.list" && !binding.authorized()) {
                    reply.failure("sign-in-required", "Authorize this upload before continuing.")
                    return@execute
                }
                if (BuildConfig.SMRT_CLIENT) {
                    UploadRuntime.recoverStandalone(
                        File(app.filesDir, UploadPolicy.UPLOADS_DIR_NAME), files, expected, binding.protocol,
                    ) { reply.active && binding.active() && binding.authorized() }
                    if (!reply.active || !binding.active()) {
                        reply.failure("sign-in-required", "The native session changed.")
                        return@execute
                    }
                }
                val result = when (method) {
                    "uploads.enqueue" -> {
                        val record = enqueue(binding, params, expected, reply, confirmed) ?: return@execute
                        JSONObject().put("upload", view(binding, record))
                    }
                    "uploads.list" -> JSONObject().put("uploads",
                        JSONArray(binding.store.all().map { view(binding, it) }))
                    "uploads.resume" -> resume(binding)
                    "uploads.retry" -> retry(binding, id(params))
                    "uploads.cancel" -> cancel(binding, id(params))
                    "uploads.remove" -> remove(binding, id(params))
                    else -> {
                        reply.failure("unsupported", "Unknown upload operation.")
                        return@execute
                    }
                }
                if (!binding.active()) {
                    reply.failure("sign-in-required", "The native session changed.")
                } else {
                    reply.success(result.takeUnless { it == Unit })
                }
            } catch (error: IllegalArgumentException) {
                reply.failure("invalid-upload", error.message ?: "Invalid upload request.")
            } catch (_: IOException) {
                reply.failure("upload-unavailable", "Unable to update the native upload queue.")
            } catch (_: RuntimeException) {
                reply.failure("upload-unavailable", "Unable to use the native upload queue.")
            }
        }
    }

    fun resumeWhenVisible() {
        queue.execute {
            runCatching {
                UploadRuntime.binding(app, files, config)?.let { SmrtUploads.kick(app, it) }
            }
        }
    }

    private fun enqueue(
        binding: UploadBinding, params: JSONObject, expected: FileGrant, reply: DeviceReply, confirmed: Boolean,
    ): Map<String, Any>? {
        require(params.keys().asSequence().all { it in setOf("fileId", "captureId", "capturedAt") }) {
            "The upload bridge accepts a file ID, capture ID, and capture time."
        }
        val fileId = params.opt("fileId") as? String
        require(UploadPolicy.isValidFileId(fileId)) { "Invalid media file ID." }
        val captureId = if (params.has("captureId")) params.opt("captureId") as? String else UUID.randomUUID().toString()
        require(UploadPolicy.isValidCaptureId(captureId)) { "Invalid capture ID." }
        val capturedAt = if (params.has("capturedAt")) {
            val value = params.opt("capturedAt") as? String
            require(value != null && value.length <= 40) { "Invalid capture time." }
            runCatching { Instant.parse(value).toString() }
                .getOrElse { throw IllegalArgumentException("Invalid capture time.") }
        } else null
        val existing = binding.store.read(captureId)
        if (existing != null) {
            require(existing["fileId"] == fileId) { "Another file already uses this capture ID." }
            SmrtUploads.kick(app, binding)
            return existing
        }
        val pending = files.pendingName(checkNotNull(fileId), expected)
        if (pending != null) {
            if (!confirmed) {
                val origin = UploadPolicy.validateProtocol(binding.protocol, false)
                confirmAttachment(params, reply, expected, pending, origin)
                return null
            }
            require(reply.active && binding.active() && files.attach(fileId, expected)) { "The file grant changed." }
        }
        val file = files.metadata(fileId, expected)
        require(file != null && file.size in 1..MAX_SAFE_SIZE) { "The media file is unavailable or empty." }
        val now = System.currentTimeMillis()
        val candidate = linkedMapOf<String, Any>(
            "id" to checkNotNull(captureId),
            "fileId" to file.id,
            "fileName" to file.name.take(255),
            "contentType" to file.mimeType.take(255),
            "sizeBytes" to file.size,
            "state" to UploadPolicy.STATE_QUEUED,
            "protocol" to binding.protocol,
            "createdAtMs" to now,
            "updatedAtMs" to now,
        )
        file.lastModified?.let { candidate["modifiedAtMs"] = it }
        capturedAt?.let { candidate["capturedAt"] = it }
        val record = binding.store.enqueue(candidate)
        if (SmrtUploads.kick(app, binding)) return record
        return binding.store.update(captureId, System.currentTimeMillis()) {
            if (it["state"] != UploadPolicy.STATE_QUEUED) return@update false
            it["state"] = UploadPolicy.STATE_WAITING
            it["message"] = "Android paused the transfer. Open the app to resume."
            true
        } ?: record
    }

    /** A login alone never gives the next account a guest file or an older, unscoped handle. */
    private fun confirmAttachment(
        params: JSONObject, reply: DeviceReply, expected: FileGrant, name: String, origin: String,
    ) {
        activity.runOnUiThread {
            fun decline() = reply.failure("declined", "The local file was not attached.")
            if (activity.isFinishing || activity.isDestroyed || !activity.hasWindowFocus() ||
                !reply.active || !files.current(expected)
            ) {
                decline()
                return@runOnUiThread
            }
            val label = name.filterNot { it.category == CharCategory.FORMAT }.take(80)
            val dialog = AlertDialog.Builder(activity)
                .setMessage(activity.getString(R.string.attach_capture, label, origin))
                .setNegativeButton(android.R.string.cancel) { _, _ -> decline() }
                .setOnCancelListener { decline() }
                .setPositiveButton(R.string.send_capture) { _, _ ->
                    dispatch("uploads.enqueue", params, reply, expected, true)
                }.show()
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).filterTouchesWhenObscured = true
        }
    }

    private fun id(params: JSONObject): String {
        val id = params.opt("id") as? String
        require(UploadPolicy.isValidCaptureId(id)) { "Invalid upload ID." }
        return checkNotNull(id)
    }

    private fun requeue(binding: UploadBinding, id: String, retry: Boolean) {
        if (binding.runner.isCurrent(id)) return
        binding.store.update(id, System.currentTimeMillis()) {
            val state = UploadJson.string(it["state"])
            if (state != UploadPolicy.STATE_NEEDS_SIGN_IN &&
                !(retry && (state == UploadPolicy.STATE_FAILED || UploadPolicy.isUnfinished(state)))) {
                return@update false
            }
            it["state"] = UploadPolicy.STATE_QUEUED
            it.remove("message")
            true
        }
    }

    private fun resume(binding: UploadBinding) {
        binding.store.all().forEach { requeue(binding, it["id"] as String, false) }
        SmrtUploads.kick(app, binding)
    }

    private fun retry(binding: UploadBinding, id: String) {
        requeue(binding, id, true)
        SmrtUploads.kick(app, binding)
    }

    private fun cancel(binding: UploadBinding, id: String) {
        val record = binding.store.cancel(id, System.currentTimeMillis()) ?: return
        if (record["state"] == UploadPolicy.STATE_CANCELLED) {
            val interrupt = binding.runner.cancel(id)
            aborts.execute {
                interrupt.run()
                binding.runner.abortOnServer(record)
            }
        }
    }

    private fun remove(binding: UploadBinding, id: String) {
        val record = binding.store.read(id) ?: return
        if (UploadPolicy.isFinal(UploadJson.string(record["state"])) && !binding.runner.isCurrent(id)) {
            if (!binding.store.delete(id)) throw IOException("Unable to remove upload.")
        }
    }

    private fun view(binding: UploadBinding, record: Map<String, Any>): JSONObject {
        val answer = JSONObject()
        for (key in listOf("id", "fileId", "fileName", "sizeBytes", "state", "message")) {
            record[key]?.let { answer.put(key, it) }
        }
        for (key in listOf("bytesSent", "partCount", "partsDone")) {
            val durable = UploadJson.whole(record[key], 0)
            val value = if (key == "bytesSent" && record["state"] == UploadPolicy.STATE_SENDING)
                binding.runner.streamingBytes(record["id"] as String, durable) else durable
            answer.put(key, value)
        }
        answer.put("createdAt", Instant.ofEpochMilli(UploadJson.whole(record["createdAtMs"], 0)).toString())
        answer.put("updatedAt", Instant.ofEpochMilli(UploadJson.whole(record["updatedAtMs"], 0)).toString())
        return answer
    }

    companion object {
        private const val MAX_SAFE_SIZE = 9_007_199_254_740_991L
        private val queue = Executors.newSingleThreadExecutor()
        private val aborts = Executors.newSingleThreadExecutor()
    }
}
