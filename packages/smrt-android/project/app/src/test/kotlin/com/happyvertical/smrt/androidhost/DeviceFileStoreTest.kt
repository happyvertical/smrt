package com.happyvertical.smrt.androidhost

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DeviceFileStoreTest {
    @get:Rule val temporary = TemporaryFolder()

    @Test fun publishesBytesAndMetadataTogetherAndReopensAfterRestart() {
        val root = temporary.newFolder()
        val body = ByteArray(350_000) { (it % 127).toByte() }
        val saved = DeviceFileStore(root).store(
            body.inputStream(), "../sample.mp4", "VIDEO/MP4", 123L, "DCIM/sample.mp4",
        )
        val reopened = DeviceFileStore(root)
        assertEquals(saved, reopened.metadata(saved.id))
        assertEquals("sample.mp4", saved.name)
        assertEquals("video/mp4", saved.mimeType)
        assertEquals(350_000L, saved.size)
        assertEquals("DCIM/sample.mp4", saved.relativePath)
        reopened.open(saved.id).use { stream ->
            assertNotNull(stream)
            assertEquals(170_000L, stream!!.skip(170_000))
            assertArrayEquals(body.copyOfRange(170_000, body.size), stream.readBytes())
        }
        assertTrue(reopened.delete(saved.id))
        assertNull(DeviceFileStore(root).metadata(saved.id))
        assertNull(reopened.open(saved.id))
        assertFalse(reopened.delete(saved.id))
    }

    @Test fun interruptionLeavesNoPublishedRecordAndForeignPathsAreRefused() {
        val root = temporary.newFolder()
        val store = DeviceFileStore(root)
        val interrupted = object : InputStream() {
            override fun read(): Int = throw IOException("removed card")
        }
        assertThrows(IOException::class.java) { store.store(interrupted, "file", "text/plain", null) }
        assertTrue(root.list().orEmpty().isEmpty())
        assertNull(store.open("../outside"))
        val external = temporary.newFolder()
        File(external, "bytes").writeText("outside")
        val id = "c84bcbce-d035-45ea-8d45-7f1283d40001"
        Files.createSymbolicLink(File(root, id).toPath(), external.toPath())
        assertNull(store.open(id))
        assertFalse(store.delete(id))
    }

    @Test fun signedInHandlesArePrivateAcrossRestartsSignOutTenantAndDestinationChanges() {
        val root = temporary.newFolder()
        val owner = FileGrant("origin", "account-1:tenant-1")
        var current = owner
        fun reopen() = DeviceFileStore(root) { current }
        val saved = reopen().store("private".byteInputStream(), "sample.jpg", "image/jpeg", null)
        for (next in listOf(
            owner.copy(owner = null), owner.copy(owner = "account-2:tenant-1"),
            owner.copy(owner = "account-1:tenant-2"), owner.copy(destination = "changed"),
        )) {
            current = next
            val files = reopen()
            assertNull(files.metadata(saved.id))
            assertNull(files.open(saved.id))
            assertFalse(files.delete(saved.id))
            assertFalse(files.delete(saved.id, owner))
            assertNull(files.pendingName(saved.id, next))
            assertFalse(files.attach(saved.id, next))
        }
        current = owner
        assertEquals(saved, reopen().metadata(saved.id))
        assertEquals("private", reopen().open(saved.id)!!.bufferedReader().use { it.readText() })
    }

    @Test fun unboundAndLegacyCapturesNeedExplicitSameDestinationConfirmation() {
        val root = temporary.newFolder()
        val guest = FileGrant("app")
        val owner = guest.copy(owner = "account-1:tenant-1")
        var current = guest
        val files = DeviceFileStore(root) { current }
        val local = files.store("camera".byteInputStream(), "camera.jpg", "image/jpeg", null)
        val old = DeviceFileStore(root).store("prior".byteInputStream(), "prior.jpg", "image/jpeg", null)
        current = owner.copy(destination = "different")
        assertFalse(files.attach(local.id, current))
        current = owner
        for (file in listOf(local, old)) {
            assertNull(files.metadata(file.id))
            assertNull(files.open(file.id))
            assertFalse(files.delete(file.id))
            assertEquals(file.name, files.pendingName(file.id, owner))
            // Changing the signed-in identity while the native prompt is open voids approval.
            current = owner.copy(owner = "account-1:tenant-2")
            assertFalse(files.attach(file.id, owner))
            assertNull(files.open(file.id))
            current = owner
            assertTrue(files.attach(file.id, owner))
            assertEquals(file, DeviceFileStore(root) { owner }.metadata(file.id))
            assertFalse(files.attach(file.id, owner))
            assertNull(DeviceFileStore(root) { guest }.metadata(file.id))
        }
    }

    @Test fun interruptedCaptureCannotPublishAfterHostedNavigationOrAnOwnerSwitch() {
        val root = temporary.newFolder()
        val owner = FileGrant("origin", "A")
        var current = owner
        val files = DeviceFileStore(root) { current }
        for (navigation in listOf(true, false)) {
            current = owner
            var active = true
            val bytes = object : java.io.ByteArrayInputStream("photo".toByteArray()) {
                override fun read(buffer: ByteArray, start: Int, length: Int): Int {
                    val count = super.read(buffer, start, length)
                    if (count == -1) {
                        if (navigation) active = false else current = owner.copy(owner = "B")
                    }
                    return count
                }
            }
            assertThrows(IOException::class.java) {
                files.store(bytes, "photo.jpg", "image/jpeg", null, expected = owner) { active }
            }
            assertTrue(root.list().orEmpty().isEmpty())
        }
    }

    @Test fun nestedConfigOrderingIsNotAFileOrUploadDestinationChange() {
        val site = "https://site.example/"
        val auth = "app upload"
        val first = JSONObject("""{"a":1,"fields":{"name":"x","items":[1,2]}}""")
        val reordered = JSONObject("""{ "fields": { "items": [1,2], "name": "x" }, "a": 1 }""")
        val destination = FileGrant.destination(site, auth, first)
        assertEquals(destination, FileGrant.destination(site, auth, reordered))
        assertNotEquals(destination, FileGrant.destination("https://changed.example/", auth, first))
        assertNotEquals(destination, FileGrant.destination(site, "changed", first))
        reordered.getJSONObject("fields").put("name", "different")
        assertNotEquals(destination, FileGrant.destination(site, auth, reordered))
    }

    @Test fun devicePoliciesRetainPermissionAndPathBoundaries() {
        assertEquals("granted", DevicePolicy.locationPermission(true, true))
        assertEquals("approximate", DevicePolicy.locationPermission(false, true))
        assertEquals("denied", DevicePolicy.locationPermission(false, false))
        assertEquals(1_000L, DevicePolicy.timeoutMs(5))
        assertEquals(60_000L, DevicePolicy.timeoutMs(99_999))
        assertTrue(DevicePolicy.fresh(10_000L, 40_000L))
        assertFalse(DevicePolicy.fresh(10_000L, 90_000L))
        assertNull(DevicePolicy.relativePath("DCIM/../photo.jpg"))
        assertNull(DevicePolicy.relativePath("/DCIM/photo.jpg"))
        assertNull(DevicePolicy.relativePath("DCIM\\photo.jpg"))
        assertEquals("DCIM/photo.jpg", DevicePolicy.relativePath("DCIM/photo.jpg"))
        assertTrue(DevicePolicy.accepts("image/jpeg", listOf("image/*")))
        assertFalse(DevicePolicy.accepts("text/html", listOf("image/*")))
    }
}
