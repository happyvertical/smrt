package com.happyvertical.smrt.capacitor.session;

import java.security.MessageDigest;
import java.util.Collections;
import java.util.List;

/** Plain-Java test (no JUnit, no Android): run by scripts/validate-plugin.mjs --test. */
public final class UpdatePolicyTest {

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    private static boolean ok(String url, List<String> updates) {
        return UpdatePolicy.accept(url, "https://hearthed.org", updates) != null;
    }

    public static void main(String[] args) throws Exception {
        List<String> updates = Collections.singletonList("/download/android");
        check(ok("https://hearthed.org/download/android/hearth-6.apk", updates), "a file under a listed path");
        check(ok("https://hearthed.org/download/android", updates), "the listed path itself");
        check(!ok("https://hearthed.org/download/android/hearth-6.apk", null), "no opt-in");
        check(!ok("https://hearthed.org/download/android/hearth-6.apk", Collections.emptyList()), "empty list");
        check(!ok("http://hearthed.org/download/android/a.apk", updates), "http is refused");
        check(UpdatePolicy.accept("http://localhost:3000/download/android/a.apk", "http://localhost:3000", updates) == null,
                "http is refused even when server.url is http");
        check(!ok("https://other.test/download/android/a.apk", updates), "another origin");
        check(!ok("https://evil@hearthed.org/download/android/a.apk", updates), "user info");
        check(!ok("https://hearthed.org/download/androidx/a.apk", updates), "segment boundary");
        check(!ok("https://hearthed.org/download/android/../account", updates), "traversal");
        check(!ok("https://hearthed.org/lessons", updates), "other path");
        check(!ok(null, updates), "null url");
        check(!ok("file:///data/a.apk", updates), "file scheme");

        String digest = "a".repeat(64);
        check(UpdatePolicy.normalizeSha256(digest.toUpperCase()).equals(digest), "digest lower-cased");
        check(UpdatePolicy.normalizeSha256("abc") == null, "short digest");
        check(UpdatePolicy.normalizeSha256(null) == null, "null digest");
        check(UpdatePolicy.normalizeSha256("g".repeat(64)) == null, "non-hex digest");
        byte[] bytes = "apk".getBytes("UTF-8");
        byte[] sum = MessageDigest.getInstance("SHA-256").digest(bytes);
        check(UpdatePolicy.matches(UpdatePolicy.hex(sum).toUpperCase(), sum), "matching digest, any case");
        check(!UpdatePolicy.matches(digest, sum), "different digest");
        check(!UpdatePolicy.matches("nope", sum), "invalid expected digest");
        System.out.println("UpdatePolicyTest: ok");
    }
}
