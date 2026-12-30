package com.happyvertical.smrt.capacitor.app;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Media upload queue for large files (#6664, slice U6 of #6569). The web layer
 * names a durable file by its ID and describes the server's upload API; the
 * file is sent from its path by {@link SmrtUploadJobService} (Android 14+) or
 * {@link SmrtUploadForegroundService}, with no WebView needed. File bytes and
 * the bearer never cross the bridge. Never logs a token or a signed URL.
 */
@CapacitorPlugin(name = "SmrtUpload")
public class SmrtUploadPlugin extends Plugin {

    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final String[] PUBLIC_KEYS = {
        "id", "fileId", "fileName", "sizeBytes", "state", "bytesSent", "partCount", "partsDone",
        "uploadId", "serverStatus", "message"
    };

    @Override
    public void load() {
        SmrtUploads.watchFromPlugin(record -> {
            JSObject event = new JSObject();
            event.put("upload", view(record));
            notifyListeners("uploadChanged", event);
        });
        IO.execute(() -> SmrtUploads.kick(getContext()));
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        // The app is visible: the one moment Android lets a stalled queue start again.
        IO.execute(() -> SmrtUploads.kick(getContext()));
    }

    @Override
    protected void handleOnDestroy() {
        SmrtUploads.watchFromPlugin(null);
        super.handleOnDestroy();
    }

    private static String iso(long epochMs) {
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        return fmt.format(new Date(epochMs));
    }

    /** What the web layer sees: no protocol, no hashes, no paths. */
    private static JSObject view(Map<String, Object> record) {
        JSObject out = new JSObject();
        for (String key : PUBLIC_KEYS) {
            Object value = record.get(key);
            if (value != null) {
                out.put(key, value);
            }
        }
        for (String key : new String[] { "bytesSent", "partCount", "partsDone" }) {
            if (!out.has(key)) {
                out.put(key, 0);
            }
        }
        out.put("createdAt", iso(UploadJson.whole(record.get("createdAtMs"), 0)));
        out.put("updatedAt", iso(UploadJson.whole(record.get("updatedAtMs"), 0)));
        return out;
    }

    private UploadStore store() {
        return SmrtUploads.store(getContext());
    }

    private String id(PluginCall call) {
        String id = call.getString("id");
        if (!UploadPolicy.isValidCaptureId(id)) {
            call.reject("Invalid upload id.");
            return null;
        }
        return id;
    }

    @PluginMethod
    public void enqueue(PluginCall call) {
        final String captureId = call.getString("captureId");
        final String fileId = call.getString("fileId");
        final String sha256 = call.getString("sha256");
        final JSObject protocolJson = call.getObject("protocol");
        if (!UploadPolicy.isValidCaptureId(captureId)) {
            call.reject("Invalid capture ID.");
            return;
        }
        if (fileId == null || fileId.isEmpty() || protocolJson == null) {
            call.reject("fileId and protocol are required.");
            return;
        }
        if (sha256 != null && !UploadPolicy.isSha256Hex(sha256)) {
            call.reject("Invalid SHA-256.");
            return;
        }
        IO.execute(() -> {
            try {
                Map<String, Object> protocol = UploadJson.parseObject(protocolJson.toString());
                UploadPolicy.validateProtocol(protocol, SmrtUploads.allowInsecure(getContext()));
                File base = SmrtUploads.mediaDir(getContext());
                File file = new File(base, DevicePolicy.sanitizeFileName(fileId, ""));
                if (!DevicePolicy.isWithinDirectory(base, file) || !file.isFile() || file.length() <= 0) {
                    call.reject("The file is not on this device.");
                    return;
                }
                Map<String, Object> existing = store().read(captureId);
                if (existing != null) {
                    if (!file.getName().equals(existing.get("fileId"))) {
                        call.reject("Another file already uses this capture ID.");
                        return;
                    }
                    SmrtUploads.kick(getContext());
                    JSObject result = new JSObject();
                    result.put("upload", view(existing));
                    call.resolve(result);
                    return;
                }
                long now = System.currentTimeMillis();
                Map<String, Object> record = new LinkedHashMap<>();
                record.put("id", captureId);
                record.put("fileId", file.getName());
                record.put("fileName", DevicePolicy.sanitizeFileName(call.getString("fileName"), file.getName()));
                String contentType = call.getString("contentType");
                record.put("contentType", contentType == null || contentType.isEmpty()
                    ? "application/octet-stream"
                    : contentType);
                record.put("sizeBytes", file.length());
                record.put("modifiedAtMs", file.lastModified());
                if (sha256 != null) {
                    record.put("sha256", sha256);
                }
                String capturedAt = call.getString("capturedAt");
                if (capturedAt != null && !capturedAt.isEmpty()) {
                    record.put("capturedAt", capturedAt);
                }
                record.put("protocol", protocol);
                record.put("state", UploadPolicy.STATE_QUEUED);
                record.put("bytesSent", 0L);
                record.put("partCount", 0L);
                record.put("partsDone", 0L);
                record.put("createdAtMs", now);
                record.put("updatedAtMs", now);
                store().write(record);
                if (!SmrtUploads.kick(getContext())) {
                    record = store().update(captureId, System.currentTimeMillis(), r -> {
                        r.put("state", UploadPolicy.STATE_WAITING);
                        r.put("message", "Android did not let the upload start. Open the app to try again.");
                        return true;
                    });
                }
                JSObject result = new JSObject();
                result.put("upload", view(record));
                call.resolve(result);
            } catch (IllegalArgumentException e) {
                call.reject(e.getMessage());
            } catch (IOException e) {
                call.reject("Unable to save the upload.");
            }
        });
    }

    @PluginMethod
    public void list(PluginCall call) {
        IO.execute(() -> {
            JSArray uploads = new JSArray();
            for (Map<String, Object> record : store().all()) {
                uploads.put(view(record));
            }
            JSObject result = new JSObject();
            result.put("uploads", uploads);
            call.resolve(result);
        });
    }

    private void requeue(String id, boolean signInOnly) {
        Map<String, Object> changed = store().update(id, System.currentTimeMillis(), r -> {
            String state = UploadJson.string(r.get("state"));
            boolean eligible = UploadPolicy.STATE_NEEDS_SIGN_IN.equals(state)
                || (!signInOnly && (UploadPolicy.STATE_FAILED.equals(state) || UploadPolicy.isUnfinished(state)));
            if (!eligible || UploadPolicy.STATE_SENDING.equals(state)) {
                return false;
            }
            r.put("state", UploadPolicy.STATE_QUEUED);
            r.remove("message");
            return true;
        });
        if (changed != null && UploadPolicy.STATE_QUEUED.equals(changed.get("state"))) {
            JSObject event = new JSObject();
            event.put("upload", view(changed));
            notifyListeners("uploadChanged", event);
        }
    }

    @PluginMethod
    public void resume(PluginCall call) {
        IO.execute(() -> {
            for (Map<String, Object> record : store().all()) {
                requeue(UploadJson.string(record.get("id")), true);
            }
            SmrtUploads.kick(getContext());
            call.resolve();
        });
    }

    @PluginMethod
    public void retry(PluginCall call) {
        final String id = id(call);
        if (id == null) {
            return;
        }
        IO.execute(() -> {
            requeue(id, false);
            SmrtUploads.kick(getContext());
            call.resolve();
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        final String id = id(call);
        if (id == null) {
            return;
        }
        IO.execute(() -> {
            Map<String, Object> record = store().cancel(id, System.currentTimeMillis());
            if (record != null && UploadPolicy.STATE_CANCELLED.equals(record.get("state"))) {
                UploadRunner runner = SmrtUploads.runner(getContext());
                runner.cancel(id);
                JSObject event = new JSObject();
                event.put("upload", view(record));
                notifyListeners("uploadChanged", event);
                call.resolve();
                // Network work stays off the queue the other calls wait on.
                new Thread(() -> runner.abortOnServer(record), "smrt-upload-abort").start();
                return;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        final String id = id(call);
        if (id == null) {
            return;
        }
        IO.execute(() -> {
            Map<String, Object> record = store().read(id);
            if (record != null && UploadPolicy.isFinal(UploadJson.string(record.get("state")))) {
                store().delete(id);
            }
            call.resolve();
        });
    }
}
