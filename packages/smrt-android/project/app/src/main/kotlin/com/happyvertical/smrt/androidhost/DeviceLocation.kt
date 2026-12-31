package com.happyvertical.smrt.androidhost

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import androidx.core.location.LocationManagerCompat
import org.json.JSONObject

internal class DeviceLocation(private val activity: Activity) {
    private val main = Handler(Looper.getMainLooper())
    private var pending: Request? = null
    private var signal: CancellationSignal? = null
    private var timeout: Runnable? = null

    fun get(params: JSONObject, reply: DeviceReply) {
        if (pending != null) {
            reply.failure("busy", "Location request is already in progress")
            return
        }
        val request = Request(reply, DevicePolicy.timeoutMs((params.opt("timeoutMs") as? Number)?.toLong()))
        pending = request
        if (permission() == "denied" && params.optBoolean("requestPermission", false)) {
            activity.requestPermissions(
                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
                LOCATION_PERMISSION,
            )
        } else resolve(request)
    }

    fun onPermissionResult(code: Int): Boolean {
        if (code != LOCATION_PERMISSION) return false
        pending?.let { resolve(it) }
        return true
    }

    private fun permission() = DevicePolicy.locationPermission(
        activity.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED,
        activity.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED,
    )

    @SuppressLint("MissingPermission")
    private fun resolve(request: Request) {
        if (!request.reply.active) return dispose()
        val grant = permission()
        if (grant == "denied") return finish(request, grant)
        val manager = activity.getSystemService(LocationManager::class.java) ?: return finish(request, "unavailable")
        val wanted = if (grant == "granted") listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            else listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER)
        val providers = wanted.filter { runCatching { manager.isProviderEnabled(it) }.getOrDefault(false) }
        val provider = providers.firstOrNull() ?: return finish(request, "unavailable")
        val now = System.currentTimeMillis()
        val cached = providers.mapNotNull { runCatching { manager.getLastKnownLocation(it) }.getOrNull() }
            .filter { DevicePolicy.fresh(it.time, now) }
            .maxWithOrNull(compareBy<Location> { it.time }.thenByDescending { if (it.hasAccuracy()) it.accuracy else Float.MAX_VALUE })
        if (cached != null) return finish(request, grant, cached)

        val cancel = CancellationSignal()
        signal = cancel
        timeout = Runnable { finish(request, "unavailable") }.also { main.postDelayed(it, request.timeoutMs) }
        try {
            LocationManagerCompat.getCurrentLocation(manager, provider, cancel, activity.mainExecutor) { fix ->
                val current = permission()
                when {
                    current == "denied" -> finish(request, current)
                    current != grant || fix == null -> finish(request, "unavailable")
                    else -> finish(request, current, fix)
                }
            }
        } catch (_: Exception) {
            finish(request, "unavailable")
        }
    }

    fun dispose() {
        pending = null
        signal?.cancel()
        signal = null
        timeout?.let(main::removeCallbacks)
        timeout = null
    }

    private fun finish(request: Request, state: String, fix: Location? = null) {
        if (pending !== request) return
        dispose()
        request.reply.success(JSONObject().apply {
            put("state", state)
            if (fix != null) put("fix", JSONObject().apply {
                put("latitude", fix.latitude)
                put("longitude", fix.longitude)
                put("accuracy", if (fix.hasAccuracy()) fix.accuracy else JSONObject.NULL)
                put("timestamp", fix.time)
            })
        })
    }

    private data class Request(val reply: DeviceReply, val timeoutMs: Long)

    companion object {
        private const val LOCATION_PERMISSION = 603
    }
}
