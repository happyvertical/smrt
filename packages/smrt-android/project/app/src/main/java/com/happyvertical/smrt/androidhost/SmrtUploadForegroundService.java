// Adapted from happyvertical/smrt#6667 by Will Griffin (d7dda245ab).
package com.happyvertical.smrt.androidhost;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Sends the upload queue on Android 13 and earlier, where there is no
 * user-initiated data transfer job (#6664). A {@code dataSync} foreground
 * service keeps the process alive while it sends, holds a partial wake lock so
 * the transfer goes on with the screen off, and retries by itself for a while
 * after a dropped connection.
 *
 * Limits: if Android kills the process the upload continues only when the app
 * is opened again. This path has not been run on a device.
 */
public class SmrtUploadForegroundService extends Service {

    private static final int MAX_RETRIES = 20;
    /** The wake lock is given back by this time even if something goes wrong. */
    private static final long WAKE_LOCK_MAX_MS = 6L * 60 * 60 * 1000;
    private final AtomicBoolean stopped = new AtomicBoolean();
    private final Object lock = new Object();
    private boolean running;
    private boolean again;
    private int lastStartId;
    private volatile String dispatchKey;
    private volatile long lastShown;
    private volatile UploadRunner activeRunner;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        synchronized (lock) {
            lastStartId = startId;
            dispatchKey = intent == null ? null : intent.getStringExtra(SmrtUploads.DISPATCH_KEY);
            try {
                startForeground(SmrtUploads.NOTIFICATION_ID, SmrtUploads.notification(this, null),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } catch (RuntimeException e) {
                // Started from the background, or the permission was removed by the host.
                if (!running) {
                    stopSelf(startId);
                }
                return START_NOT_STICKY;
            }
            if (running) {
                // Make the running thread look at the queue again before it stops.
                again = true;
                return START_NOT_STICKY;
            }
            running = true;
            again = false;
        }
        final NotificationManager notifications = getSystemService(NotificationManager.class);
        SmrtUploads.watchFromService(record -> {
            long now = System.currentTimeMillis();
            if (stopped.get() || notifications == null || now - lastShown < 2_000L
                || !UploadPolicy.STATE_SENDING.equals(record.get("state"))) {
                return;
            }
            lastShown = now;
            notifyProgress(notifications, record);
        });
        new Thread(this::work, "smrt-upload-service").start();
        return START_NOT_STICKY;
    }

    // Upload notifications are optional and can be revoked during a transfer.
    @SuppressLint("NotificationPermission")
    private void notifyProgress(NotificationManager manager, java.util.Map<String, Object> record) {
        if (Build.VERSION.SDK_INT >= 33
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        try {
            manager.notify(SmrtUploads.NOTIFICATION_ID, SmrtUploads.notification(this, record));
        } catch (SecurityException revoked) {
            // The notification permission may have changed since the check.
        }
    }

    private void work() {
        // Without a wake lock a foreground service still stops when the phone sleeps.
        PowerManager.WakeLock wakeLock = null;
        try {
            PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (power != null) {
                wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "smrt:upload");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(WAKE_LOCK_MAX_MS);
            }
        } catch (RuntimeException e) {
            // The host removed WAKE_LOCK: send anyway, while the phone is awake.
            wakeLock = null;
        }
        int finishedStartId = -1;
        try {
            while (true) {
                UploadBinding binding = UploadRuntime.fromAssets(this, dispatchKey);
                UploadRunner runner = binding == null ? null : binding.getRunner();
                activeRunner = runner;
                long wait = 10_000L;
                for (int attempt = 0; attempt <= MAX_RETRIES && !stopped.get(); attempt++) {
                    if (runner == null || runner.drain(stopped::get) != UploadRunner.Result.RETRY) {
                        break;
                    }
                    try {
                        Thread.sleep(wait);
                    } catch (InterruptedException e) {
                        break;
                    }
                    wait = Math.min(300_000L, wait * 2);
                }
                synchronized (lock) {
                    if (again && !stopped.get()) {
                        // A start arrived while the queue was being finished.
                        again = false;
                        continue;
                    }
                    // From here a new start begins its own thread.
                    running = false;
                    finishedStartId = lastStartId;
                    break;
                }
            }
        } finally {
            activeRunner = null;
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
            synchronized (lock) {
                if (finishedStartId == -1) {
                    // The drain itself broke.
                    running = false;
                    finishedStartId = lastStartId;
                }
                if (!running && finishedStartId == lastStartId) {
                    SmrtUploads.watchFromService(null);
                    stopForeground(STOP_FOREGROUND_REMOVE);
                    // Stops only if no newer start has arrived.
                    stopSelf(finishedStartId);
                }
            }
        }
    }

    @Override
    public void onDestroy() {
        stopped.set(true);
        SmrtUploads.watchFromService(null);
        UploadRunner runner = activeRunner;
        if (runner != null) {
            new Thread(runner.interruptTask(), "smrt-upload-stop").start();
        }
        super.onDestroy();
    }
}
