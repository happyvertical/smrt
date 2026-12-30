package com.happyvertical.smrt.capacitor.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.File;
import java.util.Map;

/**
 * Process-wide pieces of the upload queue (#6664): the one runner, how it is
 * started in the background, and the notification shown while it sends.
 *
 * Android 14 and later: a user-initiated data transfer job. An earlier
 * prototype of that mechanism, tested on one Android 15 phone, kept sending
 * with the app hidden, the screen off and the phone in doze, and the system
 * restarted it after a dropped connection and a killed process. This class has
 * not itself been run on a device. Older Android: a {@code dataSync}
 * foreground service.
 */
final class SmrtUploads {

    static final int JOB_ID = 0x534d5255;
    static final int NOTIFICATION_ID = 0x534d5255;
    static final String CHANNEL_ID = "smrt_uploads";

    /** Hears about every change; set by the plugin while a WebView is alive. */
    interface Watcher {
        void changed(Map<String, Object> record);
    }

    private static UploadRunner runner;
    private static UploadStore store;
    private static volatile Watcher pluginWatcher;
    private static volatile Watcher serviceWatcher;

    private SmrtUploads() {}

    static void watchFromPlugin(Watcher watcher) {
        pluginWatcher = watcher;
    }

    static void watchFromService(Watcher watcher) {
        serviceWatcher = watcher;
    }

    static File mediaDir(Context context) {
        return new File(context.getFilesDir(), DevicePolicy.MEDIA_DIR_NAME);
    }

    /** Plain http is for a debuggable build talking to a development server. */
    static boolean allowInsecure(Context context) {
        return (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    static synchronized UploadStore store(Context context) {
        if (store == null) {
            store = new UploadStore(new File(context.getApplicationContext().getFilesDir(), UploadPolicy.UPLOADS_DIR_NAME));
        }
        return store;
    }

    static synchronized UploadRunner runner(Context context) {
        if (runner == null) {
            final Context app = context.getApplicationContext();
            runner = new UploadRunner(store(app), mediaDir(app), allowInsecure(app), new UploadRunner.Host() {
                @Override
                public String token(String key) {
                    return UploadTokens.read(app, key);
                }

                @Override
                public void changed(Map<String, Object> record) {
                    // Showing progress must never be able to fail an upload.
                    for (Watcher watcher : new Watcher[] { pluginWatcher, serviceWatcher }) {
                        if (watcher == null) {
                            continue;
                        }
                        try {
                            watcher.changed(record);
                        } catch (RuntimeException ignored) {
                            // A WebView or a job that has gone away.
                        }
                    }
                }
            });
        }
        return runner;
    }

    static boolean hasUnfinished(Context context) {
        for (Map<String, Object> record : store(context).all()) {
            if (UploadPolicy.isUnfinished(UploadJson.string(record.get("state")))) {
                return true;
            }
        }
        return false;
    }

    /**
     * Start sending in the background if there is anything to send. Call while
     * the app is visible: Android refuses a user-initiated job, and a
     * foreground service, started from the background.
     *
     * @return {@code false} when the system refused to start it
     */
    static boolean kick(Context context) {
        Context app = context.getApplicationContext();
        if (!hasUnfinished(app) || runner(app).nudge()) {
            return true;
        }
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                long bytes = 0;
                for (Map<String, Object> record : store(app).all()) {
                    if (UploadPolicy.isUnfinished(UploadJson.string(record.get("state")))) {
                        bytes += Math.max(0, UploadJson.whole(record.get("sizeBytes"), 0)
                            - UploadJson.whole(record.get("bytesSent"), 0));
                    }
                }
                // Not persisted: after a reboot Android drops a user-initiated job
                // that is waiting to retry, so the app starts it again when it opens.
                JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(app, SmrtUploadJobService.class))
                    .setUserInitiated(true)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setEstimatedNetworkBytes(0, Math.max(1, bytes))
                    .setBackoffCriteria(10_000L, JobInfo.BACKOFF_POLICY_LINEAR)
                    .build();
                JobScheduler scheduler = app.getSystemService(JobScheduler.class);
                return scheduler != null && scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS;
            }
            ContextCompat.startForegroundService(app, new Intent(app, SmrtUploadForegroundService.class));
            return true;
        } catch (RuntimeException e) {
            // Missing permission, or the app is not visible.
            return false;
        }
    }

    static Notification notification(Context context, Map<String, Object> record) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null && Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.smrt_upload_channel_name),
                NotificationManager.IMPORTANCE_LOW));
        }
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setOngoing(true)
            .setOnlyAlertOnce(true);
        long size = record == null ? 0 : UploadJson.whole(record.get("sizeBytes"), 0);
        if (record == null || size <= 0) {
            builder.setContentTitle(context.getString(R.string.smrt_upload_notification_waiting));
            builder.setProgress(0, 0, true);
        } else {
            long sent = Math.max(0, Math.min(size, UploadJson.whole(record.get("bytesSent"), 0)));
            int percent = (int) (sent * 100 / size);
            builder.setContentTitle(context.getString(
                R.string.smrt_upload_notification_title,
                String.valueOf(record.get("fileName"))));
            builder.setContentText(percent + "%");
            builder.setProgress(100, percent, false);
        }
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launch != null) {
            builder.setContentIntent(PendingIntent.getActivity(
                context, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        return builder.build();
    }
}
