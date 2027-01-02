package com.happyvertical.smrt.androidhost

import android.content.Context
import android.os.Process
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardOpenOption.READ
import java.security.MessageDigest
import java.util.Properties
import java.util.UUID
import org.json.JSONObject

internal data class DeviceFile(
    val id: String,
    val name: String,
    val mimeType: String,
    val size: Long,
    val lastModified: Long?,
    val relativePath: String? = null,
) {
    fun json() = JSONObject().apply {
        put("id", id)
        put("name", name)
        put("mimeType", mimeType)
        put("size", size)
        put("lastModified", lastModified ?: JSONObject.NULL)
        relativePath?.let { put("relativePath", it) }
    }
}

/** The token endpoint supplies a stable account/tenant owner. A browser cookie supplies none. */
internal data class FileGrant(val destination: String = "", val owner: String? = null) {
    val key get() = if (destination.isEmpty()) "" else "$destination:${owner.orEmpty()}"

    companion object {
        private fun canonical(value: Any?): Any? = when (value) {
            is Map<*, *> -> value.entries.associate { (key, item) -> key as String to canonical(item) }.toSortedMap()
            is List<*> -> value.map(::canonical)
            else -> value
        }

        /** Stable through a rebuild, reordered JSON or an app version change. */
        fun destination(site: String, auth: String?, uploads: JSONObject?): String {
            val protocol = uploads?.let { canonical(UploadJson.parseObject(it.toString())) }
            val descriptor = UploadJson.write(listOf(site, auth, protocol))
            return UploadEngine.hex(MessageDigest.getInstance("SHA-256").digest(descriptor.toByteArray()))
        }

        fun reader(context: Context): () -> FileGrant {
            if (!BuildConfig.SMRT_CLIENT) return { FileGrant() }
            val auth = AuthSettings.read(context)
            val uploads = UploadRuntime.config(context)
            val digest = destination(BuildConfig.SMRT_CLIENT_SITE, auth?.descriptor, uploads)
            val session = auth?.let { AndroidSessionStore(context) }
            return { FileGrant(digest, session?.fileOwner()) }
        }
    }
}

/** Immutable app-private handles. Publish metadata and bytes in one rename. */
internal class DeviceFileStore internal constructor(
    private val root: File,
    val grant: () -> FileGrant = { FileGrant() },
) {
    constructor(context: Context) : this(privateRoot(context), FileGrant.reader(context))

    init {
        val stale = System.currentTimeMillis() - 24L * 60 * 60 * 1000
        root.listFiles()?.filter { it.name.startsWith('.') && it.lastModified() < stale }
            ?.forEach(::removeEntry)
    }

    fun current(expected: FileGrant): Boolean = runCatching { grant() == expected }.getOrDefault(false)

    fun store(
        input: InputStream,
        name: String,
        mimeType: String,
        lastModified: Long?,
        relativePath: String? = null,
        expected: FileGrant = grant(),
        keepCopying: () -> Boolean = { true },
    ): DeviceFile {
        val id = UUID.randomUUID().toString()
        val partial = Files.createTempDirectory(root.toPath(), ".incoming-").toFile()
        try {
            var size = 0L
            FileOutputStream(File(partial, BYTES)).use { out ->
                val buffer = ByteArray(DevicePolicy.BUFFER_BYTES)
                while (true) {
                    if (!keepCopying()) throw IOException("Device file copy cancelled")
                    val count = input.read(buffer)
                    if (count < 0) break
                    size += count
                    if (size > DevicePolicy.MAX_FILE_BYTES) throw IOException("Device file exceeds the size limit")
                    out.write(buffer, 0, count)
                }
                out.fd.sync()
            }
            val entry = DeviceFile(
                id, DevicePolicy.fileName(name, "file"), DevicePolicy.mimeType(mimeType), size,
                lastModified?.takeIf { it >= 0 },
                relativePath?.let { requireNotNull(DevicePolicy.relativePath(it)) },
            )
            FileOutputStream(File(partial, METADATA)).use { out ->
                Properties().apply {
                    setProperty("grant", expected.key)
                    setProperty("name", entry.name)
                    setProperty("mimeType", entry.mimeType)
                    setProperty("size", size.toString())
                    entry.lastModified?.let { setProperty("lastModified", it.toString()) }
                    entry.relativePath?.let { setProperty("relativePath", it) }
                }.store(out, null)
                out.fd.sync()
            }
            sync(partial)
            val target = File(root, id)
            if (!keepCopying() || expected != grant()) throw IOException("Inactive capture")
            Files.move(partial.toPath(), target.toPath(), ATOMIC_MOVE)
            try {
                sync(root)
            } catch (error: IOException) {
                removeEntry(target)
                throw error
            }
            return entry
        } finally {
            removeEntry(partial)
        }
    }

    private fun properties(dir: File): Properties? {
        val meta = File(dir, METADATA)
        if (!Files.isRegularFile(meta.toPath(), NOFOLLOW_LINKS)) return null
        return Properties().apply { FileInputStream(meta).use(::load) }
    }

    fun metadata(id: String, expected: FileGrant = grant()): DeviceFile? {
        val dir = directory(id) ?: return null
        return try {
            val properties = properties(dir) ?: return null
            if (properties.getProperty("grant", "") != expected.key || grant() != expected) return null
            val size = properties.getProperty("size")?.toLongOrNull() ?: return null
            val file = File(dir, BYTES)
            if (!Files.isRegularFile(file.toPath(), NOFOLLOW_LINKS) || size < 0L || file.length() != size) return null
            DeviceFile(
                id, properties.getProperty("name") ?: return null, properties.getProperty("mimeType") ?: return null, size,
                properties.getProperty("lastModified")?.toLongOrNull(),
                properties.getProperty("relativePath"),
            )
        } catch (_: IOException) {
            null
        }
    }

    /** Only a native confirmation can attach an unbound draft. Never adopt an existing owner's file. */
    fun pendingName(id: String, target: FileGrant): String? {
        if (target.owner == null || target.destination.isEmpty() || target != grant()) return null
        val metadata = directory(id)?.let(::properties) ?: return null
        val existing = metadata.getProperty("grant", "")
        // Earlier APKs stored only device-local handles, with no signed-in owner.
        if (existing.isNotEmpty() && existing != target.copy(owner = null).key) return null
        return metadata.getProperty("name")
    }

    /** The caller verified this capture belonged to the owner's standalone queue. */
    fun recoverQueued(id: String, target: FileGrant, size: Long): Boolean = synchronized(ownershipLock) {
        val dir = directory(id) ?: return false
        val record = properties(dir) ?: return false
        val bytes = File(dir, BYTES)
        if (size <= 0 || record.getProperty("size")?.toLongOrNull() != size ||
            !Files.isRegularFile(bytes.toPath(), NOFOLLOW_LINKS) || bytes.length() != size || !current(target)
        ) return false
        val existing = record.getProperty("grant", "")
        if (existing == target.key) return true // Interrupted after the metadata rename.
        // A guest file created by the packaged client still needs its own confirmation.
        existing.isEmpty() && attach(id, target)
    }

    fun attach(id: String, target: FileGrant): Boolean = synchronized(ownershipLock) {
        if (pendingName(id, target) == null) return false
        val dir = directory(id) ?: return false
        val metadata = properties(dir) ?: return false
        metadata.setProperty("grant", target.key)
        val change = Files.createTempFile(dir.toPath(), ".attach-", null).toFile()
        try {
            FileOutputStream(change).use { metadata.store(it, null); it.fd.sync() }
            if (target != grant()) return false
            Files.move(change.toPath(), File(dir, METADATA).toPath(), ATOMIC_MOVE)
            sync(dir)
            true
        } finally {
            change.delete()
        }
    }

    fun open(id: String, expected: FileGrant? = null): FileInputStream? {
        if (runCatching { metadata(id, expected ?: grant()) }.getOrNull() == null) return null
        val dir = directory(id) ?: return null
        val file = File(dir, BYTES)
        if (!Files.isRegularFile(file.toPath(), NOFOLLOW_LINKS)) return null
        return try { FileInputStream(file) } catch (_: IOException) { null }
    }

    fun delete(id: String, expected: FileGrant = grant()): Boolean = synchronized(ownershipLock) {
        if (metadata(id, expected) == null) return false
        val dir = directory(id) ?: return false
        val trash = File(root, ".deleted-" + UUID.randomUUID())
        try {
            Files.move(dir.toPath(), trash.toPath(), ATOMIC_MOVE)
        } catch (_: java.nio.file.NoSuchFileException) {
            return false
        }
        sync(root)
        removeEntry(trash)
        return true
    }

    private fun directory(id: String): File? =
        if (DevicePolicy.validId(id)) File(root, id).takeIf { Files.isDirectory(it.toPath(), NOFOLLOW_LINKS) } else null

    private fun removeEntry(file: File) {
        if (!Files.isDirectory(file.toPath(), NOFOLLOW_LINKS)) return
        File(file, BYTES).delete()
        File(file, METADATA).delete()
        file.delete()
    }

    private fun sync(directory: File) = FileChannel.open(directory.toPath(), READ).use { it.force(true) }

    private companion object {
        val ownershipLock = Any()
        const val BYTES = "bytes"
        const val METADATA = "metadata"

        fun privateRoot(context: Context): File {
            val root = File(context.dataDir.canonicalFile, "smrt-media")
            val mode = "700".toInt(8)
            try {
                Os.mkdir(root.path, mode)
            } catch (error: ErrnoException) {
                if (error.errno != OsConstants.EEXIST) throw error
            }
            val stat = Os.lstat(root.path)
            if (!OsConstants.S_ISDIR(stat.st_mode) || stat.st_uid != Process.myUid() ||
                (stat.st_mode and "7777".toInt(8)) != mode
            ) throw IOException("Device files require an app-private directory")
            return root
        }
    }
}
