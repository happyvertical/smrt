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

/** Immutable app-private handles. Publish metadata and bytes in one rename. */
internal class DeviceFileStore internal constructor(private val root: File) {
    constructor(context: Context) : this(privateRoot(context))

    init {
        val stale = System.currentTimeMillis() - 24L * 60 * 60 * 1000
        root.listFiles()?.filter { it.name.startsWith('.') && it.lastModified() < stale }
            ?.forEach(::removeEntry)
    }

    fun store(
        input: InputStream,
        name: String,
        mimeType: String,
        lastModified: Long?,
        relativePath: String? = null,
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

    fun metadata(id: String): DeviceFile? {
        val dir = directory(id) ?: return null
        return try {
            val meta = File(dir, METADATA)
            if (!Files.isRegularFile(meta.toPath(), NOFOLLOW_LINKS)) return null
            val properties = Properties().apply { FileInputStream(meta).use(::load) }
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

    fun open(id: String): InputStream? {
        val dir = directory(id) ?: return null
        val file = File(dir, BYTES)
        if (!Files.isRegularFile(file.toPath(), NOFOLLOW_LINKS)) return null
        return try { FileInputStream(file) } catch (_: IOException) { null }
    }

    fun delete(id: String): Boolean {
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
