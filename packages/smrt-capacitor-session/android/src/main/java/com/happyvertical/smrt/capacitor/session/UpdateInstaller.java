package com.happyvertical.smrt.capacitor.session;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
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
import java.util.List;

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

    private UpdateInstaller() {}

    static String authority(Context context) {
        return context.getPackageName() + ".smrt.session.fileprovider";
    }

    /** Opens "Install unknown apps" for this app when it may not install packages yet. */
    static boolean ensureMayInstall(Context context) {
        if (context.getPackageManager().canRequestPackageInstalls()) {
            return true;
        }
        Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()));
        allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(allow);
        return false;
    }

    /** Downloads {@code url} (already accepted by UpdatePolicy) and verifies it; deletes the file on any failure. */
    static File download(Context context, String url, String sha256, int build) throws Exception {
        File dir = new File(context.getCacheDir(), CACHE_DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("No room to save the update.");
        }
        File[] old = dir.listFiles();
        if (old != null) {
            for (File file : old) {
                file.delete();
            }
        }
        File apk = new File(dir, "update-" + build + ".apk");
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        try {
            if (connection.getResponseCode() != 200) {
                throw new IOException("The update could not be downloaded (" + connection.getResponseCode() + ").");
            }
            if (!"https".equals(connection.getURL().getProtocol())) {
                throw new IOException("The update was not served over https.");
            }
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long total = 0;
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    total += read;
                    if (total > UpdatePolicy.MAX_BYTES) {
                        throw new IOException("The update is larger than expected.");
                    }
                    digest.update(buffer, 0, read);
                    out.write(buffer, 0, read);
                }
            }
            if (!UpdatePolicy.matches(sha256, digest.digest())) {
                throw new IOException("The downloaded update is damaged. Try again.");
            }
            return apk;
        } catch (Exception error) {
            apk.delete();
            throw error;
        } finally {
            connection.disconnect();
        }
    }

    /** Starts the system installer on the verified file. */
    static void open(Context context, File apk) {
        Uri content = FileProvider.getUriForFile(context, authority(context), apk);
        Intent install = new Intent(Intent.ACTION_VIEW);
        install.setDataAndType(content, APK_MIME);
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        List<ResolveInfo> handlers = context.getPackageManager().queryIntentActivities(install, 0);
        for (ResolveInfo handler : handlers) {
            if ((handler.activityInfo.applicationInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0) {
                install.setPackage(handler.activityInfo.packageName);
                break;
            }
        }
        context.startActivity(install);
    }
}
