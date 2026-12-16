package com.happyvertical.smrt.capacitor.session;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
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
    static final long DEADLINE_MS = 10L * 60 * 1000;

    private UpdatePolicy() {}

    /** The URL to download, or null when it is not an allowed update URL. */
    static String accept(String url, String serverUrl, Iterable<String> updates) {
        if (url == null || !url.trim().toLowerCase(Locale.ROOT).startsWith("https://")) {
            return null;
        }
        if (updates == null) {
            return null;
        }
        // A "/" entry would make the whole origin an update source; refuse it.
        List<String> listed = new ArrayList<>();
        for (String raw : updates) {
            String p = AppLinkPolicy.prefix(raw);
            if (p != null && !p.equals("/")) {
                listed.add(raw);
            }
        }
        return AppLinkPolicy.accept(url, serverUrl, listed);
    }

    /** Whether the WebView's current page is on {@code server.url}'s origin. */
    static boolean sameOrigin(String currentUrl, String serverUrl) {
        try {
            String current = AppLinkPolicy.origin(currentUrl == null ? null : URI.create(currentUrl.trim()));
            return current != null && current.equals(AppLinkPolicy.origin(serverUrl == null ? null : URI.create(serverUrl.trim())));
        } catch (IllegalArgumentException e) {
            return false;
        }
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
