package com.happyvertical.smrt.androidhost

import java.io.File
import java.security.MessageDigest
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class StandaloneUploadUpgradeTest {
    @get:Rule val temporary = TemporaryFolder()
    private val protocol = linkedMapOf<String, Any>(
        "scope" to "evidence.upload", "createUrl" to "https://server.example/uploads",
        "statusUrl" to "https://server.example/uploads/{uploadId}",
        "signPartsUrl" to "https://server.example/uploads/{uploadId}/parts",
        "commitUrl" to "https://server.example/uploads/{uploadId}/commit",
    )
    private val owner = FileGrant("new-client", AuthPolicy.uploadIdentity("app", "member:tenant-1")!!)
    private var active = owner
    private val queues by lazy { temporary.newFolder() }
    private val media by lazy { temporary.newFolder() }
    private val files by lazy { DeviceFileStore(media) { active } }
    private val oldFiles by lazy { DeviceFileStore(media) }
    private val capture by lazy { oldFiles.store("jpeg".byteInputStream(), "photo.jpg", "image/jpeg", 123) }

    // Use the actual pre-client layout, independent of the new directory helper.
    private val legacy by lazy {
        val original = "${owner.owner}\n${UploadJson.write(protocol)}".toByteArray()
        File(queues, UploadEngine.hex(MessageDigest.getInstance("SHA-256").digest(original)))
    }

    private fun target() = File(queues, UploadRuntime.queueKey(active.owner!!, active.destination))
    private fun saved(id: String = "capture-1", file: DeviceFile = capture) = linkedMapOf<String, Any>(
        "id" to id, "fileId" to file.id, "fileName" to file.name, "sizeBytes" to file.size,
        "state" to UploadPolicy.STATE_SENDING, "uploadId" to "server-upload",
        "bytesSent" to 2L, "partsDone" to 1L, "protocol" to protocol,
    )

    private fun recover(authorized: () -> Boolean = { true }) =
        UploadRuntime.recoverStandalone(queues, files, active, protocol, authorized)

    @Test fun recoversQueueBytesAndOnlyTheGrantedFileOnce() {
        val unrelated = oldFiles.store("unbound".byteInputStream(), "draft.jpg", "image/jpeg", null)
        UploadStore(legacy).write(saved())
        val original = File(legacy, "capture-1.json").readBytes()
        recover { false }
        assertFalse(target().exists())
        active = owner.copy(owner = AuthPolicy.uploadIdentity("app", "member:tenant-2"))
        recover()
        assertFalse(target().exists())
        active = owner.copy(destination = "another")
        val changed = protocol + ("createUrl" to "https://elsewhere.example/uploads")
        UploadRuntime.recoverStandalone(queues, files, active, changed) { true }
        assertFalse(target().exists())
        assertTrue(legacy.exists())
        active = owner
        assertNull(files.open(capture.id))
        recover()
        assertArrayEquals(original, File(target(), "capture-1.json").readBytes())
        assertEquals(saved(), UploadStore(target()).read("capture-1"))
        assertEquals("jpeg", files.open(capture.id)!!.bufferedReader().use { it.readText() })
        assertNull(files.metadata(unrelated.id))
        assertFalse(legacy.exists())
        recover()
        assertEquals(1, UploadStore(target()).all().size)
        active = owner.copy(destination = "changed")
        recover()
        assertFalse(target().exists())
        assertNull(files.open(capture.id))
    }

    @Test fun interruptedClaimStaysWithItsFirstDestinationAndResumesAfterRestart() {
        UploadStore(legacy).write(saved())
        var checks = 0
        recover { ++checks == 1 }
        assertTrue(File(target(), ".standalone/capture-1.json").exists())
        assertNull(files.metadata(capture.id))
        active = owner.copy(destination = "elsewhere")
        recover()
        assertFalse(target().exists())
        active = owner
        assertTrue(files.recoverQueued(capture.id, owner, capture.size))
        // A process death after updating metadata must also be resumable.
        UploadRuntime.recoverStandalone(queues, DeviceFileStore(media) { active }, owner, protocol) { true }
        assertEquals(saved(), UploadStore(target()).read("capture-1"))
        assertEquals(capture, files.metadata(capture.id))
    }

    @Test fun noMismatchedProtocolGuestOrConflictingRecordIsAdopted() {
        val store = UploadStore(legacy)
        store.write(saved("mismatch").apply { put("protocol", protocol + ("scope" to "other")) })
        store.write(saved("bad-handle").apply { put("fileId", "../invalid") })
        val valid = oldFiles.store("valid".byteInputStream(), "valid.jpg", "image/jpeg", null)
        store.write(saved("valid", valid))
        active = owner.copy(owner = null)
        val guest = files.store("data".byteInputStream(), "guest.jpg", "image/jpeg", null)
        active = owner
        store.write(saved("guest", guest))
        store.write(saved("conflict"))
        val newer = saved("conflict").apply { put("uploadId", "existing") }
        UploadStore(target()).write(newer)
        recover()
        assertEquals(listOf(newer, saved("valid", valid)), UploadStore(target()).all())
        assertNull(files.metadata(capture.id))
        assertNull(files.metadata(guest.id))
        assertEquals(4, UploadStore(File(target(), ".standalone")).all().size)
    }
}
