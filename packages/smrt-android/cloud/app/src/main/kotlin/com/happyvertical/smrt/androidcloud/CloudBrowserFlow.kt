package com.happyvertical.smrt.androidcloud

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

internal fun File.saveAtomically(contents: String) {
    val temporary = File(parentFile, "${name}.tmp")
    try {
        FileOutputStream(temporary).use {
            it.write(contents.toByteArray())
            it.fd.sync()
        }
        Files.move(temporary.toPath(), toPath(), StandardCopyOption.ATOMIC_MOVE)
    } finally {
        temporary.delete()
    }
}

internal data class BrowserReturn(
    val configuration: String,
    val issuedAt: Long,
    val handoffAt: Long,
    val stateDigest: String,
)

internal interface BrowserReturnStore {
    fun read(): BrowserReturn?
    fun save(record: BrowserReturn)
    fun revoke()
}

/** The activity supplies a file in Android's private, excluded-from-backup directory. */
internal class FileBrowserReturnStore(private val file: File) : BrowserReturnStore {
    override fun read(): BrowserReturn? {
        if (Files.notExists(file.toPath())) return null
        val parts = file.readLines()
        require(parts.size == 4)
        return BrowserReturn(parts[0], parts[1].toLong(), parts[2].toLong(), parts[3])
    }

    override fun save(record: BrowserReturn) {
        val contents = with(record) { listOf(configuration, issuedAt, handoffAt, stateDigest).joinToString("\n") }
        file.saveAtomically(contents)
    }

    override fun revoke() {
        try {
            Files.deleteIfExists(file.toPath())
        } catch (_: IOException) {
            // If removal fails, durably truncate the record before admitting a return.
            FileOutputStream(file).use { it.fd.sync() }
        }
    }
}

internal enum class CloudStatus { IDLE, STARTING, AWAITING_RETURN, FINISHING, RESTART_REQUIRED, STORAGE_UNAVAILABLE }

/** Only the browser handoff can be recovered. Never persist return URLs, codes or raw state. */
internal class CloudBrowserFlow(
    private val config: CloudBrowserConfiguration,
    private val store: BrowserReturnStore,
    now: Long,
) {
    var status = CloudStatus.IDLE
        private set
    private var pending: BrowserReturn? = null
    private var started = 0L
    val deadline get() = started + config.lifetimeMillis

    init {
        try {
            store.read()?.let {
                pending = it
                started = it.issuedAt
                status = CloudStatus.AWAITING_RETURN
                if (it.configuration != config.fingerprint || it.handoffAt < started) cancel()
                else refresh(now)
            }
        } catch (_: Exception) {
            status = CloudStatus.STORAGE_UNAVAILABLE
        }
    }

    fun start(now: Long): Boolean {
        refresh(now)
        if (active() || !disarm(CloudStatus.STARTING)) return false
        started = now
        return true
    }

    fun prepareHandoff(url: String, now: Long): Boolean {
        refresh(now)
        if (status != CloudStatus.STARTING) return false
        val state = config.authorizationState(url) ?: return false
        val record = BrowserReturn(config.fingerprint, started, now, digest(state))
        try {
            store.save(record)
        } catch (_: Exception) {
            disarm(CloudStatus.STORAGE_UNAVAILABLE)
            return false
        }
        pending = record
        status = CloudStatus.AWAITING_RETURN
        return true
    }

    fun accept(url: String, now: Long): Boolean {
        refresh(now)
        val record = pending ?: return false
        val payload = config.callbackPayload(url) ?: return false
        if (digest(payload.state) != record.stateDigest) return false
        // A superseded owner must not replay a consumed return or revoke a newer attempt.
        try {
            if (store.read() != record) {
                pending = null
                status = CloudStatus.RESTART_REQUIRED
                return false
            }
        } catch (_: Exception) {
            disarm(CloudStatus.STORAGE_UNAVAILABLE)
            return false
        }
        if (payload.isError) {
            cancel()
            return false
        }
        // Consume before navigation, even if the activity dies during the request.
        return disarm(CloudStatus.FINISHING)
    }

    fun refresh(now: Long) {
        if (active() && now !in (pending?.handoffAt ?: started) until deadline) cancel()
    }

    fun active() = status == CloudStatus.STARTING || status == CloudStatus.AWAITING_RETURN ||
        status == CloudStatus.FINISHING

    fun cancel() {
        if (active() || status == CloudStatus.STORAGE_UNAVAILABLE) disarm(CloudStatus.RESTART_REQUIRED)
    }

    fun completed() {
        if (status == CloudStatus.FINISHING) status = CloudStatus.IDLE
    }

    private fun disarm(next: CloudStatus): Boolean {
        pending = null
        return try {
            store.revoke()
            status = next
            true
        } catch (_: Exception) {
            status = CloudStatus.STORAGE_UNAVAILABLE
            false
        }
    }
}
