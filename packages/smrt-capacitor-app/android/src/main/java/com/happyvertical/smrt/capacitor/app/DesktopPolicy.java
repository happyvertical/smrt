package com.happyvertical.smrt.capacitor.app;

import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;

/** Wire grammar shared by the Android bridge and its tests. */
final class DesktopPolicy {
    static final String PAIR_PATH = "/api/mobile/pair";
    private static final Pattern PATH = Pattern.compile(
            "/api/mobile(?:/[a-z0-9]+(?:-[a-z0-9]+)*)+(?:\\?[!-~]*)?");
    private static final Pattern ID = Pattern.compile("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}");
    private static final Pattern DEVICE_TOKEN = Pattern.compile("smrt_bundled_phone_[A-Za-z0-9_-]{43}");
    private static final List<String> METHODS = Arrays.asList("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE");
    private static final List<String> HEADERS = Arrays.asList("accept", "authorization", "content-type", "idempotency-key");

    private DesktopPolicy() {}

    static boolean isRequestPath(String path) {
        return path != null && path.length() <= 4096 &&
                PATH.matcher(path).matches() && !path.contains("#") && !path.contains("\\") &&
                !path.equals(PAIR_PATH) && !path.startsWith(PAIR_PATH + "?");
    }

    static boolean isId(String id) {
        return id != null && ID.matcher(id).matches();
    }

    static boolean isDeviceToken(String token) {
        return token != null && DEVICE_TOKEN.matcher(token).matches();
    }

    static boolean isMethod(String method) {
        return method != null && METHODS.contains(method);
    }

    static boolean isHeader(String name) {
        return HEADERS.contains(name);
    }
}
