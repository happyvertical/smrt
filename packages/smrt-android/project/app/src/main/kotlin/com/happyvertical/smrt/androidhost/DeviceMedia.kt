package com.happyvertical.smrt.androidhost

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

internal class DeviceMedia(
    private val activity: Activity,
    private val files: DeviceFileStore,
) {
    private val resolver = activity.contentResolver
    private var selection: Selection? = null
    private var output: Pair<File, Uri>? = null

    fun dispatch(method: String, params: JSONObject, reply: DeviceReply, bridge: DeviceBridge) {
        if (method !in setOf("files.metadata", "files.open", "files.delete")) {
            select(method, params, reply)
            return
        }
        val id = params.opt("id") as? String
        if (id == null || !DevicePolicy.validId(id)) {
            reply.failure("invalid", "Invalid device file ID")
            return
        }
        val expected = files.grant()
        if (method == "files.open") {
            val file = files.metadata(id, expected)
            if (file == null) reply.failure("not_found", "Device file is missing")
            else {
                try {
                    reply.success(JSONObject().put("url", bridge.fileUrl(files, file)))
                } catch (_: IllegalStateException) {
                    reply.failure("busy", "Too many open file streams")
                }
            }
        } else {
            IO.execute {
                try {
                    if (!reply.active) return@execute
                    if (method == "files.delete") reply.success(files.delete(id, expected))
                    else reply.success(files.metadata(id, expected)?.json())
                } catch (_: Exception) {
                    reply.failure("io", "Could not access the device file")
                }
            }
        }
    }

    private fun select(method: String, params: JSONObject, reply: DeviceReply) {
        if (selection != null) {
            reply.failure("busy", "A device picker is already open")
            return
        }
        val accept = params.opt("accept")
        if (accept != null && (accept !is JSONArray || accept.length() > 32 ||
                (0 until accept.length()).any { accept.opt(it) !is String })) {
            reply.failure("invalid", "Invalid accepted MIME types")
            return
        }
        val types = (accept as? JSONArray)?.let { array ->
            (0 until array.length()).map { array.getString(it).trim().lowercase(java.util.Locale.ROOT) }
        }.orEmpty()
        if (types.any { !DevicePolicy.validAccept(it) }) {
            reply.failure("invalid", "Invalid accepted MIME types")
            return
        }
        val request = Selection(method, reply, types, params.optBoolean("recursive", true), files.grant())
        selection = request
        val multiple = params.optBoolean("multiple", false)
        when (method) {
            "media.capturePhoto", "media.captureVideo" -> {
                if (!activity.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                    refuse("unsupported", "Camera is unavailable")
                } else if (activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    capture(request)
                } else {
                    activity.requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA_PERMISSION)
                }
            }
            "media.pickPhotos" -> {
                if (Build.VERSION.SDK_INT >= 33) {
                    val intent = Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
                    if (multiple) intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit())
                    if (launch(intent)) return
                }
                if (!launch(DeviceIntents.documents(listOf("image/*"), multiple))) refuse("unsupported", "Photo picker is unavailable")
            }
            "files.pick" -> if (!launch(DeviceIntents.documents(types, multiple))) refuse("unsupported", "File picker is unavailable")
            "files.pickTree" -> {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (!launch(intent)) refuse("unsupported", "Folder picker is unavailable")
            }
            else -> refuse("unsupported", "Unknown device operation")
        }
    }

    fun onPermissionResult(request: Int, results: IntArray): Boolean {
        if (request != CAMERA_PERMISSION) return false
        val pending = selection ?: return true
        if (!pending.reply.active || !files.current(pending.grant) || results.singleOrNull() != PackageManager.PERMISSION_GRANTED) {
            refuse("denied", "Camera permission was denied")
        } else {
            capture(pending)
        }
        return true
    }

    private fun capture(request: Selection) {
        try {
            val video = request.method == "media.captureVideo"
            val directory = File(activity.cacheDir, "smrt-photos").apply { mkdirs() }
            val file = File.createTempFile(if (video) "video-" else "photo-", if (video) ".mp4" else ".jpg", directory)
            try {
                val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.photos", file)
                output = file to uri
                if (!launch(DeviceIntents.capture(uri, video))) refuse("unsupported", "Capture app is unavailable")
            } catch (error: Exception) {
                file.delete()
                throw error
            }
        } catch (_: Exception) {
            refuse("io", "Could not create a capture file")
        }
    }

    @Suppress("DEPRECATION")
    private fun launch(intent: Intent): Boolean = try {
        activity.startActivityForResult(intent, PICK_RESULT)
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }

    fun onActivityResult(code: Int, result: Int, data: Intent?): Boolean {
        if (code != PICK_RESULT) return false
        val request = selection ?: return true
        val captured = output
        output = null
        captured?.let { activity.revokeUriPermission(it.second, DeviceIntents.CAPTURE_GRANT) }
        if (result != Activity.RESULT_OK) {
            captured?.first?.delete()
            refuse("cancelled", "Selection was cancelled")
            return true
        }
        IO.execute {
            val saved = mutableListOf<DeviceFile>()
            try {
                if (!request.reply.active || !files.current(request.grant)) throw IOException("Inactive document")
                if (captured != null) {
                    val file = captured.first
                    val video = request.method == "media.captureVideo"
                    val mime = if (video) "video/mp4" else "image/jpeg"
                    if (file.length() > 0L) {
                        file.inputStream().use {
                            saved.add(files.store(it, file.name, mime, file.lastModified(), expected = request.grant) { request.reply.active })
                        }
                    } else {
                        val returned = data?.data ?: throw IOException("Empty capture")
                        copy(returned, listOf(if (video) "video/*" else "image/*"), saved, request)
                        if (saved.isEmpty()) throw IOException("No captured media")
                    }
                } else if (request.method == "files.pickTree") {
                    val tree = data?.data ?: throw IOException("Missing tree")
                    requireGrant(tree)
                    Tree(tree, request, saved).walk()
                } else {
                    val accepted = if (request.method == "media.pickPhotos") listOf("image/*") else request.types
                    val clip = data?.clipData
                    if (clip != null && clip.itemCount > DevicePolicy.MAX_ENTRIES) throw IOException("Too many files")
                    val selected = if (clip != null) List(clip.itemCount) { clip.getItemAt(it).uri }
                        else listOfNotNull(data?.data)
                    selected.filterNotNull().distinct().forEach { copy(it, accepted, saved, request) }
                }
                activity.runOnUiThread {
                    selection = null
                    if (request.reply.active && files.current(request.grant)) {
                        request.reply.success(JSONObject().put("files", JSONArray(saved.map(DeviceFile::json))))
                    } else {
                        IO.execute { discard(saved) }
                        request.reply.failure("inactive", "The capture session changed")
                    }
                }
            } catch (_: Exception) {
                discard(saved)
                activity.runOnUiThread {
                    selection = null
                    request.reply.failure("io", "Could not import the selected files")
                }
            } finally {
                captured?.first?.delete()
            }
        }
        return true
    }

    fun dispose() {
        output?.let { (file, uri) ->
            activity.revokeUriPermission(uri, DeviceIntents.CAPTURE_GRANT)
            file.delete()
        }
        output = null
    }

    private fun refuse(code: String, message: String) {
        val old = selection
        selection = null
        dispose()
        old?.reply?.failure(code, message)
    }

    private fun discard(entries: List<DeviceFile>) = entries.forEach { runCatching { files.delete(it.id) } }

    private fun requireGrant(uri: Uri) {
        if (uri.scheme != "content" || activity.checkUriPermission(
                uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION,
            ) != PackageManager.PERMISSION_GRANTED
        ) throw IOException("No read grant for selected content")
    }

    private fun copy(
        uri: Uri, types: List<String>, saved: MutableList<DeviceFile>, request: Selection,
        path: String? = null, name: String? = null,
    ) {
        requireGrant(uri)
        val mime = DevicePolicy.mimeType(resolver.getType(uri))
        if (!DevicePolicy.accepts(mime, types)) return
        val modified = if (DocumentsContract.isDocumentUri(activity, uri)) {
            runCatching {
                resolver.query(uri, arrayOf(Document.COLUMN_LAST_MODIFIED), null, null, null)?.use {
                    if (it.moveToFirst() && !it.isNull(0)) it.getLong(0).takeIf { time -> time > 0 } else null
                }
            }.getOrNull()
        } else null
        val display = name ?: resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        }
        resolver.openInputStream(uri)?.use {
            saved.add(files.store(it, DevicePolicy.fileName(display, "file"), mime, modified, path, request.grant) { request.reply.active })
        } ?: throw IOException("Cannot open selected content")
    }

    private inner class Tree(
        private val uri: Uri,
        private val request: Selection,
        private val saved: MutableList<DeviceFile>,
    ) {
        private val visited = mutableSetOf<String>()
        private var count = 0

        fun walk(id: String = DocumentsContract.getTreeDocumentId(uri), prefix: String = "", depth: Int = 0) {
            if (depth > DevicePolicy.MAX_DEPTH || !visited.add(id)) throw IOException("Folder traversal limit")
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(uri, id)
            val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
            resolver.query(children, columns, null, null, null)?.use { cursor ->
                while (cursor.moveToNext()) {
                    if (++count > DevicePolicy.MAX_ENTRIES || !request.reply.active) throw IOException("Folder import limit")
                    val child = cursor.getString(0) ?: throw IOException("Missing document ID")
                    val name = DevicePolicy.fileName(cursor.getString(1), "")
                    if (name.isEmpty()) continue
                    val path = DevicePolicy.relativePath(prefix + name) ?: continue
                    if (cursor.getString(2) == Document.MIME_TYPE_DIR) {
                        if (request.recursive) walk(child, "$path/", depth + 1)
                    } else {
                        val document = DocumentsContract.buildDocumentUriUsingTree(uri, child)
                        copy(document, request.types, saved, request, path, name)
                    }
                }
            } ?: throw IOException("Cannot list selected folder")
        }
    }

    private data class Selection(
        val method: String, val reply: DeviceReply, val types: List<String>, val recursive: Boolean, val grant: FileGrant,
    )

    companion object {
        private val IO = Executors.newSingleThreadExecutor()
        private const val CAMERA_PERMISSION = 601
        private const val PICK_RESULT = 602
    }
}
