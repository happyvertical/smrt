// Adapted from happyvertical/smrt#6667 by Will Griffin (d7dda245ab).
package com.happyvertical.smrt.androidhost;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PersistableBundle;
import androidx.annotation.RequiresApi;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.Map;

/**
 * Process-wide pieces of the upload queue (#6664): the one runner, how it is
 * started in the background, and the notification shown while it sends.
 *
 * Android 14+ uses a user-initiated transfer job. Earlier supported Android
 * versions use a data-sync foreground service.
 */
final class SmrtUploads {

    static final int JOB_ID = 0x534d5255;
    static final int NOTIFICATION_ID = 0x534d5255;
    static final String CHANNEL_ID = "smrt_uploads";
    static final String DISPATCH_KEY = "smrt_upload_dispatch";

    interface Watcher {
        void changed(Map<String, Object> record);
    }

    private static volatile Watcher serviceWatcher;

    private SmrtUploads() {}

    static void watchFromService(Watcher watcher) {
        serviceWatcher = watcher;
    }

    static void changed(Map<String, Object> record) {
        Watcher watcher = serviceWatcher;
        if (watcher != null) {
            try {
                watcher.changed(record);
            } catch (RuntimeException ignored) {
                // A job ended before the notification was delivered.
            }
        }
    }

    static boolean hasUnfinished(UploadBinding binding) {
        for (Map<String, Object> record : binding.getStore().all()) {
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
    static boolean kick(Context context, UploadBinding binding) {
        Context app = context.getApplicationContext();
        if (!binding.active()) return false;
        if (!hasUnfinished(binding) || binding.getRunner().nudge()) {
            return true;
        }
        try {
            if (Build.VERSION.SDK_INT >= 34) return kickUserInitiated(app, binding);
            ContextCompat.startForegroundService(app, new Intent(app, SmrtUploadForegroundService.class)
                .putExtra(DISPATCH_KEY, binding.getDispatchKey()));
            return true;
        } catch (RuntimeException e) {
            // Missing permission, or the app is not visible.
            return false;
        }
    }

    // The APK builder declares this grant only for apps that opt into uploads.
    @RequiresApi(34)
    @SuppressLint("MissingPermission")
    private static boolean kickUserInitiated(Context app, UploadBinding binding) {
        if (app.checkSelfPermission(Manifest.permission.RUN_USER_INITIATED_JOBS)
            != PackageManager.PERMISSION_GRANTED) return false;
        long bytes = 0;
        for (Map<String, Object> record : binding.getStore().all()) {
            if (UploadPolicy.isUnfinished(UploadJson.string(record.get("state")))) {
                bytes += Math.max(0, UploadJson.whole(record.get("sizeBytes"), 0)
                    - UploadJson.whole(record.get("bytesSent"), 0));
            }
        }
        // Not persisted: after a reboot Android drops a user-initiated job
        // that is waiting to retry, so the app starts it again when it opens.
        PersistableBundle extras = new PersistableBundle();
        extras.putString(DISPATCH_KEY, binding.getDispatchKey());
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(app, SmrtUploadJobService.class))
            .setExtras(extras)
            .setUserInitiated(true)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setEstimatedNetworkBytes(0, Math.max(1, bytes))
            .setBackoffCriteria(10_000L, JobInfo.BACKOFF_POLICY_LINEAR)
            .build();
        JobScheduler scheduler = app.getSystemService(JobScheduler.class);
        return scheduler != null && scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS;
    }

    static Notification notification(Context context, Map<String, Object> record) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.createNotificationChannel(new NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.smrt_upload_channel_name),
                NotificationManager.IMPORTANCE_LOW));
        }
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        long size = record == null ? 0 : UploadJson.whole(record.get("sizeBytes"), 0);
        if (record == null || size <= 0) {
            builder.setContentTitle(context.getString(R.string.smrt_upload_notification_waiting));
            builder.setProgress(0, 0, true);
        } else {
            long sent = Math.max(0, Math.min(size, UploadJson.whole(record.get("bytesSent"), 0)));
            int percent = (int) (100.0 * sent / size);
            builder.setContentTitle(context.getString(R.string.smrt_upload_notification_title));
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
