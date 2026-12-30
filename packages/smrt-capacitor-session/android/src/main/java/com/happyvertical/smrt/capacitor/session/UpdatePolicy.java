package com.happyvertical.smrt.capacitor.session;

import java.net.URI;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Pure rules for in-app APK updates (#5908, #6569), tested without Android.
 *
 * An update URL is accepted only when it is https, on the trusted update origin
 * ({@code server.url}'s origin for live-site shells, or
 * {@code plugins.SmrtSession.updateOrigin} for bundled shells with no
 * {@code server.url}), and under a path the host listed in
 * {@code plugins.SmrtSession.updates} (path-prefix and traversal rules are
 * {@link AppLinkPolicy}'s). The expected SHA-256 must be 64 hex digits; the
 * downloaded file's digest must equal it.
 */
final class UpdatePolicy {

    private static final Pattern SHA256 = Pattern.compile("^[0-9a-fA-F]{64}$");
    static final long MAX_BYTES = 300L * 1024 * 1024;
    static final long DEADLINE_MS = 10L * 60 * 1000;
    static final List<String> DEFAULT_BUNDLED_APP_ORIGINS =
            Arrays.asList("https://localhost", "capacitor://localhost");

    private UpdatePolicy() {}

    /**
     * Resolve the trusted https update origin: {@code server.url} when present
     * (live-site shell), otherwise the explicitly configured
     * {@code plugins.SmrtSession.updateOrigin} (bundled shell). Returns null if
     * neither is valid.
     */
    static String resolveUpdateOrigin(String serverUrl, String configuredUpdateOrigin) {
        if (serverUrl != null && !serverUrl.trim().isEmpty()) {
            return serverUrl.trim();
        }
        if (configuredUpdateOrigin == null || configuredUpdateOrigin.trim().isEmpty()) {
            return null;
        }
        try {
            URI uri = URI.create(configuredUpdateOrigin.trim());
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!"https".equals(scheme) || uri.getHost() == null || uri.getRawUserInfo() != null
                    || uri.getRawQuery() != null || uri.getRawFragment() != null) {
                return null;
            }
            String path = uri.getRawPath();
            if (path != null && !path.isEmpty() && !"/".equals(path)) {
                return null;
            }
            return AppLinkPolicy.origin(uri);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** Normalized origin for a bundled shell page (`https://`, `http://`, or `capacitor://`). */
    static String bundledPageOrigin(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        try {
            URI uri = URI.create(raw.trim());
            if (uri.getScheme() == null || uri.getHost() == null || uri.getRawUserInfo() != null) {
                return null;
            }
            String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
            if (!"https".equals(scheme) && !"capacitor".equals(scheme) && !"http".equals(scheme)) {
                return null;
            }
            int port = uri.getPort();
            boolean defaultPort = port == -1
                    || ("https".equals(scheme) && port == 443)
                    || ("http".equals(scheme) && port == 80);
            return scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT) + (defaultPort ? "" : ":" + port);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /**
     * Whether the WebView's current page may trigger {@code installUpdate}:
     * on {@code server.url}'s origin for live-site shells, or on an allowed
     * bundled app origin ({@code appOrigins}, defaulting to
     * {@link #DEFAULT_BUNDLED_APP_ORIGINS}) when {@code server.url} is absent
     * and {@code configuredUpdateOrigin} is valid.
     */
    static boolean pageAllowed(
            String currentUrl,
            String serverUrl,
            String configuredUpdateOrigin,
            Iterable<String> appOrigins) {
        if (serverUrl != null && !serverUrl.trim().isEmpty()) {
            return sameOrigin(currentUrl, serverUrl);
        }
        if (resolveUpdateOrigin(null, configuredUpdateOrigin) == null) {
            return false;
        }
        String pageOrigin = bundledPageOrigin(currentUrl);
        if (pageOrigin == null) {
            return false;
        }
        List<String> allowed = new ArrayList<>();
        if (appOrigins != null) {
            for (String candidate : appOrigins) {
                if (candidate == null || candidate.trim().equals("*")) {
                    continue;
                }
                String normalized = bundledPageOrigin(candidate);
                if (normalized != null && !normalized.startsWith("http://")) {
                    allowed.add(normalized);
                }
            }
        }
        Iterable<String> effective = allowed.isEmpty() ? DEFAULT_BUNDLED_APP_ORIGINS : allowed;
        for (String entry : effective) {
            if (pageOrigin.equals(entry)) {
                return true;
            }
        }
        return false;
    }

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
