// Adapted from happyvertical/smrt#6667 by Will Griffin (d7dda245ab).
package com.happyvertical.smrt.androidhost;

import java.io.File;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Plain-Java test (no JUnit, no Android): run by scripts/validate-plugin.mjs --test. */
public final class UploadPolicyTest {

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    private static boolean refuses(Map<String, Object> protocol, boolean allowInsecure) {
        try {
            UploadPolicy.validateProtocol(protocol, allowInsecure);
            return false;
        } catch (IllegalArgumentException e) {
            return true;
        }
    }

    private static Map<String, Object> protocol(String base) {
        Map<String, Object> protocol = new LinkedHashMap<>();
        protocol.put("createUrl", base + "/uploads");
        protocol.put("statusUrl", base + "/uploads/{uploadId}");
        protocol.put("signPartsUrl", base + "/uploads/{uploadId}/parts");
        protocol.put("commitUrl", base + "/uploads/{uploadId}/commit");
        return protocol;
    }

    public static void main(String[] args) throws Exception {
        // JSON
        Map<String, Object> parsed = UploadJson.parseObject(
            "{\"a\":1,\"b\":[true,null,\"x\\n\\u0041\"],\"c\":{\"d\":-2.5e1},\"big\":4294967296}");
        check(UploadJson.whole(parsed.get("a"), -1) == 1, "reads whole numbers");
        check(UploadJson.whole(parsed.get("big"), -1) == 4294967296L, "reads numbers past 32 bits");
        List<Object> list = UploadJson.list(parsed.get("b"));
        check(Boolean.TRUE.equals(list.get(0)) && list.get(1) == null && "x\nA".equals(list.get(2)), "reads lists and escapes");
        check(UploadJson.whole(UploadJson.object(parsed.get("c")).get("d"), 0) == -25, "reads exponents");
        check(UploadJson.parseObject(UploadJson.write(parsed)).equals(parsed), "round-trips");
        check("\"q\\\"\\\\\\u0001\"".equals(UploadJson.write("q\"\\\u0001")), "escapes on write");
        for (String bad : new String[] { "", "{", "{\"a\"}", "[1,]", "{\"a\":1}x", "\"\\q\"", "nul", "[" }) {
            try {
                UploadJson.parse(bad);
                check(false, "refuses bad JSON: " + bad);
            } catch (IllegalArgumentException expected) {
                // expected
            }
        }
        StringBuilder deep = new StringBuilder();
        for (int i = 0; i < 100; i++) {
            deep.append('[');
        }
        try {
            UploadJson.parse(deep.toString());
            check(false, "refuses deep nesting");
        } catch (IllegalArgumentException expected) {
            // expected
        }
        try {
            UploadJson.parseObject("[1]");
            check(false, "parseObject refuses a list");
        } catch (IllegalArgumentException expected) {
            // expected
        }

        // Protocol URLs: one origin for the bearer.
        String origin = UploadPolicy.validateProtocol(protocol("https://api.example.test"), false);
        check("https://api.example.test".equals(origin), "returns the API origin");
        check(refuses(protocol("http://api.example.test"), false), "refuses http");
        check(!refuses(protocol("http://10.0.2.2:8787"), true), "allows http when the build allows it");
        check(refuses(protocol("ftp://api.example.test"), true), "refuses other schemes");
        check(refuses(protocol("https://user:pw@api.example.test"), false), "refuses URLs with credentials");
        Map<String, Object> moved = protocol("https://api.example.test");
        moved.put("commitUrl", "https://evil.example.test/uploads/{uploadId}/commit");
        check(refuses(moved, false), "refuses an API URL on another origin");
        Map<String, Object> hostId = protocol("https://x.example.test");
        hostId.put("statusUrl", "https://{uploadId}.example.test/uploads");
        check(refuses(hostId, false), "refuses an upload ID in the host");
        Map<String, Object> port = protocol("https://api.example.test");
        port.put("statusUrl", "https://api.example.test:8443/uploads/{uploadId}");
        check(refuses(port, false), "another port is another origin");
        Map<String, Object> noToken = protocol("https://api.example.test");
        noToken.put("statusUrl", "https://api.example.test/uploads/status");
        check(refuses(noToken, false), "requires {uploadId} in templates");
        Map<String, Object> abort = protocol("https://api.example.test");
        abort.put("abortUrl", "https://api.example.test/uploads/abort");
        check(refuses(abort, false), "requires {uploadId} in abortUrl when set");
        Map<String, Object> key = protocol("https://api.example.test");
        key.put("tokenKey", "bad key!");
        check(refuses(key, false), "never looks up a web-supplied token key");
        check(!UploadPolicy.isValidFileId("../media/file"), "never accepts a file path");
        check(!UploadPolicy.isUsablePartSize(Long.MAX_VALUE, 1), "part count cannot overflow");
        Map<String, Object> fields = protocol("https://api.example.test");
        Map<String, Object> nested = new LinkedHashMap<>();
        nested.put("x", Arrays.asList(1L));
        fields.put("createFields", nested);
        check(refuses(fields, false), "refuses nested createFields");
        check(refuses(null, false), "refuses a missing protocol");

        check(UploadPolicy.isApiUrl("https://API.example.test/uploads/1", origin, false), "host case does not matter");
        check(!UploadPolicy.isApiUrl("https://api.example.test.evil.test/x", origin, false), "a look-alike host is not the API");
        check(!UploadPolicy.isApiUrl("https://api.example.test@evil.test/x", origin, false), "userinfo tricks are refused");
        check(UploadPolicy.isAllowedPartUrl("https://bucket.storage.test/key?sig=1", false), "part URLs may be on any https host");
        check(!UploadPolicy.isAllowedPartUrl("http://bucket.storage.test/key", false), "part URLs must be https");
        check(!UploadPolicy.isAllowedPartUrl("file:///etc/passwd", true), "part URLs must be http(s)");
        check(UploadPolicy.isForbiddenPartHeader("Authorization"), "no bearer on parts");
        check(UploadPolicy.isForbiddenPartHeader(" cookie "), "no cookies on parts");
        check(UploadPolicy.isForbiddenPartHeader("Content-Length"), "the client sets the length");
        check(!UploadPolicy.isForbiddenPartHeader("x-amz-checksum-sha256"), "checksum headers pass");
        check("https://a.test/u/a%20b%2Fc".equals(UploadPolicy.fillUploadId("https://a.test/u/{uploadId}", "a b/c")), "encodes the upload ID");

        // Parts
        long gib = 1024L * 1024 * 1024;
        long part = 16L * 1024 * 1024;
        check(UploadPolicy.partCount(5 * gib, part) == 320, "5 GiB in 16 MiB parts");
        check(UploadPolicy.partCount(10, 4) == 3, "rounds the count up");
        check(UploadPolicy.partOffset(part, 200) == 199 * part, "offsets past 2 GiB do not overflow");
        check(UploadPolicy.partLength(10, 4, 3) == 2, "the last part is short");
        check(UploadPolicy.partLength(8, 4, 2) == 4, "an exact fit keeps a full last part");
        check(UploadPolicy.isUsablePartSize(5 * gib, part), "accepts a normal part size");
        check(!UploadPolicy.isUsablePartSize(5 * gib, 0), "refuses a zero part size");
        check(!UploadPolicy.isUsablePartSize(5 * gib, 1024), "refuses more than 10,000 parts");
        check(!UploadPolicy.isUsablePartSize(100 * gib, 6 * gib), "refuses parts over 5 GiB");
        check(UploadPolicy.missingParts(5, Arrays.<Object>asList(1L, 3L, 9L, "x", 2.0)).equals(Arrays.asList(4, 5)), "missing parts ignore junk");
        check(UploadPolicy.missingParts(2, null).equals(Arrays.asList(1, 2)), "no list means nothing is held");

        // Status words
        check("uploading".equals(UploadPolicy.classifyStatus("uploading", null)), "default uploading");
        check("verifying".equals(UploadPolicy.classifyStatus("verifying", null)), "default verifying");
        check("complete".equals(UploadPolicy.classifyStatus("complete", null)), "default complete");
        check("failed".equals(UploadPolicy.classifyStatus("aborted", null)), "default failed");
        check("uploading".equals(UploadPolicy.classifyStatus("mystery", null)), "an unknown word is not final");
        Map<String, Object> words = new LinkedHashMap<>();
        words.put("complete", Arrays.<Object>asList("held", "approved"));
        check("complete".equals(UploadPolicy.classifyStatus("held", words)), "custom complete words");
        check("uploading".equals(UploadPolicy.classifyStatus("complete", words)), "custom words replace the defaults");
        check("failed".equals(UploadPolicy.classifyStatus("failed", words)), "other kinds keep their defaults");

        check(UploadPolicy.isRetryableStatus(503, false) && UploadPolicy.isRetryableStatus(429, false), "5xx and 429 retry");
        check(!UploadPolicy.isRetryableStatus(409, false) && UploadPolicy.isRetryableStatus(409, true), "409 retries only where asked");
        check(!UploadPolicy.isRetryableStatus(400, true), "400 does not retry");
        check(UploadPolicy.isSignedUrlFresh(0, 300) && UploadPolicy.isSignedUrlFresh(269, 300), "fresh inside the margin");
        check(!UploadPolicy.isSignedUrlFresh(270, 300) && !UploadPolicy.isSignedUrlFresh(-1, 300), "stale at the margin");
        check(UploadPolicy.isSignedUrlFresh(0, 10), "a short lifetime still allows one use");

        check(UploadPolicy.isValidCaptureId("a.B-9_") && !UploadPolicy.isValidCaptureId("../x") && !UploadPolicy.isValidCaptureId(""), "capture IDs");
        check(UploadPolicy.isUnfinished("waiting") && !UploadPolicy.isUnfinished("needs-sign-in") && !UploadPolicy.isUnfinished("done"), "unfinished states");
        check(UploadPolicy.isFinal("cancelled") && !UploadPolicy.isFinal("sending"), "final states");

        // Store
        File dir = Files.createTempDirectory("smrt-uploads").toFile();
        UploadStore store = new UploadStore(new File(dir, "queue"));
        check(store.all().isEmpty() && store.read("none") == null, "an empty store reads as empty");
        Map<String, Object> second = new LinkedHashMap<>();
        second.put("id", "b");
        second.put("state", "queued");
        second.put("createdAtMs", 2L);
        store.write(second);
        Map<String, Object> first = new LinkedHashMap<>();
        first.put("id", "a");
        first.put("state", "queued");
        first.put("createdAtMs", 1L);
        first.put("fileId", "f46ffa62-4f8d-476e-aad9-b2718dd1348d");
        store.enqueue(first);
        UploadStore reopened = new UploadStore(new File(dir, "queue"));
        Map<String, Object> duplicate = new LinkedHashMap<>(first);
        duplicate.put("createdAtMs", 500L);
        check(reopened.enqueue(duplicate).equals(first), "deduplicates the same capture and file after reopening");
        duplicate.put("fileId", "1aaecbf4-7213-46db-af26-978aa292aa4b");
        try {
            reopened.enqueue(duplicate);
            check(false, "a different file cannot reuse the capture ID");
        } catch (IllegalArgumentException expected) {
            check(reopened.read("a").equals(first), "capture conflict preserves the stored action");
        }
        check("a".equals(store.all().get(0).get("id")), "lists oldest first");
        Map<String, Object> updated = store.update("a", 50L, r -> { r.put("state", "sending"); return true; });
        check("sending".equals(updated.get("state")) && UploadJson.whole(updated.get("updatedAtMs"), 0) == 50, "update writes");
        check("sending".equals(store.read("a").get("state")), "update is on disk");
        store.update("a", 60L, r -> false);
        check(UploadJson.whole(store.read("a").get("updatedAtMs"), 0) == 50, "a declined change writes nothing");
        store.cancel("a", 70L);
        store.update("a", 80L, r -> { r.put("state", "done"); return true; });
        check("cancelled".equals(store.read("a").get("state")), "a cancelled record stays cancelled");
        Files.write(new File(new File(dir, "queue"), "c.json").toPath(), "{broken".getBytes());
        check(store.all().size() == 2, "a damaged record is skipped");
        check(store.delete("a") && store.read("a") == null, "delete removes the record");
        try {
            store.read("../escape");
            check(false, "refuses ids that are not capture IDs");
        } catch (IllegalArgumentException expected) {
            // expected
        }

        System.out.println("UploadPolicyTest: ok");
    }
}
