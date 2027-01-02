package com.happyvertical.smrt.androidhost

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import java.io.File

/**
 * Where the owner's data is: on this phone, or on a computer this phone shows.
 *
 * The choice is read and written in the app's main process only, because
 * Android does not keep preferences in step between processes.
 */
internal enum class Place {
    PHONE,
    COMPUTER,
    ;

    fun open(from: Context) {
        val activity = if (this == PHONE) HostActivity::class.java else ComputerActivity::class.java
        from.startActivity(Intent(from, activity).addFlags(FRESH))
    }

    companion object {
        /** The other place's activity closes, and with it its server. */
        private const val FRESH = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
        private const val KEY = "place"

        private fun preferences(context: Context) = context.getSharedPreferences("host", Context.MODE_PRIVATE)

        fun choose(context: Context, place: Place) =
            preferences(context).edit().putString(KEY, place.name).apply()

        /** From the launcher. True when `host` is not the one to show. */
        fun start(host: Activity): Boolean {
            val computer = host.packageManager.getApplicationInfo(host.packageName, PackageManager.GET_META_DATA)
                .metaData?.getBoolean("com.happyvertical.smrt.android.computer") == true
            if (!computer) {
                runCatching {
                    val shortcuts = host.getSystemService(ShortcutManager::class.java)
                    shortcuts.removeDynamicShortcuts(listOf(KEY))
                    if (shortcuts.pinnedShortcuts.any { it.id == KEY && it.isEnabled }) {
                        shortcuts.disableShortcuts(listOf(KEY))
                    }
                }
                return false
            }
            offerShortcut(host)
            val saved = preferences(host).getString(KEY, null)
            val used = File(host.dataDir, "smrt/data").list().orEmpty().isNotEmpty()
            return when (ComputerPolicy.place(saved, used)) {
                PHONE -> false
                COMPUTER -> true.also { host.startActivity(Intent(host, ComputerActivity::class.java)) }
                null -> true.also { host.startActivity(Intent(host, StartActivity::class.java)) }
            }
        }

        /** The app's pages are its own, so the way back to the choice is here. */
        private fun offerShortcut(context: Context) {
            val shortcut = ShortcutInfo.Builder(context, KEY)
                .setShortLabel(context.getString(R.string.place_shortcut))
                .setIcon(Icon.createWithResource(context, R.mipmap.ic_launcher))
                .setIntent(Intent(context, StartActivity::class.java).setAction(Intent.ACTION_MAIN))
                .build()
            runCatching {
                val shortcuts = context.getSystemService(ShortcutManager::class.java)
                shortcuts.enableShortcuts(listOf(KEY))
                shortcuts.dynamicShortcuts = listOf(shortcut)
            }
        }
    }
}
