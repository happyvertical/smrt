// Adapted from happyvertical/smrt#6667 by Will Griffin (d7dda245ab).
package com.happyvertical.smrt.androidhost;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.os.Build;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Sends the upload queue as an Android 14+ user-initiated data transfer job
 * (#6664). One job works through the whole queue; when it ends waiting for the
 * network, Android runs it again once a connection is back.
 */
public class SmrtUploadJobService extends JobService {

    private volatile AtomicBoolean stopped;
    private volatile UploadRunner activeRunner;
    private volatile long lastShown;

    @Override
    public boolean onStartJob(final JobParameters params) {
        if (Build.VERSION.SDK_INT < 34) {
            // Only scheduled on Android 14 and later.
            return false;
        }
        final AtomicBoolean stop = new AtomicBoolean();
        stopped = stop;
        // A user-initiated job must show a notification soon after it starts.
        setNotification(params, SmrtUploads.NOTIFICATION_ID, SmrtUploads.notification(this, null),
            JOB_END_NOTIFICATION_POLICY_REMOVE);
        SmrtUploads.watchFromService(record -> {
            long now = System.currentTimeMillis();
            if (stop.get() || now - lastShown < 2_000L
                || !UploadPolicy.STATE_SENDING.equals(record.get("state"))) {
                return;
            }
            lastShown = now;
            try {
                setNotification(params, SmrtUploads.NOTIFICATION_ID, SmrtUploads.notification(this, record),
                    JOB_END_NOTIFICATION_POLICY_REMOVE);
            } catch (RuntimeException ignored) {
                // The job ended between the check and the call.
            }
        });
        new Thread(() -> {
            UploadRunner.Result result = UploadRunner.Result.IDLE;
            try {
                UploadBinding binding = UploadRuntime.fromAssets(this,
                    params.getExtras().getString(SmrtUploads.DISPATCH_KEY));
                if (binding != null && !stop.get()) {
                    activeRunner = binding.getRunner();
                    result = activeRunner.drain(stop::get);
                }
            } finally {
                // After onStopJob the system has already been answered.
                if (!stop.get()) {
                    activeRunner = null;
                    SmrtUploads.watchFromService(null);
                    jobFinished(params, result == UploadRunner.Result.RETRY);
                }
            }
        }, "smrt-upload-job").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        AtomicBoolean stop = stopped;
        if (stop != null) {
            stop.set(true);
        }
        SmrtUploads.watchFromService(null);
        UploadRunner runner = activeRunner;
        activeRunner = null;
        if (runner != null) {
            // Disconnect can wait for an active socket operation.
            new Thread(runner.interruptTask(), "smrt-upload-stop").start();
        }
        return runner != null;
    }
}
