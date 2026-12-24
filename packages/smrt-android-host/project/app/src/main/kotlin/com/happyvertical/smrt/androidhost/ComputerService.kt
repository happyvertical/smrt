package com.happyvertical.smrt.androidhost

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.os.Bundle
import android.os.Message
import android.os.Messenger
import android.system.Os
import android.util.Log
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlin.concurrent.thread
import org.json.JSONObject

/**
 * Runs the connection to the owner's computer (`lib/computer`), in a process
 * of its own. The control secret stays in this process, where the port is
 * certainly ours; the activity asks through messages.
 */
class ComputerService : NodeService() {
    override val activity = ComputerActivity::class.java
    private val files by lazy { ComputerFiles(applicationContext) }

    override fun lastPort() = files.lastPort

    override fun prepare(port: Int, origin: String, secret: String): NodeProgram {
        val directory = files.program()
        return NodeProgram(
            arguments = arrayOf("node", File(directory, "launch.mjs").path),
            workingDirectory = directory.path,
            environment = mapOf(
                "HOME" to files.root.path,
                "TMPDIR" to files.temporary.path,
                "SMRT_COMPUTER_DIRECTORY" to files.pairing.path,
                "SMRT_COMPUTER_LAUNCH_SECRET" to secret,
                "SMRT_COMPUTER_CONTROL_SECRET" to Control.secret,
                "SMRT_ANDROID_READY_FILE" to files.ready.path,
                "SMRT_ANDROID_ENTRY" to File(directory, "computer.mjs").path,
                "SMRT_ANDROID_HEALTH_ROUTE" to "/__smrt/health",
                "SMRT_ANDROID_COMPILE_CACHE" to File(directory, "compile-cache").path,
            ),
            signIn = "$origin/__smrt/open?launch=$secret",
            log = files.log.path,
            ready = files.ready,
        )
    }

    override fun onReady(origin: String) {
        Control.origin = origin
        Control.tellVisible()
        watchNetwork()
        var revision = 0
        while (true) {
            try {
                val state = Control.call("GET", "state?after=$revision")
                revision = state.getInt("revision")
                val data = Bundle().apply { putString(KEY_STATE, state.getString("state")) }
                Control.state = data
                tell(MSG_STATE, data)
            } catch (error: Exception) {
                Log.w(TAG, "the state was not read", error)
                Thread.sleep(1_000)
            }
        }
    }

    override fun onWatch(client: Messenger) {
        Control.state?.let { send(client, Message.obtain(null, MSG_STATE).apply { data = it }) }
    }

    override fun onMessage(message: Message) {
        val client = message.replyTo
        when (message.what) {
            MSG_PAIR -> {
                val request = JSONObject()
                    .put("text", message.data.getString(KEY_CODE))
                    .put("deviceName", message.data.getString(KEY_DEVICE))
                thread(name = "pair") {
                    val answer = runCatching { Control.call("POST", "pair", request) }.getOrNull()
                    // No answer at all is a failure like any other.
                    val problem = if (answer == null) "failed" else answer.optString("code").ifEmpty { null }
                    tell(MSG_PAIRED, Bundle().apply { putString(KEY_PROBLEM, problem) })
                }
            }
            MSG_FORGET -> Control.post("forget")
            MSG_LOOK -> Control.post("network")
            else -> if (client != null) Log.w(TAG, "an unknown message")
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        Control.visible = intent?.action != ACTION_AWAY
        Control.tellVisible()
        return super.onStartCommand(intent, flags, startId)
    }

    /** Wi-Fi, mobile data or a VPN such as a tailnet came or went. */
    private fun watchNetwork() {
        applicationContext.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(
            object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) = Control.post("network")

                override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) =
                    Control.post("network")

                override fun onLost(network: Network) = Control.post("network")
            },
        )
    }

    /** One per process, like the Node it talks to. */
    private object Control {
        val secret = randomSecret()
        @Volatile var origin: String? = null
        @Volatile var state: Bundle? = null
        @Volatile var visible = true

        /** One at a time: a late "away" would stop the checks of a page on screen. */
        private val inOrder = Executors.newSingleThreadExecutor()

        fun call(method: String, path: String, body: JSONObject? = null): JSONObject {
            val home = origin ?: throw IOException("not ready")
            val connection = URL("$home/__smrt/control/$path").openConnection() as HttpURLConnection
            try {
                connection.requestMethod = method
                connection.setRequestProperty("X-Smrt-Control", secret)
                connection.readTimeout = 120_000
                if (method == "POST") {
                    connection.doOutput = true
                    connection.outputStream.use { it.write((body?.toString() ?: "").toByteArray()) }
                }
                val stream = if (connection.responseCode < 400) connection.inputStream else connection.errorStream
                return JSONObject(stream.bufferedReader().use { it.readText() })
            } finally {
                connection.disconnect()
            }
        }

        /** Read when it is sent, so the last call always tells the truth. */
        fun tellVisible() = send { if (visible) "active" else "away" }

        fun post(path: String) = send { path }

        private fun send(choose: () -> String) {
            if (origin == null) return
            inOrder.execute {
                val path = choose()
                runCatching { call("POST", path) }.onFailure { Log.w(TAG, "$path failed", it) }
            }
        }
    }

    internal companion object {
        const val MSG_STATE = 101
        const val MSG_PAIR = 102
        const val MSG_PAIRED = 103
        const val MSG_FORGET = 104
        const val MSG_LOOK = 105
        const val KEY_STATE = "state"
        const val KEY_CODE = "code"
        const val KEY_DEVICE = "device"
        const val KEY_PROBLEM = "problem"
    }
}

/**
 * `<data dir>/smrt-computer`. Nothing here is the owner's data, and nothing
 * here touches `<data dir>/smrt`, which is.
 */
internal class ComputerFiles(private val context: Context) {
    val root = directory(File(context.dataDir.canonicalFile, "smrt-computer"))
    val pairing = directory(File(root, "pairing"))
    val temporary = directory(File(root, "tmp"))
    private val run = directory(File(root, "run"))
    private val programs = directory(File(root, "program"))
    val log = File(run, "server.log")
    val ready = File(run, "ready")
    val lastPort = File(run, "port")

    /** This version's files, copied anew because they are small. */
    fun program(): File {
        val installed = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
        programs.listFiles()?.filter { it.name != "$installed" }?.forEach { it.deleteRecursively() }
        val target = directory(File(programs, "$installed"))
        for (name in listOf("launch.mjs", "computer.mjs")) {
            context.assets.open("computer/$name").use { from ->
                File(target, name).outputStream().use(from::copyTo)
            }
        }
        return target
    }

    private fun directory(file: File): File {
        if (!file.isDirectory) Os.mkdir(file.path, "700".toInt(8))
        return file
    }
}
