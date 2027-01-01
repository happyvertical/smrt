package com.happyvertical.smrt.androidhost

import android.content.Context
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.security.MessageDigest
import org.json.JSONObject

internal class UploadBinding(
    val dispatchKey: String,
    val store: UploadStore,
    val runner: UploadRunner,
    val protocol: Map<String, Any>,
    private val isActive: () -> Boolean,
    val authorized: () -> Boolean,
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

    fun queueKey(identity: String, policy: String): String = UploadEngine.hex(
        MessageDigest.getInstance("SHA-256").digest("$identity\n$policy".toByteArray()),
    )

    /**
     * A pre-client queue already bound its captures to a native owner and exact protocol.
     * Only a current, authorized document can initiate recovery, never an OS retry.
     * Reserve the entire old directory for this destination atomically before touching
     * file grants. Restarting midway can then finish only at the same destination.
     */
    @Synchronized
    fun recoverStandalone(
        root: File, files: DeviceFileStore, target: FileGrant, protocol: Map<String, Any>, authorized: () -> Boolean,
    ) {
        val identity = target.owner ?: return
        if (target.destination.isEmpty() || !files.current(target) || !authorized()) return
        val legacy = File(root, queueKey(identity, UploadJson.write(protocol)))
        val active = File(root, queueKey(identity, target.destination))
        val pending = File(active, ".standalone")
        if (Files.isDirectory(legacy.toPath(), NOFOLLOW_LINKS) && !Files.exists(pending.toPath(), NOFOLLOW_LINKS)) {
            Files.createDirectories(active.toPath())
            if (!Files.isDirectory(active.toPath(), NOFOLLOW_LINKS)) throw IOException("Invalid upload queue")
            Files.move(legacy.toPath(), pending.toPath(), ATOMIC_MOVE)
        }
        if (!Files.isDirectory(pending.toPath(), NOFOLLOW_LINKS)) return
        val store = UploadStore(pending)
        for (source in pending.listFiles() ?: throw IOException("Cannot read prior queue")) {
            if (!source.name.endsWith(".json") || !Files.isRegularFile(source.toPath(), NOFOLLOW_LINKS)) continue
            val id = source.name.removeSuffix(".json")
            val destination = File(active, source.name)
            if (!UploadPolicy.isValidCaptureId(id) || Files.exists(destination.toPath(), NOFOLLOW_LINKS)) continue
            val record = store.read(id) ?: continue
            if (record["id"] != id || record["protocol"] != protocol) continue
            val fileId = record["fileId"] as? String ?: continue
            if (!DevicePolicy.validId(fileId)) continue
            if (!files.current(target) || !authorized()) return
            val state = record["state"] as? String ?: continue
            if (!UploadPolicy.isUnfinished(state) && !UploadPolicy.isFinal(state) &&
                state != UploadPolicy.STATE_NEEDS_SIGN_IN) continue
            if (state != UploadPolicy.STATE_DONE && state != UploadPolicy.STATE_CANCELLED) {
                if (!files.recoverQueued(fileId, target, UploadJson.whole(record["sizeBytes"], -1))) continue
            }
            // Preserve the original upload id, progress bitmap, state and idempotency key byte for byte.
            Files.move(source.toPath(), destination.toPath(), ATOMIC_MOVE)
        }
        pending.delete() // Only succeeds when empty. Never erase a conflicting or unreadable capture.
    }

    /** An OS retry may outlive a logout or an in-place upgrade. Never start the next owner's queue. */
    fun dispatchKey(queue: String, epoch: String): String = UploadEngine.hex(
        MessageDigest.getInstance("SHA-256").digest("$queue\n$epoch".toByteArray()),
    )

    @JvmStatic
    fun fromAssets(context: Context, scheduled: String?): UploadBinding? = runCatching {
        val config = config(context) ?: return null
        binding(context, DeviceFileStore(context), config)?.takeIf { it.dispatchKey == scheduled }
    }.getOrNull()

    @Synchronized
    fun binding(context: Context, files: DeviceFileStore, config: JSONObject): UploadBinding? {
        val app = context.applicationContext
        val protocol = UploadJson.parseObject(config.toString())
        val scope = UploadJson.string(protocol["scope"]) ?: return null
        val origin = UploadPolicy.validateProtocol(protocol, false)
        val session = AndroidSessionStore(app)
        val grant = session.uploadGrant(scope, origin) ?: return null
        val identity = grant.identity
        val policy = if (BuildConfig.SMRT_CLIENT) files.grant().destination else UploadJson.write(protocol)
        val key = queueKey(identity, policy)
        val dispatch = dispatchKey(key, grant.epoch)
        if (currentKey == dispatch) return current

        val store = UploadStore(File(app.filesDir, "${UploadPolicy.UPLOADS_DIR_NAME}/$key"))
        val source = object : UploadSource {
            override fun metadata(id: String): UploadSource.Metadata? =
                files.metadata(id)?.let { UploadSource.Metadata(it.size, it.lastModified) }

            override fun open(id: String): InputStream? = files.open(id)
        }
        val sessionMatches = { session.uploadGrant(scope, origin) == grant }
        val liveToken = { session.accessToken(scope, origin, identity, grant.epoch) }
        val runner = UploadRunner(store, source, false, object : UploadRunner.Host {
            override fun active(): Boolean = sessionMatches()
            override fun token(): String? = liveToken()
            override fun changed(record: Map<String, Any>) = SmrtUploads.changed(record)
        })
        // Never hold the runtime lock across a socket disconnect.
        current = UploadBinding(dispatch, store, runner, protocol, sessionMatches) { liveToken() != null }
        currentKey = dispatch
        return current
    }
}
