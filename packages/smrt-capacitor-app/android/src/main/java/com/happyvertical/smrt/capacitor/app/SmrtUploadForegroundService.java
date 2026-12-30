package com.happyvertical.smrt.capacitor.app;

import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Sends the upload queue on Android 13 and earlier, where there is no
 * user-initiated data transfer job (#6664). A {@code dataSync} foreground
 * service keeps the process alive while it sends and retries by itself for a
 * while after a dropped connection.
 *
 * Limits: if Android kills the process the upload continues only when the app
 * is opened again. This path has not been run on a device.
 */
public class SmrtUploadForegroundService extends Service {

    private static final int MAX_RETRIES = 20;
    private final AtomicBoolean stopped = new AtomicBoolean();
    private boolean running;
    private boolean again;
    private volatile long lastShown;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(SmrtUploads.NOTIFICATION_ID, SmrtUploads.notification(this, null),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(SmrtUploads.NOTIFICATION_ID, SmrtUploads.notification(this, null));
            }
        } catch (RuntimeException e) {
            // Started from the background, or the permission was removed by the host.
            stopSelf();
            return START_NOT_STICKY;
        }
        synchronized (this) {
            if (running) {
                // Make the running thread look at the queue again before it stops.
                again = true;
                return START_NOT_STICKY;
            }
            running = true;
        }
        final NotificationManager notifications = getSystemService(NotificationManager.class);
        SmrtUploads.watchFromService(record -> {
            long now = System.currentTimeMillis();
            if (stopped.get() || notifications == null || now - lastShown < 2_000L
                || !UploadPolicy.STATE_SENDING.equals(record.get("state"))) {
                return;
            }
            lastShown = now;
            notifications.notify(SmrtUploads.NOTIFICATION_ID, SmrtUploads.notification(this, record));
        });
        final UploadRunner runner = SmrtUploads.runner(this);
        new Thread(() -> {
            try {
                while (true) {
                    long wait = 10_000L;
                    for (int attempt = 0; attempt <= MAX_RETRIES && !stopped.get(); attempt++) {
                        if (runner.drain(stopped::get) != UploadRunner.Result.RETRY) {
                            break;
                        }
                        try {
                            Thread.sleep(wait);
                        } catch (InterruptedException e) {
                            break;
                        }
                        wait = Math.min(300_000L, wait * 2);
                    }
                    synchronized (this) {
                        if (again && !stopped.get()) {
                            // A start arrived while the queue was being finished.
                            again = false;
                            continue;
                        }
                        running = false;
                        break;
                    }
                }
            } finally {
                synchronized (this) {
                    running = false;
                }
                SmrtUploads.watchFromService(null);
                stopForeground(true);
                stopSelf();
            }
        }, "smrt-upload-service").start();
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopped.set(true);
        SmrtUploads.watchFromService(null);
        SmrtUploads.runner(this).interrupt();
        super.onDestroy();
    }
}
