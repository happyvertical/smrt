package com.happyvertical.smrt.capacitor.app;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONException;

/**
 * Unified Android device features plugin (#6569, slice U5):
 * <ul>
 *   <li>Camera photo saved to durable app storage (never a data URL in JS memory).</li>
 *   <li>Video capture written directly to a file path on disk (never bridged as bytes).</li>
 *   <li>Location with explicit {@code granted}, {@code approximate}, and {@code denied} states.</li>
 *   <li>File picker and SAF folder/card-reader/USB picker ({@code ACTION_OPEN_DOCUMENT_TREE})
 *       streaming files into durable app storage without bridging file bytes.</li>
 *   <li>Share via {@link SmrtDeviceFileProvider}.</li>
 * </ul>
 */
@CapacitorPlugin(
    name = "SmrtDevice",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
        @Permission(alias = "location", strings = {
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
        }),
        @Permission(alias = "audio", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class SmrtDevicePlugin extends Plugin {

    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private File pendingCaptureFile;
    private String pendingCaptureMime;
    private String pendingCaptureSource;
    private boolean pendingComputeSha256 = true;

    private File mediaDir() throws IOException {
        File dir = new File(getContext().getFilesDir(), DevicePolicy.MEDIA_DIR_NAME);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("Unable to create media directory.");
        }
        return dir;
    }

    private String fileProviderAuthority() {
        return getContext().getPackageName() + ".smrt.device.fileprovider";
    }

    private String isoNow() {
        return formatIso(System.currentTimeMillis());
    }

    private String formatIso(long epochMs) {
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        return fmt.format(new Date(epochMs));
    }

    private String sha256Of(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[DevicePolicy.STREAM_BUFFER_BYTES];
            int read;
            while ((read = in.read(buffer)) != -1) {
                digest.update(buffer, 0, read);
            }
        }
        return DevicePolicy.hex(digest.digest());
    }

    private JSObject fileRef(File file, String name, String mimeType, String source, String sha256, String relativePath) {
        JSObject obj = new JSObject();
        obj.put("id", file.getName());
        obj.put("uri", Uri.fromFile(file).toString());
        obj.put("name", DevicePolicy.sanitizeFileName(name, file.getName()));
        obj.put("mimeType", mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType);
        obj.put("size", file.length());
        obj.put("createdAt", isoNow());
        obj.put("source", source);
        if (sha256 != null) {
            obj.put("sha256", sha256);
        }
        if (relativePath != null) {
            obj.put("relativePath", relativePath);
        }
        return obj;
    }

    @PluginMethod
    public void capturePhoto(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "photoPermissionCallback");
            return;
        }
        launchMediaCapture(call, MediaStore.ACTION_IMAGE_CAPTURE, "photo", "jpg", "image/jpeg", "camera-photo");
    }

    @PermissionCallback
    private void photoPermissionCallback(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.reject("Camera permission denied.");
            return;
        }
        launchMediaCapture(call, MediaStore.ACTION_IMAGE_CAPTURE, "photo", "jpg", "image/jpeg", "camera-photo");
    }

    @PluginMethod
    public void captureVideo(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "videoPermissionCallback");
            return;
        }
        launchMediaCapture(call, MediaStore.ACTION_VIDEO_CAPTURE, "video", "mp4", "video/mp4", "camera-video");
    }

    @PermissionCallback
    private void videoPermissionCallback(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.reject("Camera permission denied.");
            return;
        }
        launchMediaCapture(call, MediaStore.ACTION_VIDEO_CAPTURE, "video", "mp4", "video/mp4", "camera-video");
    }

    private void launchMediaCapture(PluginCall call, String action, String prefix, String ext, String mime, String source) {
        try {
            File target = new File(mediaDir(), DevicePolicy.createCaptureFileName(prefix, ext));
            Uri outputUri = FileProvider.getUriForFile(getContext(), fileProviderAuthority(), target);
            pendingCaptureFile = target;
            pendingCaptureMime = mime;
            pendingCaptureSource = source;
            pendingComputeSha256 = call.getBoolean("computeSha256", true);

            Intent intent = new Intent(action);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, outputUri);
            intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (MediaStore.ACTION_VIDEO_CAPTURE.equals(action)) {
                Integer maxDuration = call.getInt("maxDurationSeconds");
                if (maxDuration != null && maxDuration > 0) {
                    intent.putExtra(MediaStore.EXTRA_DURATION_LIMIT, maxDuration);
                }
            }
            startActivityForResult(call, intent, "mediaCaptureCallback");
        } catch (Exception e) {
            pendingCaptureFile = null;
            call.reject("Unable to launch capture.");
        }
    }

    @ActivityCallback
    private void mediaCaptureCallback(PluginCall call, ActivityResult result) {
        File file = pendingCaptureFile;
        String mime = pendingCaptureMime;
        String source = pendingCaptureSource;
        boolean computeSha = pendingComputeSha256;
        pendingCaptureFile = null;

        if (call == null) {
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || file == null || !file.isFile() || file.length() == 0) {
            if (file != null) {
                file.delete();
            }
            call.reject("Capture cancelled.");
            return;
        }
        IO.execute(() -> {
            try {
                String sha = computeSha ? sha256Of(file) : null;
                call.resolve(fileRef(file, file.getName(), mime, source, sha, null));
            } catch (Exception e) {
                call.reject("Failed to finalize captured file.");
            }
        });
    }

    @PluginMethod
    public void getLocation(PluginCall call) {
        String state = currentLocationPermission();
        if ("denied".equals(state)) {
            requestPermissionForAlias("location", call, "locationPermissionCallback");
            return;
        }
        resolveLocation(call, state);
    }

    @PermissionCallback
    private void locationPermissionCallback(PluginCall call) {
        resolveLocation(call, currentLocationPermission());
    }

    private String currentLocationPermission() {
        boolean fine = getPermissionState("location") == PermissionState.GRANTED
                && androidx.core.content.ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
                        == android.content.pm.PackageManager.PERMISSION_GRANTED;
        boolean coarse = androidx.core.content.ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
        return DevicePolicy.classifyLocationPermission(fine, coarse);
    }

    @SuppressWarnings("MissingPermission")
    private void resolveLocation(PluginCall call, String permissionState) {
        JSObject deniedResponse = new JSObject();
        if ("denied".equals(permissionState)) {
            deniedResponse.put("status", "denied");
            deniedResponse.put("permission", "denied");
            call.resolve(deniedResponse);
            return;
        }
        LocationManager manager = (LocationManager) getContext().getSystemService(android.content.Context.LOCATION_SERVICE);
        if (manager == null) {
            deniedResponse.put("status", "denied");
            deniedResponse.put("permission", "denied");
            call.resolve(deniedResponse);
            return;
        }
        boolean highAccuracy = Boolean.TRUE.equals(call.getBoolean("highAccuracy", true))
                && "granted".equals(permissionState);
        Integer rawTimeout = call.getInt("timeoutMs");
        long timeoutMs = DevicePolicy.clampLocationTimeoutMs(rawTimeout == null ? null : rawTimeout.longValue());

        String provider = selectLocationProvider(manager, highAccuracy);
        if (provider == null) {
            Location cached = findFreshCachedLocation(manager);
            if (cached != null) {
                call.resolve(locationResponse(cached, permissionState));
            } else {
                call.reject("Location unavailable.");
            }
            return;
        }

        Handler mainHandler = new Handler(Looper.getMainLooper());
        AtomicBoolean settled = new AtomicBoolean(false);
        Runnable resolveFallback = () -> {
            if (!settled.compareAndSet(false, true)) {
                return;
            }
            Location cached = findFreshCachedLocation(manager);
            if (cached != null) {
                call.resolve(locationResponse(cached, permissionState));
            } else {
                call.reject("Location unavailable.");
            }
        };

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            CancellationSignal cancellation = new CancellationSignal();
            Runnable timeout = () -> {
                cancellation.cancel();
                resolveFallback.run();
            };
            mainHandler.postDelayed(timeout, timeoutMs);
            try {
                manager.getCurrentLocation(provider, cancellation, getContext().getMainExecutor(), (location) -> {
                    mainHandler.removeCallbacks(timeout);
                    if (location != null) {
                        if (settled.compareAndSet(false, true)) {
                            call.resolve(locationResponse(location, permissionState));
                        }
                    } else {
                        resolveFallback.run();
                    }
                });
            } catch (Exception e) {
                mainHandler.removeCallbacks(timeout);
                resolveFallback.run();
            }
            return;
        }

        LocationListener[] listenerRef = new LocationListener[1];
        Runnable timeout = () -> {
            if (listenerRef[0] != null) {
                manager.removeUpdates(listenerRef[0]);
            }
            resolveFallback.run();
        };
        LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                mainHandler.removeCallbacks(timeout);
                manager.removeUpdates(this);
                if (location != null && settled.compareAndSet(false, true)) {
                    call.resolve(locationResponse(location, permissionState));
                } else {
                    resolveFallback.run();
                }
            }

            @Override
            public void onStatusChanged(String p, int status, Bundle extras) {}

            @Override
            public void onProviderEnabled(String p) {}

            @Override
            public void onProviderDisabled(String p) {}
        };
        listenerRef[0] = listener;
        mainHandler.postDelayed(timeout, timeoutMs);
        try {
            requestLegacySingleUpdate(manager, provider, listener);
        } catch (Exception e) {
            mainHandler.removeCallbacks(timeout);
            resolveFallback.run();
        }
    }

    @SuppressWarnings({"MissingPermission", "deprecation"})
    private void requestLegacySingleUpdate(LocationManager manager, String provider, LocationListener listener) {
        manager.requestSingleUpdate(provider, listener, Looper.getMainLooper());
    }

    private String selectLocationProvider(LocationManager manager, boolean highAccuracy) {
        List<String> enabled = manager.getProviders(true);
        if (highAccuracy && enabled.contains(LocationManager.GPS_PROVIDER)) {
            return LocationManager.GPS_PROVIDER;
        }
        if (enabled.contains(LocationManager.NETWORK_PROVIDER)) {
            return LocationManager.NETWORK_PROVIDER;
        }
        if (enabled.contains(LocationManager.GPS_PROVIDER)) {
            return LocationManager.GPS_PROVIDER;
        }
        return enabled.isEmpty() ? null : enabled.get(0);
    }

    @SuppressWarnings("MissingPermission")
    private Location findFreshCachedLocation(LocationManager manager) {
        long now = System.currentTimeMillis();
        Location best = null;
        for (String provider : manager.getProviders(true)) {
            Location candidate = manager.getLastKnownLocation(provider);
            if (candidate == null
                    || !DevicePolicy.isFreshLocation(candidate.getTime(), now, DevicePolicy.MAX_CACHED_LOCATION_AGE_MS)) {
                continue;
            }
            if (best == null || DevicePolicy.isBetterLocation(
                    candidate.getTime(),
                    candidate.getAccuracy(),
                    candidate.hasAccuracy(),
                    best.getTime(),
                    best.getAccuracy(),
                    best.hasAccuracy())) {
                best = candidate;
            }
        }
        return best;
    }

    private JSObject locationResponse(Location location, String permissionState) {
        JSObject response = new JSObject();
        response.put("status", "ok");
        response.put("permission", permissionState);
        response.put("latitude", location.getLatitude());
        response.put("longitude", location.getLongitude());
        response.put("accuracyMeters", location.hasAccuracy() ? location.getAccuracy() : JSObject.NULL);
        response.put("timestamp", formatIso(location.getTime()));
        return response;
    }

    @PluginMethod
    public void pickFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, call.getBoolean("multiple", true));
        startActivityForResult(call, intent, "pickFilesCallback");
    }

    @ActivityCallback
    private void pickFilesCallback(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject empty = new JSObject();
            empty.put("files", new JSArray());
            call.resolve(empty);
            return;
        }
        Intent data = result.getData();
        List<Uri> uris = new ArrayList<>();
        if (data.getClipData() != null) {
            for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                uris.add(data.getClipData().getItemAt(i).getUri());
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        List<String> accept = stringList(call.getArray("accept"));
        boolean computeSha = call.getBoolean("computeSha256", true);
        IO.execute(() -> {
            JSArray files = new JSArray();
            for (Uri uri : uris) {
                if (DevicePolicy.isDataUri(uri.toString())) {
                    continue;
                }
                try {
                    String mime = getContext().getContentResolver().getType(uri);
                    if (!DevicePolicy.matchesMimeAccept(mime, accept)) {
                        continue;
                    }
                    files.put(copyUriToMedia(uri, mime, "file-picker", null, computeSha));
                } catch (Exception ignored) {
                    // Skip unreadable entries rather than dropping the entire selection.
                }
            }
            JSObject response = new JSObject();
            response.put("files", files);
            call.resolve(response);
        });
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "pickFolderCallback");
    }

    @ActivityCallback
    private void pickFolderCallback(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject empty = new JSObject();
            empty.put("folderName", "folder");
            empty.put("files", new JSArray());
            empty.put("skippedCount", 0);
            call.resolve(empty);
            return;
        }
        Uri treeUri = result.getData().getData();
        List<String> accept = stringList(call.getArray("accept"));
        boolean recursive = call.getBoolean("recursive", true);
        boolean computeSha = call.getBoolean("computeSha256", true);
        IO.execute(() -> {
            JSArray files = new JSArray();
            int[] skipped = new int[]{0};
            String rootId = DocumentsContract.getTreeDocumentId(treeUri);
            String folderName = DevicePolicy.sanitizeFileName(rootId, "folder");
            walkTree(treeUri, rootId, "", accept, recursive, computeSha, files, skipped);
            JSObject response = new JSObject();
            response.put("folderName", folderName);
            response.put("files", files);
            response.put("skippedCount", skipped[0]);
            call.resolve(response);
        });
    }

    private void walkTree(
            Uri treeUri,
            String documentId,
            String prefix,
            List<String> accept,
            boolean recursive,
            boolean computeSha,
            JSArray files,
            int[] skipped) {
        ContentResolver resolver = getContext().getContentResolver();
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, documentId);
        String[] projection = new String[]{
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        };
        try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
            if (cursor == null) {
                return;
            }
            while (cursor.moveToNext()) {
                String childId = cursor.getString(0);
                String name = DevicePolicy.sanitizeFileName(cursor.getString(1), "");
                String mime = cursor.getString(2);
                if (name.isEmpty()) {
                    skipped[0] += 1;
                    continue;
                }
                String rel = DevicePolicy.sanitizeRelativePath(prefix.isEmpty() ? name : prefix + "/" + name);
                if (rel == null) {
                    skipped[0] += 1;
                    continue;
                }
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    if (recursive) {
                        walkTree(treeUri, childId, rel, accept, true, computeSha, files, skipped);
                    }
                    continue;
                }
                if (!DevicePolicy.matchesMimeAccept(mime, accept)) {
                    skipped[0] += 1;
                    continue;
                }
                Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childId);
                try {
                    files.put(copyUriToMedia(docUri, mime, "folder-import", rel, computeSha));
                } catch (Exception e) {
                    skipped[0] += 1;
                }
            }
        }
    }

    private JSObject copyUriToMedia(Uri uri, String mimeType, String source, String relativePath, boolean computeSha) throws Exception {
        String displayName = queryDisplayName(uri);
        String safeName = DevicePolicy.sanitizeFileName(displayName, "import.bin");
        int dot = safeName.lastIndexOf('.');
        String ext = dot > 0 ? safeName.substring(dot + 1) : "bin";
        File target = new File(mediaDir(), DevicePolicy.createCaptureFileName("import", ext));
        MessageDigest digest = computeSha ? MessageDigest.getInstance("SHA-256") : null;
        try (InputStream in = getContext().getContentResolver().openInputStream(uri);
             FileOutputStream out = new FileOutputStream(target)) {
            if (in == null) {
                throw new IOException("Unable to open selected file stream.");
            }
            byte[] buffer = new byte[DevicePolicy.STREAM_BUFFER_BYTES];
            int read;
            while ((read = in.read(buffer)) != -1) {
                if (digest != null) {
                    digest.update(buffer, 0, read);
                }
                out.write(buffer, 0, read);
            }
        } catch (Exception e) {
            target.delete();
            throw e;
        }
        String sha = digest == null ? null : DevicePolicy.hex(digest.digest());
        return fileRef(target, safeName, mimeType, source, sha, relativePath);
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                return cursor.getString(0);
            }
        }
        return uri.getLastPathSegment();
    }

    private List<String> stringList(JSArray array) {
        if (array == null) {
            return null;
        }
        List<String> out = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            try {
                out.add(array.getString(i));
            } catch (JSONException ignored) {
                // Ignore malformed entries.
            }
        }
        return out;
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        String id = call.getString("id");
        if (id == null || id.isEmpty()) {
            call.reject("Missing file id.");
            return;
        }
        try {
            File base = mediaDir();
            File target = new File(base, DevicePolicy.sanitizeFileName(id, ""));
            if (!DevicePolicy.isWithinDirectory(base, target)) {
                call.reject("Invalid file id.");
                return;
            }
            if (target.exists()) {
                target.delete();
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Unable to delete file.");
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_SEND);
        String text = call.getString("text");
        String url = call.getString("url");
        String title = call.getString("title");
        String fileId = call.getString("fileId");
        try {
            if (fileId != null && !fileId.isEmpty()) {
                File base = mediaDir();
                File target = new File(base, DevicePolicy.sanitizeFileName(fileId, ""));
                if (!DevicePolicy.isWithinDirectory(base, target) || !target.isFile()) {
                    call.reject("File not found.");
                    return;
                }
                Uri content = FileProvider.getUriForFile(getContext(), fileProviderAuthority(), target);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_STREAM, content);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                intent.setType("text/plain");
            }
            if (title != null) {
                intent.putExtra(Intent.EXTRA_SUBJECT, title);
            }
            String body = text != null ? (url != null ? text + "\n" + url : text) : url;
            if (body != null) {
                intent.putExtra(Intent.EXTRA_TEXT, body);
            }
            Intent chooser = Intent.createChooser(intent, title != null ? title : "Share");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            }
            getContext().startActivity(chooser);
            JSObject result = new JSObject();
            result.put("shared", true);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Unable to share content.");
        }
    }
}
