package com.happyvertical.smrt.capacitor.app;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Sends one file through the upload contract documented in {@code src/upload.ts}
 * (#6664). Plain Java, so the same code runs in tests against a local server.
 *
 * The file is read from its path in small buffers: once to hash a part, once to
 * send it. Memory stays flat whatever the part size. The server is the record
 * of which parts arrived, so a run after any interruption sends only the rest.
 */
final class UploadEngine {

    /** Told what to remember between runs. Called on the engine's thread. */
    interface Listener {
        void hashed(String sha256);

        void created(String uploadId, long partSize, int partCount);

        void progress(int partsDone, long bytesSent);

        void serverStatus(String status);
    }

    /** Supplies the bearer, or {@code null} when signed out. */
    interface Tokens {
        String get();
    }

    interface Stop {
        boolean stopped();
    }

    /** The server refused the bearer, or there is none. */
    static final class SignedOutException extends Exception {
        SignedOutException() {
            super("Sign in to continue uploading.");
        }
    }

    /** Trying again cannot help: wrong file, refused request, failed check. */
    static final class RejectedException extends Exception {
        RejectedException(String message) {
            super(message);
        }
    }

    /** Stopped on request; nothing is wrong. */
    static final class StoppedException extends IOException {
        StoppedException() {
            super("stopped");
        }
    }

    enum Outcome {
        /** The server has the whole file. */
        COMPLETE,
        /** Committed; the server was still checking when the polls ran out. */
        VERIFYING
    }

    private final Map<String, Object> record;
    private final Map<String, Object> protocol;
    private final File file;
    private final boolean allowInsecure;
    private final Tokens tokens;
    private final Listener listener;
    private final Stop stop;
    private final String apiOrigin;
    private long verifyPollMs = 5_000L;
    private int verifyPollLimit = 360;
    private volatile HttpURLConnection connection;
    private volatile boolean aborting;
    private volatile long lastProgressAt = System.currentTimeMillis();

    UploadEngine(
        Map<String, Object> record,
        File file,
        boolean allowInsecure,
        Tokens tokens,
        Listener listener,
        Stop stop
    ) {
        this.record = record;
        this.protocol = UploadJson.object(record.get("protocol"));
        this.file = file;
        this.allowInsecure = allowInsecure;
        this.tokens = tokens;
        this.listener = listener;
        this.stop = stop;
        this.apiOrigin = UploadPolicy.validateProtocol(protocol, allowInsecure);
    }

    UploadEngine verifyPolling(long intervalMs, int limit) {
        this.verifyPollMs = intervalMs;
        this.verifyPollLimit = limit;
        return this;
    }

    /** When bytes last moved; a watchdog calls {@link #abort()} if this goes stale. */
    long lastProgressAt() {
        return lastProgressAt;
    }

    /** Unblock a socket read or write from another thread. */
    void abort() {
        HttpURLConnection current = connection;
        if (current != null) {
            current.disconnect();
        }
    }

    Outcome run() throws IOException, SignedOutException, RejectedException {
        long size = UploadJson.whole(record.get("sizeBytes"), -1);
        if (!file.isFile() || file.length() != size) {
            throw new RejectedException("The file changed or was removed after it was queued.");
        }
        long modified = UploadJson.whole(record.get("modifiedAtMs"), 0);
        if (modified != 0 && file.lastModified() != modified) {
            throw new RejectedException("The file changed after it was queued.");
        }
        String sha256 = UploadJson.string(record.get("sha256"));
        try (RandomAccessFile source = new RandomAccessFile(file, "r")) {
            if (!UploadPolicy.isSha256Hex(sha256)) {
                sha256 = DevicePolicy.hex(digest(source, 0, size));
                listener.hashed(sha256);
            }

            Map<String, Object> body = new LinkedHashMap<>();
            Map<String, Object> extra = UploadJson.object(protocol.get("createFields"));
            if (extra != null) {
                body.putAll(extra);
            }
            body.put("captureId", record.get("id"));
            body.put("sha256", sha256);
            body.put("sizeBytes", size);
            body.put("contentType", record.get("contentType"));
            body.put("fileName", record.get("fileName"));
            if (record.get("capturedAt") != null) {
                body.put("capturedAt", record.get("capturedAt"));
            }
            Map<String, Object> created = upload(api("POST", url("createUrl", null), body, false));
            String uploadId = UploadJson.string(created.get("uploadId"));
            long partSize = UploadJson.whole(created.get("partSize"), -1);
            if (uploadId == null || uploadId.isEmpty()) {
                throw new RejectedException("The server did not name the upload.");
            }
            if (!UploadPolicy.isUsablePartSize(size, partSize)) {
                throw new RejectedException("The server chose an unusable part size.");
            }
            int count = UploadPolicy.partCount(size, partSize);
            listener.created(uploadId, partSize, count);

            Map<String, Object> answer = api("GET", url("statusUrl", uploadId), null, false);
            String kind = settle(answer);
            if ("complete".equals(kind)) {
                listener.progress(count, size);
                return Outcome.COMPLETE;
            }
            if ("uploading".equals(kind)) {
                List<Integer> missing = UploadPolicy.missingParts(count, UploadJson.list(answer.get("receivedParts")));
                int done = count - missing.size();
                listener.progress(done, sent(done, count, partSize, size));
                for (int at = 0; at < missing.size(); at += UploadPolicy.SIGN_BATCH) {
                    List<Integer> batch = missing.subList(at, Math.min(missing.size(), at + UploadPolicy.SIGN_BATCH));
                    done = sendBatch(source, uploadId, batch, size, partSize, count, done);
                }
                checkStopped();
                kind = settle(api("POST", url("commitUrl", uploadId), new LinkedHashMap<>(), true));
                if ("complete".equals(kind)) {
                    return Outcome.COMPLETE;
                }
            }
            for (int i = 0; i < verifyPollLimit; i++) {
                pause(verifyPollMs);
                kind = settle(api("GET", url("statusUrl", uploadId), null, false));
                if ("complete".equals(kind)) {
                    return Outcome.COMPLETE;
                }
            }
            return Outcome.VERIFYING;
        }
    }

    /** Ask the server to drop the upload. Best effort; runs even after a stop was asked for. */
    void abortUpload(String uploadId) {
        if (uploadId == null || protocol.get("abortUrl") == null) {
            return;
        }
        aborting = true;
        try {
            api("POST", url("abortUrl", uploadId), new LinkedHashMap<>(), false);
        } catch (Exception ignored) {
            // A server expires abandoned uploads anyway.
        } finally {
            aborting = false;
        }
    }

    private static long sent(int done, int count, long partSize, long size) {
        return done >= count ? size : Math.min(size, done * partSize);
    }

    /** Reads the status word, reports it, and throws when the server has failed the upload. */
    private String settle(Map<String, Object> answer) throws RejectedException {
        Map<String, Object> upload = upload(answer);
        String status = UploadJson.string(upload.get("status"));
        listener.serverStatus(status);
        String kind = UploadPolicy.classifyStatus(status, UploadJson.object(protocol.get("statuses")));
        if ("failed".equals(kind)) {
            String message = UploadJson.string(upload.get("message"));
            throw new RejectedException(message == null || message.isEmpty()
                ? "The server could not accept the file."
                : message);
        }
        return kind;
    }

    private static Map<String, Object> upload(Map<String, Object> answer) {
        Map<String, Object> nested = UploadJson.object(answer.get("upload"));
        return nested == null ? answer : nested;
    }

    private int sendBatch(
        RandomAccessFile source,
        String uploadId,
        List<Integer> batch,
        long size,
        long partSize,
        int count,
        int doneBefore
    ) throws IOException, SignedOutException, RejectedException {
        Map<Integer, String> hashes = new HashMap<>();
        for (int number : batch) {
            checkStopped();
            hashes.put(number, DevicePolicy.hex(digest(
                source,
                UploadPolicy.partOffset(partSize, number),
                UploadPolicy.partLength(size, partSize, number))));
        }
        int done = doneBefore;
        Map<Integer, Map<String, Object>> signed = new HashMap<>();
        long signedAt = 0;
        long lifetime = UploadPolicy.DEFAULT_URL_LIFETIME_SECONDS;
        for (int index = 0; index < batch.size(); index++) {
            int number = batch.get(index);
            int attempt = 0;
            while (true) {
                checkStopped();
                long age = (System.currentTimeMillis() - signedAt) / 1000;
                if (!signed.containsKey(number) || !UploadPolicy.isSignedUrlFresh(age, lifetime)) {
                    List<Object> wanted = new ArrayList<>();
                    for (int rest : batch.subList(index, batch.size())) {
                        Map<String, Object> part = new LinkedHashMap<>();
                        part.put("partNumber", (long) rest);
                        part.put("sha256", hashes.get(rest));
                        wanted.add(part);
                    }
                    Map<String, Object> request = new LinkedHashMap<>();
                    request.put("parts", wanted);
                    Map<String, Object> answer = api("POST", url("signPartsUrl", uploadId), request, false);
                    signedAt = System.currentTimeMillis();
                    long given = UploadJson.whole(answer.get("expiresInSeconds"), 0);
                    lifetime = given > 0 ? given : UploadPolicy.DEFAULT_URL_LIFETIME_SECONDS;
                    signed.clear();
                    List<Object> parts = UploadJson.list(answer.get("parts"));
                    if (parts != null) {
                        for (Object item : parts) {
                            Map<String, Object> part = UploadJson.object(item);
                            if (part != null) {
                                signed.put((int) UploadJson.whole(part.get("partNumber"), -1), part);
                            }
                        }
                    }
                    if (!signed.containsKey(number)) {
                        throw new IOException("The server did not sign part " + number + ".");
                    }
                }
                try {
                    putPart(
                        source,
                        signed.get(number),
                        UploadPolicy.partOffset(partSize, number),
                        UploadPolicy.partLength(size, partSize, number),
                        done,
                        partSize,
                        size);
                    break;
                } catch (StoppedException e) {
                    throw e;
                } catch (IOException e) {
                    checkStopped();
                    if (++attempt >= 3) {
                        throw e;
                    }
                    // A new signature fixes an expired URL; a short wait fixes a blip.
                    signed.clear();
                    pause(1000L * attempt);
                }
            }
            done++;
            listener.progress(done, sent(done, count, partSize, size));
        }
        return done;
    }

    private void putPart(
        RandomAccessFile source,
        Map<String, Object> signed,
        long offset,
        long length,
        int done,
        long partSize,
        long size
    ) throws IOException, RejectedException {
        String target = UploadJson.string(signed.get("url"));
        if (!UploadPolicy.isAllowedPartUrl(target, allowInsecure)) {
            throw new RejectedException("The server signed a part URL that is not allowed.");
        }
        HttpURLConnection http = (HttpURLConnection) new URL(target).openConnection();
        connection = http;
        try {
            http.setRequestMethod("PUT");
            http.setConnectTimeout(15_000);
            http.setReadTimeout(60_000);
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setDoOutput(true);
            // Without this HttpURLConnection buffers the whole part in memory.
            http.setFixedLengthStreamingMode(length);
            Map<String, Object> headers = UploadJson.object(signed.get("headers"));
            if (headers != null) {
                for (Map.Entry<String, Object> header : headers.entrySet()) {
                    // The bearer and cookies stay with the API, whatever the server says.
                    if (!UploadPolicy.isForbiddenPartHeader(header.getKey()) && header.getValue() instanceof String) {
                        http.setRequestProperty(header.getKey(), (String) header.getValue());
                    }
                }
            }
            byte[] buffer = new byte[UploadPolicy.STREAM_BUFFER_BYTES];
            long written = 0;
            try (OutputStream out = http.getOutputStream()) {
                source.seek(offset);
                while (written < length) {
                    checkStopped();
                    int want = (int) Math.min(buffer.length, length - written);
                    int read = source.read(buffer, 0, want);
                    if (read < 0) {
                        throw new RejectedException("The file is shorter than when it was queued.");
                    }
                    out.write(buffer, 0, read);
                    written += read;
                    lastProgressAt = System.currentTimeMillis();
                    listener.progress(done, Math.min(size, done * partSize + written));
                }
            }
            int code = http.getResponseCode();
            if (code < 200 || code > 299) {
                throw new IOException("Storage answered " + code + ".");
            }
        } finally {
            connection = null;
            http.disconnect();
        }
    }

    private String url(String key, String uploadId) {
        String template = UploadJson.string(protocol.get(key));
        return uploadId == null ? template : UploadPolicy.fillUploadId(template, uploadId);
    }

    private Map<String, Object> api(String method, String target, Map<String, Object> body, boolean conflictIsRetryable)
        throws IOException, SignedOutException, RejectedException {
        checkStopped();
        // The bearer has one destination. A template cannot move it elsewhere.
        if (!UploadPolicy.isApiUrl(target, apiOrigin, allowInsecure)) {
            throw new RejectedException("An API URL left the API origin.");
        }
        String token = tokens.get();
        if (token == null || token.isEmpty()) {
            throw new SignedOutException();
        }
        HttpURLConnection http = (HttpURLConnection) new URL(target).openConnection();
        connection = http;
        try {
            http.setRequestMethod(method);
            http.setConnectTimeout(15_000);
            http.setReadTimeout(30_000);
            // A redirect would carry the bearer to another address.
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setRequestProperty("Authorization", "Bearer " + token);
            http.setRequestProperty("Accept", "application/json");
            if (body != null) {
                byte[] bytes = UploadJson.write(body).getBytes(StandardCharsets.UTF_8);
                http.setDoOutput(true);
                http.setRequestProperty("Content-Type", "application/json");
                http.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = http.getOutputStream()) {
                    out.write(bytes);
                }
            }
            int code = http.getResponseCode();
            lastProgressAt = System.currentTimeMillis();
            if (code == 401) {
                throw new SignedOutException();
            }
            if (UploadPolicy.isRetryableStatus(code, conflictIsRetryable)) {
                throw new IOException("The server answered " + code + ".");
            }
            String text = readText(code >= 400 ? http.getErrorStream() : http.getInputStream());
            Map<String, Object> answer;
            try {
                answer = text.isEmpty() ? new LinkedHashMap<>() : UploadJson.parseObject(text);
            } catch (IllegalArgumentException e) {
                if (code >= 200 && code <= 299) {
                    throw new IOException("The server sent an answer that is not JSON.");
                }
                answer = new LinkedHashMap<>();
            }
            if (code < 200 || code > 299) {
                String message = UploadJson.string(answer.get("message"));
                throw new RejectedException(message == null || message.isEmpty() ? "HTTP " + code : message);
            }
            return answer;
        } finally {
            connection = null;
            http.disconnect();
        }
    }

    private static String readText(InputStream in) throws IOException {
        if (in == null) {
            return "";
        }
        try (InputStream stream = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = stream.read(buffer)) != -1) {
                // An API answer is small; refuse to buffer a runaway body.
                if (out.size() + read > 1024 * 1024) {
                    throw new IOException("The server's answer is too large.");
                }
                out.write(buffer, 0, read);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private byte[] digest(RandomAccessFile source, long offset, long length) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException("SHA-256 is unavailable.");
        }
        byte[] buffer = new byte[UploadPolicy.STREAM_BUFFER_BYTES];
        long remaining = length;
        source.seek(offset);
        while (remaining > 0) {
            checkStopped();
            int read = source.read(buffer, 0, (int) Math.min(buffer.length, remaining));
            if (read < 0) {
                throw new IOException("The file is shorter than when it was queued.");
            }
            digest.update(buffer, 0, read);
            remaining -= read;
            lastProgressAt = System.currentTimeMillis();
        }
        return digest.digest();
    }

    private void checkStopped() throws StoppedException {
        if (!aborting && stop.stopped()) {
            throw new StoppedException();
        }
    }

    private void pause(long ms) throws StoppedException {
        long until = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < until) {
            checkStopped();
            lastProgressAt = System.currentTimeMillis();
            try {
                Thread.sleep(Math.min(250L, Math.max(1L, until - System.currentTimeMillis())));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new StoppedException();
            }
        }
    }
}
