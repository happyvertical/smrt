package com.happyvertical.smrt.androidhost

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DeviceShareTest {
    @get:Rule val temporary = TemporaryFolder()

    @Test fun onlyAcceptsTextHttpsAndOpaqueHandles() {
        val id = "c84bcbce-d035-45ea-8d45-7f1283d40001"
        val payload = JSONObject().put("fileId", id).put("title", "Notes")
            .put("text", "Read").put("url", "https://app.example/notes")
        assertEquals(ShareRequest("Notes", "Read\nhttps://app.example/notes", id), ShareRequest.parse(payload))
        assertEquals(id, ShareRequest.parse(JSONObject().put("fileId", id))?.fileId)
        assertEquals("Read", ShareRequest.parse(JSONObject().put("text", "Read"))?.body)
        for (invalid in listOf(
            JSONObject(), JSONObject().put("title", "No content"), JSONObject().put("text", true),
            JSONObject().put("fileId", "../$id"), JSONObject().put("fileId", "content://other/file"),
            JSONObject().put("url", "https://user:password@app.example/"),
            JSONObject().put("url", "file:///data/x"), JSONObject().put("url", "intent://x"),
            payload.put("package", "com.attacker"),
        )) assertNull(ShareRequest.parse(invalid))
    }

    @Test fun onlyExactReadOnlyContentUrisAreAccepted() {
        val token = java.util.UUID.randomUUID().toString()
        val uri = DeviceShares.address("com.app", token)
        assertEquals(token, DeviceShares.readToken("com.app", uri, "r"))
        assertNull(DeviceShares.readToken("com.other", uri, "r"))
        for (mode in listOf("w", "rw", "wa", "rwt")) assertNull(DeviceShares.readToken("com.app", uri, mode))
        for (altered in listOf("$uri?token=1", "$uri#test", "$uri/../$token", "file://com.app.share/$token")) {
            assertNull(DeviceShares.readToken("com.app", altered, "r"))
        }
    }

    @Test fun readsOnlyTheConsentedFileUntilRevocationOrTimeout() {
        val owner = FileGrant("destination", "user:tenant")
        var current = owner
        val files = DeviceFileStore(temporary.newFolder()) { current }
        val file = files.store("private".byteInputStream(), "clip.mp4", "video/mp4", null)
        fun read(token: String, now: Long = 100) = DeviceShares.read(token, files, now) { item, expected ->
            files.open(item.id, expected)?.bufferedReader()?.use { it.readText() }
        }
        val first = DeviceShares.issue(file, owner, 100)
        assertNull(read(file.id))
        assertNull(read("../$first"))
        assertEquals("private", read(first))
        val second = DeviceShares.issue(file, owner, 100)
        assertNull(read(first))
        assertNull(read(second, 120100))
        for (changed in listOf(
            owner.copy(owner = null), owner.copy(owner = "user:other"), owner.copy(owner = "other:tenant"),
            owner.copy(destination = "other"),
        )) {
            val token = DeviceShares.issue(file, owner, 100)
            current = changed
            assertNull(read(token))
            current = owner
            assertNull(read(token))
        }
        val token = DeviceShares.issue(file, owner, 100)
        DeviceShares.clear()
        assertNull(read(token))
        val removed = DeviceShares.issue(file, owner, 100)
        files.delete(file.id)
        assertNull(read(removed))
    }
}
