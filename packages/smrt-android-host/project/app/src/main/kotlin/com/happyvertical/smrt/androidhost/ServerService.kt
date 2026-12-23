package com.happyvertical.smrt.androidhost

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.Process
import android.os.RemoteException
import android.os.SystemClock
import android.system.Os
import android.util.Log
import java.io.File
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL
import java.security.SecureRandom
import java.util.Locale
import java.util.TimeZone
import kotlin.concurrent.thread

/**
 * Runs the app's server, in a process of its own.
 *
 * Bound, so Android keeps the process as long as it keeps the activity. When
 * another app covers the activity, Android soon cuts this app's network, and
 * signing in happens in the browser. So the service then also runs in the
 * foreground as a "short service": about three minutes to finish a sign-in or a
 * reply. After that Android may stop it. Everything the server has saved is on
 * disk by then, and the activity starts it again when it returns.
 */
class ServerService : Service() {
    private val messenger = Messenger(
        Handler(Looper.getMainLooper()) { message ->
            when (message.what) {
                MSG_WATCH -> watch(message.replyTo)
                MSG_SAVE -> Server.save(this, message.data, message.replyTo)
            }
            true
        },
    )

    override fun onBind(intent: Intent): IBinder = messenger.binder

    private val deadline = Handler(Looper.getMainLooper())

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_AWAY) keepWorking() else rest()
        // Only the activity starts this; a stopped server waits for it.
        return START_NOT_STICKY
    }

    /**
     * Android's own limit, on 14 and newer. Staying longer would be a crash.
     * Older versions have none, so `keepWorking` sets a slightly shorter one.
     */
    override fun onTimeout(startId: Int) = rest()

    /** The owner closed the app. */
    override fun onTaskRemoved(rootIntent: Intent?) = rest()

    private fun keepWorking() {
        try {
            startForeground(NOTIFICATION_ID, notification())
            deadline.removeCallbacksAndMessages(null)
            deadline.postDelayed(::rest, WORK_LIMIT_MS)
        } catch (error: IllegalStateException) {
            // Not allowed from the background; carry on without it.
            Log.w(TAG, "the server may lose its network", error)
            stopSelf()
        }
    }

    override fun onDestroy() {
        deadline.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private fun rest() {
        deadline.removeCallbacksAndMessages(null)
        stopForeground(STOP_FOREGROUND_REMOVE)
        // The activity's binding, if any, still keeps the service.
        stopSelf()
    }

    /**
     * Android 13 and newer keep this out of sight unless the owner allows
     * notifications, which the app never asks for.
     */
    private fun notification(): Notification {
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.working_channel), NotificationManager.IMPORTANCE_LOW),
        )
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, HostActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle(getString(R.string.working))
            .setContentIntent(open)
            .build()
    }

    private fun watch(client: Messenger?) {
        if (client == null) return
        Server.clients += client
        Server.current?.let { Server.send(client, it) }
        Server.start(this)
    }

    /** One per process, because Node can start only once in a process. */
    private object Server {
        val clients = mutableListOf<Messenger>()
        var current: Message? = null
        private var started = false
        @Volatile private var origin: String? = null
        private val main = Handler(Looper.getMainLooper())

        fun send(client: Messenger, message: Message) {
            try {
                client.send(Message.obtain(message))
            } catch (_: RemoteException) {
                clients -= client
            }
        }

        private fun publish(what: Int, data: Bundle = Bundle()) = main.post {
            val message = Message.obtain(null, what).also { it.data = data }
            current = message
            clients.toList().forEach { send(it, message) }
        }

        /**
         * Write one of the server's files to a document the owner chose, with
         * the page's session: Android's download manager is another user and is
         * not signed in. It runs here because the server lives in this process,
         * so while this code runs nothing else can own the port and receive the
         * session.
         */
        fun save(service: Service, request: Bundle, client: Messenger) {
            val home = origin ?: return
            val target = request.getString(KEY_TARGET) ?: return
            thread(name = "save") {
                val saved = runCatching {
                    val connection = URL(home + request.getString(KEY_PATH)).openConnection() as HttpURLConnection
                    connection.instanceFollowRedirects = false
                    request.getString(KEY_COOKIE)?.let { connection.setRequestProperty("Cookie", it) }
                    try {
                        check(connection.responseCode == HttpURLConnection.HTTP_OK)
                        checkNotNull(service.contentResolver.openOutputStream(Uri.parse(target), "wt")).use {
                            connection.inputStream.copyTo(it)
                        }
                    } finally {
                        connection.disconnect()
                    }
                }.onFailure { Log.w(TAG, "a file was not saved", it) }.isSuccess
                val reply = Message.obtain(null, MSG_SAVED).also {
                    it.data = Bundle().apply {
                        putString(KEY_TARGET, target)
                        putBoolean(KEY_SAVED, saved)
                    }
                }
                main.post { send(client, reply) }
            }
        }

        fun start(service: Service) {
            if (started) return
            started = true
            val context = service.applicationContext
            // Node's main thread needs more than Java's default stack.
            Thread(null, {
                try {
                    run(ServerDescription.read(context), ServerFiles(context))
                } catch (error: NoSpaceException) {
                    Log.e(TAG, "no space", error)
                    publish(MSG_NO_SPACE)
                    // A retry needs a fresh process; leave time for the message.
                    Thread.sleep(500)
                } catch (error: Throwable) {
                    Log.e(TAG, "the server could not start", error)
                }
                Process.killProcess(Process.myPid())
            }, "node", 16L shl 20).start()
        }

        private fun run(server: ServerDescription, files: ServerFiles) {
            if (!files.isUnpacked(server)) publish(MSG_UNPACKING)
            val directory = files.unpack(server)
            files.ready.delete()
            val port = choosePort(files.lastPort)
            val secret = randomSecret()
            val origin = "http://$HOST:$port"
            environment(server, files, directory, port, origin, secret).forEach { (name, value) ->
                Os.setenv(name, value, true)
            }
            thread(name = "ready") {
                // Uptime, so a phone that sleeps during a start loses none of it.
                val limit = SystemClock.uptimeMillis() + START_LIMIT_MS
                while (!files.ready.exists()) {
                    // Watched from here because a stuck server blocks its own
                    // timers. The activity counts this as a failed start.
                    if (SystemClock.uptimeMillis() > limit) {
                        Log.e(TAG, "the server was not ready in time")
                        Process.killProcess(Process.myPid())
                    }
                    Thread.sleep(50)
                }
                this.origin = origin
                files.lastPort.writeText(port.toString())
                publish(
                    MSG_READY,
                    Bundle().apply {
                        putString(KEY_ORIGIN, origin)
                        putString(KEY_SIGN_IN, "$origin${server.ownerClaimRoute}?launch=$secret")
                    },
                )
                runCatching { files.removeOtherVersions(server) }
                    .onFailure { Log.w(TAG, "old versions remain", it) }
            }
            val code = Native.runNode(
                arrayOf("node", File(directory, "launch.mjs").path),
                File(directory, server.workingDirectory).path,
                files.log.path,
            )
            Log.e(TAG, "the server stopped with code $code")
        }

        private fun environment(
            server: ServerDescription,
            files: ServerFiles,
            directory: File,
            port: Int,
            origin: String,
            secret: String,
        ): Map<String, String> = server.env + mapOf(
            "HOST" to HOST,
            "PORT" to port.toString(),
            "ORIGIN" to origin,
            "HOME" to files.root.path,
            "TMPDIR" to files.temporary.path,
            "XDG_STATE_HOME" to files.state.path,
            "XDG_DATA_HOME" to files.data.path,
            "TZ" to TimeZone.getDefault().id,
            "LANG" to Locale.getDefault().let { "${it.language}_${it.country}.UTF-8" },
            "SMRT_APP_PRIVATE_ROOT" to files.root.path,
            "SMRT_DATA_DIR" to File(files.data, server.dataDirectory).path,
            "SMRT_DESKTOP_OWNER_LINK_SECRET" to secret,
            "SMRT_ANDROID_READY_FILE" to files.ready.path,
            "SMRT_ANDROID_ENTRY" to server.entry,
            "SMRT_ANDROID_HEALTH_ROUTE" to server.healthRoute,
            "SMRT_ANDROID_COMPILE_CACHE" to File(directory, "compile-cache").path,
        )

        /** The previous port when it is free, so the page keeps its settings. */
        private fun choosePort(last: File): Int {
            val preferred = runCatching { last.readText().trim().toInt() }.getOrNull()
            return preferred?.let(::bindable) ?: bindable(0) ?: error("No free port")
        }

        private fun bindable(port: Int): Int? = runCatching {
            ServerSocket(port, 1, InetAddress.getByName(HOST)).use { it.localPort }
        }.getOrNull()

        private fun randomSecret(): String {
            val bytes = ByteArray(32).also(SecureRandom()::nextBytes)
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }

    companion object {
        private const val TAG = "SmrtServer"
        private const val HOST = "127.0.0.1"
        private const val CHANNEL = "working"
        private const val NOTIFICATION_ID = 1
        private const val WORK_LIMIT_MS = 170_000L
        private const val START_LIMIT_MS = 90_000
        /** The owner went to another app, or came back. */
        const val ACTION_AWAY = "away"
        const val ACTION_BACK = "back"
        const val MSG_WATCH = 1
        const val MSG_UNPACKING = 2
        const val MSG_READY = 3
        const val MSG_NO_SPACE = 4
        const val MSG_SAVE = 5
        const val MSG_SAVED = 6
        const val KEY_ORIGIN = "origin"
        const val KEY_SIGN_IN = "signIn"
        const val KEY_PATH = "path"
        const val KEY_TARGET = "target"
        const val KEY_COOKIE = "cookie"
        const val KEY_SAVED = "saved"
    }
}
