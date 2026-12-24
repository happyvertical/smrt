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

/** What a [NodeService] runs, and where. Built in its own process. */
internal class NodeProgram(
    val arguments: Array<String>,
    val workingDirectory: String,
    val environment: Map<String, String>,
    /** Opens the first page; holds the launch secret. Never log it. */
    val signIn: String,
    val log: String,
    val ready: File,
)

/**
 * Runs one Node server, in a process of its own.
 *
 * Bound, so Android keeps the process as long as it keeps the activity. When
 * another app covers the activity, Android soon cuts this app's network, and
 * signing in happens in the browser. So the service then also runs in the
 * foreground as a "short service": about three minutes to finish a sign-in or a
 * reply. After that Android may stop it. Everything the server has saved is on
 * disk by then, and the activity starts it again when it returns.
 */
abstract class NodeService : Service() {
    /** The activity that shows this server's pages. */
    protected abstract val activity: Class<*>

    /** The last port, kept so that the page keeps its settings. */
    internal abstract fun lastPort(): File

    /** Everything to do before Node starts. Not on the main thread. */
    internal abstract fun prepare(port: Int, origin: String, secret: String): NodeProgram

    /** The server is up. On a thread of its own. */
    protected open fun onReady(origin: String) {}

    /** A message only one of the services knows. */
    protected open fun onMessage(message: Message) {}

    /** The last state, for an activity that comes later. */
    protected open fun onWatch(client: Messenger) {}

    private val messenger = Messenger(
        Handler(Looper.getMainLooper()) { message ->
            when (message.what) {
                MSG_WATCH -> watch(message.replyTo)
                MSG_UNWATCH -> Server.clients -= message.replyTo
                MSG_SAVE -> Server.save(this, message.data, message.replyTo)
                else -> onMessage(message)
            }
            true
        },
    )

    override fun onBind(intent: Intent): IBinder = messenger.binder

    private val main = Handler(Looper.getMainLooper())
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
            Intent(this, activity),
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
        if (client !in Server.clients) Server.clients += client
        Server.current?.let { Server.send(client, it) }
        onWatch(client)
        Server.start(this)
    }

    protected fun send(client: Messenger, message: Message) = Server.send(client, message)

    /** To every activity that watches. From any thread. */
    protected fun tell(what: Int, data: Bundle) {
        main.post {
            val message = Message.obtain(null, what).also { it.data = data }
            Server.clients.toList().forEach { Server.send(it, message) }
        }
    }

    internal fun publish(what: Int) = Server.publish(what)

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

        fun publish(what: Int, data: Bundle = Bundle()) = main.post {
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

        fun start(service: NodeService) {
            if (started) return
            started = true
            // Node's main thread needs more than Java's default stack.
            Thread(null, {
                try {
                    run(service)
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

        private fun run(service: NodeService) {
            val lastPort = service.lastPort()
            val port = choosePort(lastPort)
            val secret = randomSecret()
            val origin = "http://$HOST:$port"
            val program = service.prepare(port, origin, secret)
            program.ready.delete()
            (program.environment + common(port, origin)).forEach { (name, value) -> Os.setenv(name, value, true) }
            thread(name = "ready") {
                // Uptime, so a phone that sleeps during a start loses none of it.
                val limit = SystemClock.uptimeMillis() + START_LIMIT_MS
                while (!program.ready.exists()) {
                    // Watched from here because a stuck server blocks its own
                    // timers. The activity counts this as a failed start.
                    if (SystemClock.uptimeMillis() > limit) {
                        Log.e(TAG, "the server was not ready in time")
                        Process.killProcess(Process.myPid())
                    }
                    Thread.sleep(50)
                }
                this.origin = origin
                lastPort.writeText(port.toString())
                publish(
                    MSG_READY,
                    Bundle().apply {
                        putString(KEY_ORIGIN, origin)
                        putString(KEY_SIGN_IN, program.signIn)
                    },
                )
                service.onReady(origin)
            }
            val code = Native.runNode(program.arguments, program.workingDirectory, program.log)
            Log.e(TAG, "the server stopped with code $code")
        }

        private fun common(port: Int, origin: String) = mapOf(
            "HOST" to HOST,
            "PORT" to port.toString(),
            "ORIGIN" to origin,
            "TZ" to TimeZone.getDefault().id,
            "LANG" to Locale.getDefault().let { "${it.language}_${it.country}.UTF-8" },
        )

        /** The previous port when it is free, so the page keeps its settings. */
        private fun choosePort(last: File): Int {
            val preferred = runCatching { last.readText().trim().toInt() }.getOrNull()
            return preferred?.let(::bindable) ?: bindable(0) ?: error("No free port")
        }

        private fun bindable(port: Int): Int? = runCatching {
            ServerSocket(port, 1, InetAddress.getByName(HOST)).use { it.localPort }
        }.getOrNull()

    }

    companion object {
        internal const val TAG = "SmrtServer"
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
        const val MSG_UNWATCH = 7
        const val KEY_ORIGIN = "origin"
        const val KEY_SIGN_IN = "signIn"
        const val KEY_PATH = "path"
        const val KEY_TARGET = "target"
        const val KEY_COOKIE = "cookie"
        const val KEY_SAVED = "saved"

        internal fun randomSecret(): String {
            val bytes = ByteArray(32).also(SecureRandom()::nextBytes)
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }
}
