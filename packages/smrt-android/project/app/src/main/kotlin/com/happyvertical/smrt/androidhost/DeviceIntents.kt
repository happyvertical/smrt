package com.happyvertical.smrt.androidhost

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore

internal object DeviceIntents {
    const val CAPTURE_GRANT = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

    fun capture(target: Uri, video: Boolean) =
        Intent(if (video) MediaStore.ACTION_VIDEO_CAPTURE else MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, target)
            .addFlags(CAPTURE_GRANT)
            .apply { clipData = ClipData.newRawUri(null, target) }

    fun documents(types: List<String>, multiple: Boolean) = Intent(Intent.ACTION_OPEN_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType(types.singleOrNull() ?: "*/*")
        .apply { if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray()) }
        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
}
