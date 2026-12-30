package com.happyvertical.smrt.capacitor.app;

import java.io.File;
import java.io.IOException;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Pure policy rules for {@link SmrtDevicePlugin} (#6569, slice U5).
 * Tested with plain Java (no Android SDK required).
 */
final class DevicePolicy {

    static final String MEDIA_DIR_NAME = "smrt-media";
    static final int STREAM_BUFFER_BYTES = 64 * 1024;
    static final long DEFAULT_LOCATION_TIMEOUT_MS = 15_000L;
    static final long MIN_LOCATION_TIMEOUT_MS = 1_000L;
    static final long MAX_LOCATION_TIMEOUT_MS = 60_000L;
    static final long MAX_CACHED_LOCATION_AGE_MS = 60_000L;

    private DevicePolicy() {}

    /** Clamp caller-supplied location timeout into {@code [1000, 60000]} ms. */
    static long clampLocationTimeoutMs(Long requested) {
        if (requested == null || requested <= 0) {
            return DEFAULT_LOCATION_TIMEOUT_MS;
        }
        return Math.max(MIN_LOCATION_TIMEOUT_MS, Math.min(MAX_LOCATION_TIMEOUT_MS, requested));
    }

    /** True only when a location fix timestamp is valid, not unreasonably future, and within {@code maxAgeMs}. */
    static boolean isFreshLocation(long fixTimeMs, long nowMs, long maxAgeMs) {
        if (fixTimeMs <= 0 || maxAgeMs < 0) {
            return false;
        }
        long ageMs = nowMs - fixTimeMs;
        return ageMs >= -30_000L && ageMs <= maxAgeMs;
    }

    /** Prefer the fresher fix first; break ties within 10s by better (smaller) accuracy. */
    static boolean isBetterLocation(
            long candidateTimeMs,
            float candidateAccuracy,
            boolean candidateHasAccuracy,
            long currentTimeMs,
            float currentAccuracy,
            boolean currentHasAccuracy) {
        long timeDelta = candidateTimeMs - currentTimeMs;
        if (timeDelta > 10_000L) {
            return true;
        }
        if (timeDelta < -10_000L) {
            return false;
        }
        if (candidateHasAccuracy && currentHasAccuracy) {
            return candidateAccuracy < currentAccuracy;
        }
        return candidateHasAccuracy && !currentHasAccuracy;
    }

    /** Strip path separators and control characters from a file name. */
    static String sanitizeFileName(String raw, String fallback) {
        String candidate = raw == null ? "" : raw;
        int slash = Math.max(candidate.lastIndexOf('/'), candidate.lastIndexOf('\\'));
        if (slash >= 0) {
            candidate = candidate.substring(slash + 1);
        }
        StringBuilder clean = new StringBuilder();
        for (int i = 0; i < candidate.length(); i++) {
            char ch = candidate.charAt(i);
            if (ch >= 0x20 && ch != 0x7f) {
                clean.append(ch);
            }
        }
        String trimmed = clean.toString().trim();
        if (trimmed.isEmpty() || ".".equals(trimmed) || "..".equals(trimmed)) {
            return fallback;
        }
        return trimmed.length() > 200 ? trimmed.substring(0, 200) : trimmed;
    }

    /** Return a normalized relative path for folder/card-reader imports, or null if unsafe. */
    static String sanitizeRelativePath(String raw) {
        if (raw == null || raw.indexOf('\0') >= 0 || raw.indexOf('\\') >= 0) {
            return null;
        }
        String trimmed = raw.trim();
        while (trimmed.startsWith("/")) {
            trimmed = trimmed.substring(1);
        }
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        if (trimmed.isEmpty()) {
            return null;
        }
        String[] parts = trimmed.split("/", -1);
        StringBuilder out = new StringBuilder();
        for (String part : parts) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) {
                return null;
            }
            if (out.length() > 0) {
                out.append('/');
            }
            out.append(part);
        }
        return out.toString();
    }

    /** Verify {@code candidate} resolves strictly inside {@code baseDir} (no symlink/traversal escape). */
    static boolean isWithinDirectory(File baseDir, File candidate) {
        if (baseDir == null || candidate == null) {
            return false;
        }
        try {
            String basePath = baseDir.getCanonicalPath();
            String targetPath = candidate.getCanonicalPath();
            String prefix = basePath.endsWith(File.separator) ? basePath : basePath + File.separator;
            return targetPath.startsWith(prefix);
        } catch (IOException e) {
            return false;
        }
    }

    /** Map Android fine/coarse location grants to the unified permission state. */
    static String classifyLocationPermission(boolean fineGranted, boolean coarseGranted) {
        if (fineGranted) {
            return "granted";
        }
        if (coarseGranted) {
            return "approximate";
        }
        return "denied";
    }

    /** Match a MIME type against optional accept patterns (e.g. {@code image/*}). */
    static boolean matchesMimeAccept(String mimeType, List<String> accept) {
        if (accept == null || accept.isEmpty()) {
            return true;
        }
        String normalized = mimeType == null ? "" : mimeType.trim().toLowerCase(Locale.ROOT);
        for (String rawPattern : accept) {
            if (rawPattern == null) {
                continue;
            }
            String pattern = rawPattern.trim().toLowerCase(Locale.ROOT);
            if (pattern.isEmpty() || "*/*".equals(pattern)) {
                return true;
            }
            if (pattern.endsWith("/*")) {
                if (normalized.startsWith(pattern.substring(0, pattern.length() - 1))) {
                    return true;
                }
            } else if (normalized.equals(pattern)) {
                return true;
            }
        }
        return false;
    }

    /** Reject {@code data:} URIs so raw media bytes are never bridged inline. */
    static boolean isDataUri(String uri) {
        return uri != null && uri.trim().toLowerCase(Locale.ROOT).startsWith("data:");
    }

    /** Create a collision-free durable file name inside app media storage. */
    static String createCaptureFileName(String prefix, String extension) {
        String safePrefix = sanitizeFileName(prefix, "media").replaceAll("[^a-zA-Z0-9_-]", "");
        String safeExt = sanitizeFileName(extension, "bin").replaceAll("[^a-zA-Z0-9]", "");
        return (safePrefix.isEmpty() ? "media" : safePrefix)
                + "-"
                + UUID.randomUUID()
                + "."
                + (safeExt.isEmpty() ? "bin" : safeExt);
    }

    /** Lower-case hex encoding for SHA-256 digests. */
    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            out.append(String.format("%02x", b));
        }
        return out.toString();
    }
}
