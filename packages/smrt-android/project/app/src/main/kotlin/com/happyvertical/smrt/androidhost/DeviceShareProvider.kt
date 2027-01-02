package com.happyvertical.smrt.androidhost

import android.content.ContentProvider
import android.content.ContentValues
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.provider.OpenableColumns.DISPLAY_NAME
import android.provider.OpenableColumns.SIZE
import java.io.FileNotFoundException

/** Non-exported. Android checks the receiving app's temporary URI grant before opening. */
class DeviceShareProvider : ContentProvider() {
    private val files by lazy { DeviceFileStore(checkNotNull(context)) }
    override fun onCreate() = true

    private fun <T> read(uri: Uri, mode: String = "r", action: (DeviceFile, FileGrant) -> T?): T? {
        val token = DeviceShares.readToken(context?.packageName ?: return null, uri.toString(), mode) ?: return null
        return runCatching { DeviceShares.read(token, files, SystemClock.elapsedRealtime(), action) }.getOrNull()
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        return read(uri, mode) { file, owner ->
            files.open(file.id, owner)?.use { ParcelFileDescriptor.dup(it.fd) }
        } ?: throw FileNotFoundException()
    }

    override fun getType(uri: Uri) = read(uri) { file, _ -> file.mimeType }

    override fun query(
        uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, order: String?,
    ) = read(uri) { file, _ ->
        val columns = (projection ?: arrayOf(DISPLAY_NAME, SIZE)).filter { it == DISPLAY_NAME || it == SIZE }
        MatrixCursor(columns.toTypedArray(), 1).apply {
            addRow(columns.map { if (it == DISPLAY_NAME) file.name else file.size })
        }
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri = throw UnsupportedOperationException()
    override fun delete(uri: Uri, selection: String?, args: Array<out String>?): Int = throw UnsupportedOperationException()
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?): Int =
        throw UnsupportedOperationException()
}
