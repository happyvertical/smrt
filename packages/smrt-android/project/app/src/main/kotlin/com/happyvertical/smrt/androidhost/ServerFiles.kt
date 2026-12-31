package com.happyvertical.smrt.androidhost

import android.content.Context
import android.os.Process
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.zip.ZipInputStream
import org.json.JSONObject

/** What `assets/server.json` says about the packaged server. */
internal class ServerDescription(json: JSONObject) {
    val id: String = json.getString("id")
    val bytes: Long = json.getLong("bytes")
    val entry: String = json.getString("entry")
    val workingDirectory: String = json.getString("workingDirectory")
    val healthRoute: String = json.getString("healthRoute")
    val ownerClaimRoute: String = json.getString("ownerClaimRoute")
    val dataDirectory: String = json.getString("dataDirectory")
    val env: Map<String, String> = json.getJSONObject("env").let { env ->
        env.keys().asSequence().associateWith(env::getString)
    }

    companion object {
        fun read(context: Context) = ServerDescription(
            JSONObject(context.assets.open("server.json").bufferedReader().use { it.readText() }),
        )
    }
}

internal class NoSpaceException : IOException("Not enough free space")

/**
 * The app's private files.
 *
 * `<data dir>/smrt` is the custody boundary SMRT is told about. It is created
 * here because Android makes its own subdirectories group-writable. The path
 * must be canonical: `/data/user/0` is a link on some phones.
 */
internal class ServerFiles(context: Context) {
    val root = directory(File(context.dataDir.canonicalFile, "smrt"))
    val data = directory(File(root, "data"))
    val state = directory(File(root, "state"))
    val temporary = directory(File(root, "tmp"))
    private val run = directory(File(root, "run"))
    private val servers = directory(File(root, "server"))
    val log = File(run, "server.log")
    val ready = File(run, "ready")
    val lastPort = File(run, "port")
    private val assets = context.assets

    fun isUnpacked(server: ServerDescription) = File(servers, server.id).isDirectory

    /** The unpacked server, unpacking it first if this version is new. */
    fun unpack(server: ServerDescription): File {
        val target = File(servers, server.id)
        if (target.isDirectory) return target
        val partial = File(servers, "${server.id}.partial")
        delete(partial)
        // Room for the files themselves plus filesystem overhead and data.
        if (servers.usableSpace < server.bytes * 3 / 2) throw NoSpaceException()
        directory(partial)
        val prefix = partial.path + File.separator
        val buffer = ByteArray(1 shl 16)
        val made = HashSet<File>()
        ZipInputStream(assets.open("server.zip").buffered(1 shl 20)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                val file = File(partial, entry.name)
                if (entry.isDirectory || !file.canonicalPath.startsWith(prefix)) {
                    throw IOException("Unexpected entry ${entry.name}")
                }
                file.parentFile?.let { if (made.add(it)) it.mkdirs() }
                FileOutputStream(file).use { out ->
                    while (true) {
                        val count = zip.read(buffer)
                        if (count < 0) break
                        out.write(buffer, 0, count)
                    }
                }
            }
        }
        if (!Native.syncFilesystem(partial.path)) throw IOException("Could not flush the server")
        if (!partial.renameTo(target)) throw IOException("Could not install the server")
        return target
    }

    /** Remove other versions. Call it once this one works. */
    fun removeOtherVersions(server: ServerDescription) {
        servers.listFiles()?.filter { it.name != server.id }?.forEach(::delete)
    }

    /** `deleteRecursively` follows links; nothing here should have any. */
    private fun delete(file: File) {
        if (file.canonicalPath != file.path) throw IOException("Unexpected link ${file.path}")
        if (file.exists() && !file.deleteRecursively()) throw IOException("Could not remove ${file.path}")
    }

    private fun directory(file: File): File {
        val privateMode = "700".toInt(8)
        if (!file.exists()) Os.mkdir(file.path, privateMode)
        val status = Os.lstat(file.path)
        if (!OsConstants.S_ISDIR(status.st_mode) || status.st_uid != Process.myUid() ||
            (status.st_mode and "777".toInt(8)) != privateMode
        ) throw IOException("Expected a private directory: ${file.name}")
        return file
    }
}
