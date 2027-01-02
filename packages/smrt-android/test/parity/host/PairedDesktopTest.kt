package com.happyvertical.smrt.androidhost

import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeNotNull
import org.junit.Test

/** Exercise the compiled JS client and desktop listener against the Android transport. */
class PairedDesktopTest {
    @Test(timeout = 60000) fun deviceAndUserSessionsAreIndependent() {
        val fixture = System.getProperty("smrt.pairedDesktop")
        assumeNotNull(fixture)
        val records = mutableMapOf<String, String>()
        val api = NativePaired(setOf("/api/mobile/login", "/api/mobile/record"), object : PairedStore {
            override fun read(id: String) = records[id]
            override fun write(id: String, value: String) { records[id] = value }
            override fun remove(id: String) { records.remove(id) }
        })
        // Substitute stdin/stdout for the WebView port. Neither side logs the wire data.
        val desktop = ProcessBuilder("node", fixture).redirectError(ProcessBuilder.Redirect.INHERIT).start()
        try {
            val writer = desktop.outputStream.bufferedWriter()
            desktop.inputStream.bufferedReader().forEachLine { line ->
                val call = JSONObject(line)
                val answer = CompletableFuture<JSONObject>()
                api.call(call.getString("method"), call.getJSONObject("params"), object : DeviceReply {
                    override fun success(result: Any?) { answer.complete(JSONObject().put("result", result)) }
                    override fun failure(code: String, message: String) { answer.complete(JSONObject().put("error", code)) }
                })
                writer.write(answer.get(15, TimeUnit.SECONDS).toString())
                writer.newLine()
                writer.flush()
            }
            assertEquals(0, desktop.waitFor())
            assertEquals(0, records.size)
        } finally {
            desktop.destroyForcibly()
            api.close()
        }
    }
}
