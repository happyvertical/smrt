package com.happyvertical.smrt.androidhost

import android.content.Context
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import org.json.JSONObject

internal class UploadBinding(
    val store: UploadStore,
    val runner: UploadRunner,
    val protocol: Map<String, Any>,
    private val isActive: () -> Boolean,
) {
    fun active(): Boolean = isActive()
}

/** One worker/store for the active native identity and packaged product policy. */
internal object UploadRuntime {
    private const val MAX_CONFIG_BYTES = 24 * 1024
    private var currentKey: String? = null
    private var current: UploadBinding? = null

    fun config(context: Context): JSONObject? = runCatching {
        context.assets.open("uploads.json").use { file ->
            val config = ByteArrayOutputStream()
            val buffer = ByteArray(4096)
            while (true) {
                val size = file.read(buffer)
                if (size < 0) break
                require(config.size() + size <= MAX_CONFIG_BYTES)
                config.write(buffer, 0, size)
            }
            JSONObject(config.toString(Charsets.UTF_8.name()))
        }
    }.getOrNull()

    @JvmStatic
    fun fromAssets(context: Context): UploadBinding? = runCatching {
        val config = config(context) ?: return null
        binding(context, DeviceFileStore(context), config)
    }.getOrNull()

    @Synchronized
    fun binding(context: Context, files: DeviceFileStore, config: JSONObject): UploadBinding? {
        val app = context.applicationContext
        val protocol = UploadJson.parseObject(config.toString())
        val scope = UploadJson.string(protocol["scope"]) ?: return null
        val origin = UploadPolicy.validateProtocol(protocol, false)
        val session = AndroidSessionStore(app)
        val identity = session.uploadIdentity(scope, origin) ?: return null
        val key = UploadEngine.hex(MessageDigest.getInstance("SHA-256")
            .digest("$identity\n${UploadJson.write(protocol)}".toByteArray()))
        if (currentKey == key) return current

        val store = UploadStore(File(app.filesDir, "${UploadPolicy.UPLOADS_DIR_NAME}/$key"))
        val source = object : UploadSource {
            override fun metadata(id: String): UploadSource.Metadata? =
                files.metadata(id)?.let { UploadSource.Metadata(it.size, it.lastModified) }

            override fun open(id: String): InputStream? = files.open(id)
        }
        val sessionMatches = { session.uploadIdentity(scope, origin) == identity }
        val runner = UploadRunner(store, source, false, object : UploadRunner.Host {
            override fun active(): Boolean = sessionMatches()
            override fun token(): String? = session.accessToken(scope, origin, identity)
            override fun changed(record: Map<String, Any>) = SmrtUploads.changed(record)
        })
        // Never hold the runtime lock across a socket disconnect.
        current = UploadBinding(store, runner, protocol, sessionMatches)
        currentKey = key
        return current
    }
}
