package com.happyvertical.smrt.androidhost

import android.util.Log
import java.io.File

/** Runs the app's own server, with its data on this phone. */
class ServerService : NodeService() {
    override val activity = HostActivity::class.java
    private val files by lazy { ServerFiles(applicationContext) }
    private val server by lazy { ServerDescription.read(applicationContext) }

    override fun lastPort() = files.lastPort

    override fun prepare(port: Int, origin: String, secret: String): NodeProgram {
        if (!files.isUnpacked(server)) publish(MSG_UNPACKING)
        val directory = files.unpack(server)
        return NodeProgram(
            arguments = arrayOf("node", File(directory, "launch.mjs").path),
            workingDirectory = File(directory, server.workingDirectory).path,
            environment = server.env + mapOf(
                "HOME" to files.root.path,
                "TMPDIR" to files.temporary.path,
                "XDG_STATE_HOME" to files.state.path,
                "XDG_DATA_HOME" to files.data.path,
                "SMRT_APP_PRIVATE_ROOT" to files.root.path,
                "SMRT_DATA_DIR" to File(files.data, server.dataDirectory).path,
                "SMRT_DESKTOP_OWNER_LINK_SECRET" to secret,
                "SMRT_ANDROID_READY_FILE" to files.ready.path,
                "SMRT_ANDROID_ENTRY" to server.entry,
                "SMRT_ANDROID_HEALTH_ROUTE" to server.healthRoute,
                "SMRT_ANDROID_COMPILE_CACHE" to File(directory, "compile-cache").path,
            ),
            signIn = "$origin${server.ownerClaimRoute}?launch=$secret",
            log = files.log.path,
            ready = files.ready,
        )
    }

    override fun onReady(origin: String) {
        runCatching { files.removeOtherVersions(server) }
            .onFailure { Log.w(TAG, "old versions remain", it) }
    }
}
