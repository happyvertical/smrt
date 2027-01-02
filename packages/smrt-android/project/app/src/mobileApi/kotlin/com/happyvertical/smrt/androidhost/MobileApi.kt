package com.happyvertical.smrt.androidhost

import android.content.Context
import java.io.IOException
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import org.json.JSONObject

internal interface ApiStore {
    fun read(id: String): String?
    fun write(id: String, value: String)
    fun remove(id: String)
}

internal class ProtectedApiStore(context: Context, name: String) : ApiStore {
    private val records = AndroidSecureStore(context, name, "${name}_aes256_v1")
    override fun read(id: String) = records.read(id)
    override fun write(id: String, value: String) = records.write(id, value)
    override fun remove(id: String) = records.remove(id)
}

internal class IdentityMismatch : Exception()
internal data class ApiHandle(val id: String, val target: String, val installation: String? = null)
internal fun JSONObject.apiString(name: String) = requireNotNull(opt(name) as? String)

/** A packaged API's bounded work queue. Forgetting cannot wait behind network calls. */
internal abstract class MobileApi(
    private val prefix: String,
    private val error: String,
    protected val routes: Set<String>,
) {
    private val pending = ConcurrentHashMap<String, ApiExchange>()
    private val executor = ThreadPoolExecutor(2, 2, 15, TimeUnit.SECONDS, ArrayBlockingQueue(4))
    private val removals = ThreadPoolExecutor(1, 1, 15, TimeUnit.SECONDS, ArrayBlockingQueue(8))
    private val forgetting = ConcurrentHashMap.newKeySet<ApiHandle>()

    protected abstract fun handle(params: JSONObject): ApiHandle
    protected abstract fun remove(handle: ApiHandle)
    protected abstract fun perform(method: String, params: JSONObject, exchange: ApiExchange): JSONObject

    fun cancelAll() = pending.values.forEach { it.cancel() }

    protected fun cancel(handle: ApiHandle, except: ApiExchange? = null) {
        pending.values.filter { it !== except && it.handle == handle }.forEach { it.cancel() }
    }

    fun close() {
        cancelAll()
        executor.shutdownNow()
        removals.shutdown() // Finish accepted deletions after the document goes away.
        pending.clear()
    }

    fun call(method: String, params: JSONObject, reply: DeviceReply) {
        if (routes.isEmpty() || executor.isShutdown) {
            reply.failure("unavailable", "API access is disabled.")
            return
        }
        val handle = if (method == "$prefix.request" || method == "$prefix.forget") {
            try {
                handle(params).also { require(DevicePolicy.validId(it.id)) }
            } catch (_: IllegalArgumentException) {
                reply.failure("${error}_invalid_request", "Invalid connection.")
                return
            }
        } else null
        if (method == "$prefix.forget") return forget(checkNotNull(handle), reply)
        val id = params.opt("requestId") as? String
        if (id == null || !DevicePolicy.validId(id)) {
            reply.failure("${error}_invalid_request", "Invalid request ID.")
            return
        }
        if (method == "$prefix.cancel") {
            pending[id]?.cancel()
            reply.success(JSONObject())
            return
        }
        val exchange = ApiExchange(handle, reply)
        if (pending.putIfAbsent(id, exchange) != null) {
            reply.failure("${error}_invalid_request", "Duplicate request ID.")
            return
        }
        try {
            executor.execute {
                try {
                    exchange.checkActive()
                    if (handle != null && handle in forgetting) throw IOException()
                    val result = perform(method, params, exchange)
                    try {
                        exchange.checkActive()
                        reply.success(result)
                    } catch (failure: Exception) {
                        // Cancellation may race the synchronous Keystore-backed commit.
                        exchange.created?.let { remove(it) }
                        throw failure
                    }
                } catch (_: IdentityMismatch) {
                    reply.failure("${error}_identity_mismatch", "Connection identity changed.")
                } catch (_: IllegalArgumentException) {
                    reply.failure("${error}_invalid_request", "Invalid API request.")
                } catch (_: IOException) {
                    reply.failure("${error}_unavailable", "API request could not finish.")
                } catch (_: Exception) {
                    reply.failure("${error}_request_failed", "API request failed.")
                } finally {
                    pending.remove(id, exchange)
                }
            }
        } catch (_: RejectedExecutionException) {
            pending.remove(id, exchange)
            reply.failure("${error}_busy", "Too many API requests.")
        }
    }

    private fun forget(handle: ApiHandle, reply: DeviceReply) {
        if (!forgetting.add(handle)) {
            reply.failure("${error}_busy", "Connection removal in progress.")
            return
        }
        cancel(handle)
        try {
            removals.execute {
                try {
                    remove(handle)
                    reply.success(JSONObject())
                } catch (_: IdentityMismatch) {
                    reply.failure("${error}_identity_mismatch", "Connection identity changed.")
                } catch (_: Exception) {
                    reply.failure("${error}_request_failed", "Connection removal failed.")
                } finally {
                    forgetting.remove(handle)
                }
            }
        } catch (_: RejectedExecutionException) {
            forgetting.remove(handle)
            reply.failure("${error}_busy", "Too many removals.")
        }
    }
}
