// Adapted from happyvertical/smrt#6667 by Will Griffin (d7dda245ab).
package com.happyvertical.smrt.androidhost;

import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Pure rules for the media upload queue (#6664): which URLs may be called and
 * which may receive the bearer, part arithmetic, and what a server status
 * means. Tested with plain Java (no Android SDK required).
 */
final class UploadPolicy {

    static final String STATE_QUEUED = "queued";
    static final String STATE_SENDING = "sending";
    static final String STATE_VERIFYING = "verifying";
    static final String STATE_WAITING = "waiting";
    static final String STATE_NEEDS_SIGN_IN = "needs-sign-in";
    static final String STATE_DONE = "done";
    static final String STATE_FAILED = "failed";
    static final String STATE_CANCELLED = "cancelled";

    static final String UPLOAD_ID_TOKEN = "{uploadId}";
    static final String UPLOADS_DIR_NAME = "smrt-uploads";
    /** Parts signed per request: few enough to send before their URLs expire on a slow link. */
    static final int SIGN_BATCH = 4;
    /** A signed URL this close to its end is signed again instead of used. */
    static final int SIGN_MARGIN_SECONDS = 30;
    static final int DEFAULT_URL_LIFETIME_SECONDS = 300;
    /** S3's ceiling for one part; a larger answer is a server mistake. */
    static final long MAX_PART_BYTES = 5L * 1024 * 1024 * 1024;
    static final int MAX_PARTS = 10_000;
    static final int STREAM_BUFFER_BYTES = 256 * 1024;

    private static final Pattern CAPTURE_ID = Pattern.compile("^[A-Za-z0-9._-]{1,64}$");
    private static final Pattern FILE_ID = Pattern.compile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
    private static final Pattern SHA256_HEX = Pattern.compile("^[0-9a-f]{64}$");
    private static final List<String> FORBIDDEN_PART_HEADERS =
        Arrays.asList("authorization", "cookie", "cookie2", "proxy-authorization", "host", "content-length", "transfer-encoding");
    private static final String[] URL_KEYS = { "statusUrl", "signPartsUrl", "commitUrl" };

    private UploadPolicy() {}

    static boolean isValidCaptureId(String id) {
        return id != null && CAPTURE_ID.matcher(id).matches();
    }

    static boolean isValidFileId(String value) {
        return value != null && FILE_ID.matcher(value).matches();
    }

    static boolean isSha256Hex(String value) {
        return value != null && SHA256_HEX.matcher(value).matches();
    }

    /** States that still have work to do when the app opens. */
    static boolean isUnfinished(String state) {
        return STATE_QUEUED.equals(state)
            || STATE_SENDING.equals(state)
            || STATE_VERIFYING.equals(state)
            || STATE_WAITING.equals(state);
    }

    static boolean isFinal(String state) {
        return STATE_DONE.equals(state) || STATE_FAILED.equals(state) || STATE_CANCELLED.equals(state);
    }

    private static URI parse(String raw, String label, boolean allowInsecure) {
        if (raw == null || raw.isEmpty()) {
            throw new IllegalArgumentException(label + " is required.");
        }
        URI uri;
        try {
            uri = new URI(raw);
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException(label + " is not a valid URL.");
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!"https".equals(scheme) && !(allowInsecure && "http".equals(scheme))) {
            throw new IllegalArgumentException(label + " must use https.");
        }
        if (uri.getHost() == null || uri.getHost().isEmpty()) {
            throw new IllegalArgumentException(label + " must name a host.");
        }
        if (uri.getRawFragment() != null) {
            throw new IllegalArgumentException(label + " must not carry a fragment.");
        }
        if (uri.getRawUserInfo() != null) {
            throw new IllegalArgumentException(label + " must not carry credentials.");
        }
        return uri;
    }

    /** Scheme, host and port: where a bearer may go. */
    static String origin(URI uri) {
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        int port = uri.getPort();
        int defaultPort = "https".equals(scheme) ? 443 : 80;
        return scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT)
            + (port == -1 || port == defaultPort ? "" : ":" + port);
    }

    /**
     * Check the protocol packaged by the app. Every API URL must share
     * the origin of {@code createUrl}, so the bearer has exactly one destination.
     * Returns that origin.
     */
    static String validateProtocol(Map<String, Object> protocol, boolean allowInsecure) {
        if (protocol == null) {
            throw new IllegalArgumentException("protocol is required.");
        }
        String origin = origin(parse(UploadJson.string(protocol.get("createUrl")), "createUrl", allowInsecure));
        List<String> keys = new ArrayList<>(Arrays.asList(URL_KEYS));
        if (protocol.get("abortUrl") != null) {
            keys.add("abortUrl");
        }
        for (String key : keys) {
            String template = UploadJson.string(protocol.get(key));
            if (template == null || !template.contains(UPLOAD_ID_TOKEN)) {
                throw new IllegalArgumentException(key + " must contain " + UPLOAD_ID_TOKEN + ".");
            }
            // Two different stand-ins: an upload ID inside the host would give two origins.
            if (!origin.equals(origin(parse(fillUploadId(template, "x"), key, allowInsecure)))
                || !origin.equals(origin(parse(fillUploadId(template, "y-1"), key, allowInsecure)))) {
                throw new IllegalArgumentException(key + " must share the origin of createUrl.");
            }
        }
        if (protocol.containsKey("tokenKey")) {
            throw new IllegalArgumentException("Upload credentials come from the native session.");
        }
        Object fields = protocol.get("createFields");
        if (fields != null) {
            Map<String, Object> map = UploadJson.object(fields);
            if (map == null) {
                throw new IllegalArgumentException("createFields must be an object.");
            }
            for (Object value : map.values()) {
                if (!(value instanceof String || value instanceof Number || value instanceof Boolean)) {
                    throw new IllegalArgumentException("createFields values must be strings, numbers or booleans.");
                }
            }
        }
        return origin;
    }

    /** True when {@code url} is on the API origin, the only place a bearer is sent. */
    static boolean isApiUrl(String url, String apiOrigin, boolean allowInsecure) {
        try {
            return apiOrigin != null && apiOrigin.equals(origin(parse(url, "url", allowInsecure)));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /** A part URL may be any https host, but never carries credentials. */
    static boolean isAllowedPartUrl(String url, boolean allowInsecure) {
        try {
            parse(url, "url", allowInsecure);
            return true;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /** Headers a server may not set on a part request. */
    static boolean isForbiddenPartHeader(String name) {
        if (name == null) return true;
        String key = name.trim().toLowerCase(Locale.ROOT);
        return FORBIDDEN_PART_HEADERS.contains(key) || key.startsWith("x-forwarded-");
    }

    static String fillUploadId(String template, String uploadId) {
        return template.replace(UPLOAD_ID_TOKEN, percentEncode(uploadId));
    }

    static String percentEncode(String value) {
        StringBuilder out = new StringBuilder();
        for (byte b : value.getBytes(StandardCharsets.UTF_8)) {
            int c = b & 0xff;
            boolean plain = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
                || c == '-' || c == '.' || c == '_' || c == '~';
            if (plain) {
                out.append((char) c);
            } else {
                out.append('%').append(String.format(Locale.ROOT, "%02X", c));
            }
        }
        return out.toString();
    }

    /** Whether the server's part size is usable for a file of this size. */
    static boolean isUsablePartSize(long sizeBytes, long partSize) {
        if (sizeBytes <= 0 || partSize <= 0 || partSize > MAX_PART_BYTES) {
            return false;
        }
        return (sizeBytes - 1) / partSize < MAX_PARTS;
    }

    static int partCount(long sizeBytes, long partSize) {
        return (int) ((sizeBytes - 1) / partSize) + 1;
    }

    /** Offset of a 1-based part. */
    static long partOffset(long partSize, int partNumber) {
        return (partNumber - 1L) * partSize;
    }

    /** Length of a 1-based part; only the last part is shorter. */
    static long partLength(long sizeBytes, long partSize, int partNumber) {
        return Math.min(partSize, sizeBytes - partOffset(partSize, partNumber));
    }

    /** The parts 1..count the server does not hold, in order. */
    static List<Integer> missingParts(int count, List<Object> received) {
        boolean[] held = new boolean[count + 1];
        if (received != null) {
            for (Object item : received) {
                long number = UploadJson.whole(item, -1);
                if (number >= 1 && number <= count) {
                    held[(int) number] = true;
                }
            }
        }
        List<Integer> missing = new ArrayList<>();
        for (int n = 1; n <= count; n++) {
            if (!held[n]) {
                missing.add(n);
            }
        }
        return missing;
    }

    /**
     * What a server status word means: {@code uploading}, {@code verifying},
     * {@code complete} or {@code failed}. An unknown word counts as uploading.
     */
    static String classifyStatus(String status, Map<String, Object> statuses) {
        for (String kind : new String[] { "complete", "failed", "verifying", "uploading" }) {
            List<Object> words = statuses == null ? null : UploadJson.list(statuses.get(kind));
            if (words == null) {
                words = defaultWords(kind);
            }
            if (status != null && words.contains(status)) {
                return kind;
            }
        }
        return "uploading";
    }

    private static List<Object> defaultWords(String kind) {
        switch (kind) {
            case "complete": return Arrays.<Object>asList("complete");
            case "failed": return Arrays.<Object>asList("failed", "aborted");
            case "verifying": return Arrays.<Object>asList("verifying");
            default: return Arrays.<Object>asList("uploading");
        }
    }

    /**
     * HTTP answers worth trying again later. A 409 is one only for commit
     * (parts still missing); for create it means another file holds the capture ID.
     */
    static boolean isRetryableStatus(int code, boolean conflictIsRetryable) {
        return code >= 500 || code == 408 || code == 425 || code == 429 || (conflictIsRetryable && code == 409);
    }

    /** Whether a signed URL obtained {@code ageSeconds} ago may still start a transfer. */
    static boolean isSignedUrlFresh(long ageSeconds, long lifetimeSeconds) {
        long lifetime = lifetimeSeconds > 0 ? lifetimeSeconds : DEFAULT_URL_LIFETIME_SECONDS;
        return ageSeconds >= 0 && ageSeconds < Math.max(1, lifetime - SIGN_MARGIN_SECONDS);
    }
}
