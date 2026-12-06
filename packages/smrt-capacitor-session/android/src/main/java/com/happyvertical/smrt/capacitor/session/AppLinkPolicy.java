package com.happyvertical.smrt.capacitor.session;

import java.net.URI;
import java.util.Locale;

/**
 * Decides whether an incoming VIEW link may be loaded into the WebView (#5361).
 * Pure Java so it is tested without Android.
 *
 * A link is accepted on the configured server origin when its path matches a
 * prefix in {@code plugins.SmrtSession.links} or a literal path in
 * {@code plugins.SmrtSession.exactLinks}. These checks apply even when an
 * explicit intent reaches the activity without going through its App Link filters.
 */
final class AppLinkPolicy {

    private AppLinkPolicy() {}

    /** Lower-cased scheme://host[:port] with the default port dropped, or null. */
    static String origin(URI uri) {
        if (uri == null || uri.getScheme() == null || uri.getHost() == null) {
            return null;
        }
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("https") && !scheme.equals("http")) {
            return null;
        }
        int port = uri.getPort();
        boolean defaultPort = port == -1 || (scheme.equals("https") && port == 443) || (scheme.equals("http") && port == 80);
        return scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT) + (defaultPort ? "" : ":" + port);
    }

    private static URI parse(String url) {
        if (url == null) {
            return null;
        }
        try {
            return URI.create(url);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** A listed prefix in canonical form ("/a/b", no trailing slash), or null when unusable. */
    static String prefix(String raw) {
        if (raw == null) {
            return null;
        }
        String p = raw.trim();
        if (!p.startsWith("/") || p.contains("?") || p.contains("#")) {
            return null;
        }
        while (p.length() > 1 && p.endsWith("/")) {
            p = p.substring(0, p.length() - 1);
        }
        return p;
    }

    /**
     * The link to load, unchanged (query and fragment kept), or null when it is
     * not allowed. {@code prefixes} null or empty means the host did not opt in.
     */
    static String accept(String link, String serverUrl, Iterable<String> prefixes) {
        if (prefixes == null) {
            return null;
        }
        URI uri = parse(link == null ? null : link.trim());
        URI server = parse(serverUrl == null ? null : serverUrl.trim());
        String linkOrigin = origin(uri);
        if (linkOrigin == null || uri.getRawUserInfo() != null || !linkOrigin.equals(origin(server))) {
            return null;
        }
        String rawPath = uri.getRawPath();
        if (rawPath == null || rawPath.isEmpty()) {
            rawPath = "/";
        }
        // An encoded slash or dot could hide a traversal from the segment check.
        String lower = rawPath.toLowerCase(Locale.ROOT);
        if (lower.contains("%2f") || lower.contains("%5c") || lower.contains("%2e") || rawPath.contains("\\")) {
            return null;
        }
        if (!stablePath(uri, rawPath)) {
            return null;
        }
        for (String raw : prefixes) {
            String p = prefix(raw);
            if (p == null) {
                continue;
            }
            if (p.equals("/") || rawPath.equals(p) || rawPath.startsWith(p + "/")) {
                return link.trim();
            }
        }
        return null;
    }

    /** Match either allowlist. Existing prefix entries still permit descendants. */
    static String accept(String link, String serverUrl, Iterable<String> prefixes, Iterable<String> exactLinks) {
        String exact = acceptExact(link, serverUrl, exactLinks);
        return exact != null ? exact : accept(link, serverUrl, prefixes);
    }

    private static String acceptExact(String link, String serverUrl, Iterable<String> exactLinks) {
        if (exactLinks == null) {
            return null;
        }
        URI uri = parse(link);
        String linkOrigin = exactOrigin(uri);
        if (linkOrigin == null || !linkOrigin.equals(exactOrigin(parse(serverUrl)))) {
            return null;
        }
        String path = uri.getRawPath();
        // Percent escapes and Unicode could be interpreted differently by the WebView or server.
        if (!path.startsWith("/") || path.contains("%") || path.chars().anyMatch(ch -> ch > 127)
                || !stablePath(uri, path)) {
            return null;
        }
        for (String exactPath : exactLinks) {
            if (path.equals(exactPath)) {
                return link;
            }
        }
        return null;
    }

    private static String exactOrigin(URI uri) {
        String origin = origin(uri);
        if (origin == null || uri.getRawUserInfo() != null || uri.getPort() > 65535 || uri.getRawAuthority().endsWith(":")) {
            return null;
        }
        return origin;
    }

    private static boolean stablePath(URI uri, String path) {
        String normalized = uri.normalize().getRawPath();
        if (normalized == null || normalized.isEmpty()) {
            normalized = "/";
        }
        // Any "." or ".." segment is refused outright, even if normalize() leaves it.
        return path.equals(normalized) && !path.contains("/../") && !path.endsWith("/..")
                && !path.contains("/./") && !path.endsWith("/.");
    }
}
