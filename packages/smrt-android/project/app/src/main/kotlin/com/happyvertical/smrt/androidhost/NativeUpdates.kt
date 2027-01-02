package com.happyvertical.smrt.androidhost

import android.app.Activity
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class SmrtUpdateFileProvider : FileProvider()

internal class NativeUpdates(private val activity: Activity) {
    private data class Update(
        val build: Long,
        val name: String,
        val url: String,
        val sha256: ByteArray,
        val signer: String?,
        val size: Long,
    )

    fun call(method: String, params: JSONObject, reply: DeviceReply) {
        if (params.length() != 0) {
            reply.failure("invalid_request", "This update operation takes no arguments.")
            return
        }
        if (method !in setOf("updates.check", "updates.install")) {
            reply.failure("unknown_method", "Unknown update operation.")
            return
        }
        if (!busy.compareAndSet(false, true)) {
            reply.failure("busy", "An update operation is already running.")
            return
        }
        executor.execute {
            try {
                val config = NativeSessionConfig.read(activity).optJSONObject("updates")
                if (config == null) {
                    busy.set(false)
                    reply.failure("unavailable", "Updates are not configured.")
                    return@execute
                }
                val current = installed()
                val update = candidate(config, current)
                if (method == "updates.check" || update == null) {
                    busy.set(false)
                    reply.success(JSONObject().put("status", if (update == null) "current" else "available")
                        .put("build", update?.build ?: current.build)
                        .putOpt("versionName", update?.name))
                } else if (!activity.packageManager.canRequestPackageInstalls()) {
                    onMain(reply) {
                        activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:${activity.packageName}")))
                        "permissionRequired"
                    }
                } else {
                    val apk = download(update, current)
                    onMain(reply, apk) {
                        open(apk)
                        "installerOpened"
                    }
                }
            } catch (_: Exception) {
                busy.set(false)
                reply.failure("update_failed", "The verified update could not be prepared.")
            }
        }
    }

    private fun onMain(reply: DeviceReply, apk: File? = null, action: () -> String) {
        activity.runOnUiThread {
            try {
                check(reply.active && !activity.isFinishing && !activity.isDestroyed)
                reply.success(JSONObject().put("status", action()))
            } catch (_: Exception) {
                apk?.delete()
                reply.failure("update_failed", "The system installer could not be opened.")
            } finally {
                busy.set(false)
            }
        }
    }

    private fun candidate(config: JSONObject, installed: UpdatePolicy.App): Update? {
        val manifest = config.getString("manifestUrl")
        val connection = connectNativeHttps(manifest)
        val data = try {
            readNativeJson(connection)
        } finally {
            connection.disconnect()
        }
        check(data.getString("appId") == installed.id)
        val build = data.strictLong("build")
        check(build in 1..2_100_000_000)
        if (build <= installed.build) return null
        val url = UpdatePolicy.apkUrl(URI(manifest), config.getString("apkPathPrefix"), data.getString("url"))
            ?: error("Unapproved APK URL")
        val sha = UpdatePolicy.checksum(data.getString("sha256")) ?: error("Invalid digest")
        val size = data.strictLong("sizeBytes")
        check(size in 1..UpdatePolicy.MAX_BYTES)
        val signer = if (data.has("signerSha256")) data.getString("signerSha256") else null
        check(signer == null || (UpdatePolicy.checksum(signer) != null && signer.lowercase() in installed.signers))
        val name = data.getString("versionName")
        check(name.length in 1..100)
        return Update(build, name, url, sha, signer, size)
    }

    private fun download(update: Update, installed: UpdatePolicy.App): File {
        val dir = File(activity.cacheDir, UpdatePolicy.CACHE)
        check(dir.isDirectory || dir.mkdirs())
        val stage = File(activity.cacheDir, "smrt-update-staging")
        check(stage.isDirectory || stage.mkdirs())
        val expired = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
        stage.listFiles()?.filter { it.extension == "apk" && it.lastModified() < expired }?.forEach(File::delete)
        val part = File.createTempFile("download-", ".apk", stage)
        val apk = File(dir, "${UUID.randomUUID()}.apk")
        val deadline = SystemClock.elapsedRealtime() + UpdatePolicy.DEADLINE_MS
        val connection = connectNativeHttps(update.url)
        try {
            connection.setRequestProperty("Accept", UpdatePolicy.APK_MIME)
            check(connection.responseCode == 200 && connection.contentLengthLong <= update.size)
            val digest = MessageDigest.getInstance("SHA-256")
            var total = 0L
            connection.inputStream.use { input ->
                FileOutputStream(part).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        check(total <= update.size && SystemClock.elapsedRealtime() <= deadline)
                        digest.update(buffer, 0, count)
                        output.write(buffer, 0, count)
                    }
                    output.fd.sync()
                }
            }
            check(total == update.size && UpdatePolicy.verifiedDigest(update.sha256, digest.digest()))
            val parsed = activity.packageManager.getPackageArchiveInfo(part.absolutePath, SIGNING_FLAGS)
                ?: error("Unreadable APK")
            check(UpdatePolicy.accepts(installed, app(parsed), update.build, update.signer))
            check(part.renameTo(apk))
            // Leave recent archives available to an installer already reading them.
            dir.listFiles()?.filter { it.extension == "apk" && it.lastModified() < expired }
                ?.forEach(File::delete)
            return apk
        } finally {
            connection.disconnect()
            part.delete()
        }
    }

    @Suppress("DEPRECATION") // Some supported Android versions supply archive certs via GET_SIGNATURES.
    private fun app(info: PackageInfo): UpdatePolicy.App {
        val signers = info.signingInfo?.apkContentsSigners ?: info.signatures
        val digests = signers.orEmpty().map { signer ->
            MessageDigest.getInstance("SHA-256").digest(signer.toByteArray())
                .joinToString("") { "%02x".format(it) }
        }.toSet()
        return UpdatePolicy.App(info.packageName, info.longVersionCode, digests)
    }

    @Suppress("DEPRECATION")
    private fun installed() = app(activity.packageManager.getPackageInfo(activity.packageName, SIGNING_FLAGS))

    @Suppress("DEPRECATION")
    private fun open(apk: File) {
        val content = FileProvider.getUriForFile(activity, "${activity.packageName}.updates", apk)
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(content, UpdatePolicy.APK_MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val manager = activity.packageManager
        val preferred = manager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
            .firstOrNull { isSystem(it) && it.activityInfo.packageName in INSTALLERS }
        val handler = preferred ?: manager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
            ?.takeIf(::isSystem) ?: error("No system installer")
        activity.startActivity(intent.setClassName(handler.activityInfo.packageName, handler.activityInfo.name))
    }

    private fun isSystem(handler: android.content.pm.ResolveInfo) =
        handler.activityInfo.applicationInfo.flags and ApplicationInfo.FLAG_SYSTEM != 0

    companion object {
        private val INSTALLERS = setOf(
            "com.android.packageinstaller", "com.google.android.packageinstaller",
            "com.google.android.permissioncontroller",
        )

        @Suppress("DEPRECATION")
        private const val SIGNING_FLAGS = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
        private val executor = Executors.newSingleThreadExecutor()
        private val busy = AtomicBoolean()
    }
}
