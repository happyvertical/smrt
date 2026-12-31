package com.happyvertical.smrt.androidhost

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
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
