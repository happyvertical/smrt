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

        check(ok("HTTPS://HEARTHED.ORG/download/android/a.apk", updates), "uppercase scheme and host");
        check(ok("https://hearthed.org:443/download/android/a.apk", updates), "explicit default port");
        check(!ok("https://hearthed.org:8443/download/android/a.apk", updates), "mismatched port");
        check(!ok("https://hearthed.org/download/android/%2e%2e/account", updates), "encoded dots");
        check(!ok("https://hearthed.org/download/android/%2E%2E/account", updates), "encoded dots upper case");
        check(!ok("https://hearthed.org/download/android%2fa.apk", updates), "encoded slash");
        check(!ok("https://hearthed.org/download/android\\..\\account", updates), "backslashes");
        check(!ok("https://hearthed.org/anything.apk", Collections.singletonList("/")), "a / entry is refused");
        check(!ok("https://hearthed.org/download/android/a.apk", java.util.Arrays.asList("/", "/other")), "a / entry among others grants nothing");
        check(ok("https://hearthed.org/download/android/a.apk", java.util.Arrays.asList("/", "/download/android")), "other entries still work beside /");
        check(ok("https://hearthed.org/download/android/a.apk?x=1#frag", updates), "query and fragment are kept");
        check(!ok("https://hearthed.org/download/android/../x.apk?y=/download/android/", updates), "traversal with a query");

        check(UpdatePolicy.sameOrigin("https://hearthed.org/lessons?a=1", "https://hearthed.org"), "page on the server origin");
        check(UpdatePolicy.sameOrigin("HTTPS://Hearthed.org:443/x", "https://hearthed.org/"), "origin compare ignores case and default port");
        check(!UpdatePolicy.sameOrigin("https://evil.test/", "https://hearthed.org"), "page on another origin");
        check(!UpdatePolicy.sameOrigin("http://hearthed.org/", "https://hearthed.org"), "page on another scheme");
        check(!UpdatePolicy.sameOrigin(null, "https://hearthed.org"), "no page");
        check(!UpdatePolicy.sameOrigin("about:blank", "https://hearthed.org"), "about:blank");
        check(!UpdatePolicy.sameOrigin("https://hearthed.org/", null), "no server url");

        // Bundled bearer-session shells (#6569): no server.url, explicit updateOrigin + appOrigins.
        check("https://api.example.test".equals(UpdatePolicy.resolveUpdateOrigin(null, "https://api.example.test/")), "bundled updateOrigin normalized");
        check(UpdatePolicy.resolveUpdateOrigin(null, "http://api.example.test") == null, "bundled updateOrigin rejects http");
        check(UpdatePolicy.resolveUpdateOrigin(null, "https://api.example.test/path") == null, "bundled updateOrigin rejects path");
        check(UpdatePolicy.resolveUpdateOrigin(null, "https://user@api.example.test") == null, "bundled updateOrigin rejects user info");
        check(UpdatePolicy.resolveUpdateOrigin("https://live.example.test", "https://api.example.test")
                .equals("https://live.example.test"), "live server.url takes precedence");
        check(UpdatePolicy.pageAllowed("https://localhost/app", null, "https://api.example.test", null), "bundled https://localhost allowed");
        check(UpdatePolicy.pageAllowed("capacitor://localhost/index.html", null, "https://api.example.test", null), "bundled capacitor://localhost allowed");
        check(!UpdatePolicy.pageAllowed("https://evil.example/app", null, "https://api.example.test", null), "bundled foreign page rejected");
        check(!UpdatePolicy.pageAllowed("https://localhost/app", null, null, null), "bundled without updateOrigin rejected");
        check(UpdatePolicy.pageAllowed("https://shell.example.test/", null, "https://api.example.test", Collections.singletonList("https://shell.example.test")), "custom bundled appOrigin allowed");
        check(!UpdatePolicy.pageAllowed("https://localhost/", null, "https://api.example.test", Collections.singletonList("https://shell.example.test")), "default origin excluded when custom appOrigins set");
        check(UpdatePolicy.accept("https://api.example.test/download/android/app-7.apk",
                UpdatePolicy.resolveUpdateOrigin(null, "https://api.example.test"), updates) != null, "bundled update URL accepted");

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
