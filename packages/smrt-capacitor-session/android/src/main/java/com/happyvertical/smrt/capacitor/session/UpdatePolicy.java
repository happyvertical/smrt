package com.happyvertical.smrt.capacitor.session;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Pure rules for in-app APK updates (#5908), tested without Android.
 *
 * An update URL is accepted only when it is https, on {@code server.url}'s
 * origin, and under a path the host listed in {@code plugins.SmrtSession.updates}
 * (origin, path-prefix and traversal rules are {@link AppLinkPolicy}'s). The
 * expected SHA-256 must be 64 hex digits; the downloaded file's digest must
 * equal it.
 */
final class UpdatePolicy {

    private static final Pattern SHA256 = Pattern.compile("^[0-9a-fA-F]{64}$");
    static final long MAX_BYTES = 300L * 1024 * 1024;

    private UpdatePolicy() {}

    /** The URL to download, or null when it is not an allowed update URL. */
    static String accept(String url, String serverUrl, Iterable<String> updates) {
        if (url == null || !url.trim().toLowerCase(Locale.ROOT).startsWith("https://")) {
            return null;
        }
        return AppLinkPolicy.accept(url, serverUrl, updates);
    }

    /** Lower-case hex of a valid expected digest, or null. */
    static String normalizeSha256(String value) {
        return value != null && SHA256.matcher(value.trim()).matches() ? value.trim().toLowerCase(Locale.ROOT) : null;
    }

    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            out.append(String.format("%02x", b));
        }
        return out.toString();
    }

    /** Whether the computed digest equals the expected one (both hex, any case). */
    static boolean matches(String expected, byte[] actual) {
        String want = normalizeSha256(expected);
        return want != null && actual != null && want.equals(hex(actual));
    }
}
