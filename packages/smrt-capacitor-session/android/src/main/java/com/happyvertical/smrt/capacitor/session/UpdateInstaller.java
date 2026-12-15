package com.happyvertical.smrt.capacitor.session;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import com.getcapacitor.Logger;

/**
 * Downloads an APK into app cache, checks its SHA-256 and opens the system
 * package installer (#5908). Android only; the policy lives in
 * {@link UpdatePolicy}.
 *
 * Nothing is handed to a browser or left to a file association: the installer
 * is started with an explicit {@code ACTION_VIEW} on a FileProvider
 * {@code content://} URI of this plugin's own provider, the APK MIME type and
 * a read grant, pinned to a system package that handles it.
 */
final class UpdateInstaller {

    static final String APK_MIME = "application/vnd.android.package-archive";
    static final String CACHE_DIR = "smrt-updates";

    private static final String TAG = "SmrtSession";

    /** An error whose message is safe to hand to the web page. */
    static final class UpdateException extends IOException {
        UpdateException(String message) {
            super(message);
        }
    }

    private UpdateInstaller() {}

    static String authority(Context context) {
        return context.getPackageName() + ".smrt.session.fileprovider";
    }

    /** Opens "Install unknown apps" for this app when it may not install packages yet. */
    static boolean ensureMayInstall(Context context) {
        // The per-app "Install unknown apps" gate exists from API 26; below it the system install screen asks.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.getPackageManager().canRequestPackageInstalls()) {
            return true;
        }
        Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()));
        allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(allow);
        return false;
    }

    /**
     * Downloads {@code url} (already accepted by UpdatePolicy), verifies its digest and its
     * package identity, and returns the file. The caller must hold the single in-flight slot:
     * only files other than the target are removed first.
     */
    static File download(Context context, String url, String sha256, int build) throws Exception {
        File dir = new File(context.getCacheDir(), CACHE_DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new UpdateException("No room to save the update.");
        }
        String name = "update-" + build + ".apk";
        File part = new File(dir, name + ".part");
        File apk = new File(dir, name);
        long deadline = System.nanoTime() + UpdatePolicy.DEADLINE_MS * 1_000_000L;
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        try {
            int code = connection.getResponseCode();
            if (code != 200) {
                Logger.warn(TAG, "update download answered " + code);
                throw new UpdateException("The update could not be downloaded.");
            }
            if (!"https".equals(connection.getURL().getProtocol())) {
                throw new UpdateException("The update could not be downloaded.");
            }
            if (connection.getContentLengthLong() > UpdatePolicy.MAX_BYTES) {
                throw new UpdateException("The update is larger than expected.");
            }
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long total = 0;
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    total += read;
                    if (total > UpdatePolicy.MAX_BYTES) {
                        throw new UpdateException("The update is larger than expected.");
                    }
                    if (System.nanoTime() > deadline) {
                        throw new UpdateException("The update took too long to download.");
                    }
                    digest.update(buffer, 0, read);
                    out.write(buffer, 0, read);
                }
            }
            if (!UpdatePolicy.matches(sha256, digest.digest())) {
                throw new UpdateException("The downloaded update is damaged. Try again.");
            }
            verifyIdentity(context, part, build);
            // Only now (a verified download in hand) drop leftovers: other .part files and older builds.
            // A previously opened APK of the same or a newer build is never touched.
            File[] old = dir.listFiles();
            if (old != null) {
                for (File file : old) {
                    if (!file.equals(part) && !file.equals(apk) && (file.getName().endsWith(".part") || olderBuild(file.getName(), build))) {
                        file.delete();
                    }
                }
            }
            apk.delete();
            if (!part.renameTo(apk)) {
                throw new UpdateException("No room to save the update.");
            }
            return apk;
        } catch (Exception error) {
            part.delete();
            throw error;
        } finally {
            connection.disconnect();
        }
    }

    private static boolean olderBuild(String fileName, int build) {
        if (!fileName.startsWith("update-") || !fileName.endsWith(".apk")) {
            return false;
        }
        try {
            return Long.parseLong(fileName.substring("update-".length(), fileName.length() - ".apk".length())) < build;
        } catch (NumberFormatException e) {
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    private static long versionOf(PackageInfo info) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
    }

    @SuppressWarnings("deprecation")
    private static Set<String> certsOf(PackageInfo info) throws Exception {
        Signature[] signatures = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.signingInfo != null) {
            signatures = info.signingInfo.getApkContentsSigners();
        }
        if (signatures == null) {
            // API 28-32 may leave signingInfo null for an archive; GET_SIGNATURES fills this.
            signatures = info.signatures;
        }
        Set<String> certs = new HashSet<>();
        if (signatures != null) {
            for (Signature signature : signatures) {
                certs.add(UpdatePolicy.hex(MessageDigest.getInstance("SHA-256").digest(signature.toByteArray())));
            }
        }
        return certs;
    }

    /** Requires the archive to be this app, the requested newer build, signed like the installed app. */
    @SuppressWarnings("deprecation")
    static void verifyIdentity(Context context, File apk, int build) throws Exception {
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? (PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES)
                : PackageManager.GET_SIGNATURES;
        PackageInfo archive = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        PackageInfo installed = pm.getPackageInfo(context.getPackageName(), flags);
        String problem = archive == null
                ? "archive could not be parsed"
                : UpdateIdentity.problem(
                        context.getPackageName(),
                        archive.packageName,
                        versionOf(archive),
                        build,
                        versionOf(installed),
                        certsOf(archive),
                        certsOf(installed));
        if (problem != null) {
            Logger.warn(TAG, "update refused: " + problem);
            throw new UpdateException("That update is not for this app.");
        }
    }

    private static final List<String> PREFERRED_INSTALLERS = java.util.Arrays.asList(
            "com.google.android.packageinstaller", "com.android.packageinstaller", "com.google.android.permissioncontroller");

    private static boolean isSystem(ResolveInfo info) {
        return info.activityInfo != null && (info.activityInfo.applicationInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
    }

    /** Starts the system installer on the verified file. */
    static void open(Context context, File apk) throws UpdateException {
        Uri content = FileProvider.getUriForFile(context, authority(context), apk);
        Intent install = new Intent(Intent.ACTION_VIEW);
        install.setDataAndType(content, APK_MIME);
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        PackageManager pm = context.getPackageManager();
        String target = null;
        for (ResolveInfo handler : pm.queryIntentActivities(install, 0)) {
            if (!isSystem(handler) || !PREFERRED_INSTALLERS.contains(handler.activityInfo.packageName)) {
                continue;
            }
            target = handler.activityInfo.packageName;
            break;
        }
        if (target == null) {
            ResolveInfo chosen = pm.resolveActivity(install, PackageManager.MATCH_DEFAULT_ONLY);
            if (chosen != null && isSystem(chosen)) {
                target = chosen.activityInfo.packageName;
            }
        }
        if (target == null) {
            throw new UpdateException("This device has no system installer for the update.");
        }
        install.setPackage(target);
        context.startActivity(install);
    }
}
