// Adapted from happyvertical/smrt#6667 by Will Griffin (d7dda245ab).
package com.happyvertical.smrt.androidhost;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Plain-Java test (no JUnit, no Android): runs {@link UploadEngine} against a
 * local HTTP server that implements the upload contract. Run by
 * pnpm exec vitest run test/uploads.test.mjs.
 */
public final class UploadEngineTest {

    private static final String FILE_ID = "f46ffa62-4f8d-476e-aad9-b2718dd1348d";
    private static final String TOKEN = "test-bearer";

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    /** One request the fake server saw. */
    private static final class Seen {
        final String method;
        final String path;
        final String authorization;
        final Map<String, String> headers = new TreeMap<>();

        Seen(HttpExchange exchange) {
            method = exchange.getRequestMethod();
            path = exchange.getRequestURI().getPath();
            authorization = exchange.getRequestHeaders().getFirst("Authorization");
            for (String name : exchange.getRequestHeaders().keySet()) {
                headers.put(name.toLowerCase(), exchange.getRequestHeaders().getFirst(name));
            }
        }
    }

    /** A server for one upload, with switches for the trouble each test needs. */
    private static final class FakeServer implements AutoCloseable {
        final HttpServer http;
        final HttpServer storage;
        final List<Seen> seen = Collections.synchronizedList(new ArrayList<>());
        final Map<Integer, byte[]> parts = Collections.synchronizedMap(new TreeMap<>());
        final Map<Integer, String> signedHash = Collections.synchronizedMap(new TreeMap<>());
        final Map<Integer, Integer> stored = Collections.synchronizedMap(new TreeMap<>());
        final AtomicInteger signCalls = new AtomicInteger();
        final AtomicInteger createCalls = new AtomicInteger();
        final AtomicInteger redirectHits = new AtomicInteger();
        volatile long partSize = 4;
        volatile long size;
        volatile String declaredSha;
        volatile String status = "uploading";
        volatile String message;
        volatile int verifyPolls = 0;
        volatile int createStatus = 200;
        volatile int signStatus = 200;
        volatile int commitStatus = 200;
        volatile int apiStatus = 0;
        volatile int refusePutsOnce = 0;
        volatile boolean extraHeaders = false;
        volatile boolean restartOnCreate = false;
        volatile Runnable afterPut;

        FakeServer() throws IOException {
            http = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            storage = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            http.createContext("/", this::handle);
            storage.createContext("/store/", this::handle);
            http.start();
            storage.start();
        }

        String base() {
            return "http://127.0.0.1:" + http.getAddress().getPort();
        }

        Map<String, Object> protocol() {
            Map<String, Object> protocol = new LinkedHashMap<>();
            protocol.put("createUrl", base() + "/api/uploads");
            protocol.put("statusUrl", base() + "/api/uploads/{uploadId}");
            protocol.put("signPartsUrl", base() + "/api/uploads/{uploadId}/parts");
            protocol.put("commitUrl", base() + "/api/uploads/{uploadId}/commit");
            protocol.put("abortUrl", base() + "/api/uploads/{uploadId}/abort");
            Map<String, Object> fields = new LinkedHashMap<>();
            fields.put("album", "field");
            protocol.put("createFields", fields);
            return protocol;
        }

        private void send(HttpExchange exchange, int code, String body) throws IOException {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(code, bytes.length == 0 ? -1 : bytes.length);
            if (bytes.length > 0) {
                exchange.getResponseBody().write(bytes);
            }
            exchange.close();
        }

        private String uploadJson() {
            Map<String, Object> upload = new LinkedHashMap<>();
            upload.put("uploadId", "u 1");
            upload.put("partSize", partSize);
            upload.put("status", status);
            if (message != null) {
                upload.put("message", message);
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("upload", upload);
            out.put("receivedParts", new ArrayList<>(parts.keySet()));
            return UploadJson.write(out);
        }

        private void handle(HttpExchange exchange) throws IOException {
            seen.add(new Seen(exchange));
            String method = exchange.getRequestMethod();
            String path = exchange.getRequestURI().getPath();
            byte[] body = readAll(exchange.getRequestBody());
            if (path.startsWith("/elsewhere")) {
                redirectHits.incrementAndGet();
                send(exchange, 200, "{}");
                return;
            }
            if (path.startsWith("/store/")) {
                int number = Integer.parseInt(path.substring("/store/".length()));
                if (refusePutsOnce > 0) {
                    refusePutsOnce--;
                    send(exchange, 403, "");
                    return;
                }
                if (!sha(body).equals(signedHash.get(number))) {
                    send(exchange, 400, "");
                    return;
                }
                parts.put(number, body);
                stored.merge(number, 1, Integer::sum);
                // The hook runs before the answer goes out, so what it sets is
                // in place when the engine reads the answer and moves on.
                Runnable hook = afterPut;
                if (hook != null) {
                    hook.run();
                }
                send(exchange, 200, "");
                return;
            }
            if (!("Bearer " + TOKEN).equals(exchange.getRequestHeaders().getFirst("Authorization"))) {
                send(exchange, 401, "{}");
                return;
            }
            if (apiStatus == 302) {
                exchange.getResponseHeaders().set("Location", base() + "/elsewhere");
                send(exchange, 302, "");
                return;
            }
            if (apiStatus != 0) {
                send(exchange, apiStatus, "{\"message\":\"refused by test\"}");
                return;
            }
            if ("POST".equals(method) && path.equals("/api/uploads")) {
                createCalls.incrementAndGet();
                if (restartOnCreate && ("failed".equals(status) || "aborted".equals(status))) {
                    // A new attempt: the old parts are gone.
                    status = "uploading";
                    parts.clear();
                }
                if (createStatus != 200) {
                    send(exchange, createStatus, "{\"message\":\"another file holds this capture\"}");
                    return;
                }
                Map<String, Object> request = UploadJson.parseObject(new String(body, StandardCharsets.UTF_8));
                declaredSha = UploadJson.string(request.get("sha256"));
                size = UploadJson.whole(request.get("sizeBytes"), -1);
                check("field".equals(request.get("album")), "create carries createFields");
                check("clip.mp4".equals(request.get("fileName")), "create carries the file name");
                check("video/mp4".equals(request.get("contentType")), "create carries the content type");
                send(exchange, 200, uploadJson());
                return;
            }
            // The upload ID "u 1" must arrive percent-encoded.
            String prefix = "/api/uploads/u 1";
            if (!path.startsWith(prefix)) {
                send(exchange, 404, "{}");
                return;
            }
            String rest = path.substring(prefix.length());
            if ("GET".equals(method) && rest.isEmpty()) {
                if ("verifying".equals(status) && verifyPolls > 0 && --verifyPolls == 0) {
                    status = "complete";
                }
                send(exchange, 200, uploadJson());
            } else if (rest.equals("/parts")) {
                signCalls.incrementAndGet();
                if (signStatus != 200) {
                    send(exchange, signStatus, "{}");
                    return;
                }
                Map<String, Object> request = UploadJson.parseObject(new String(body, StandardCharsets.UTF_8));
                List<Object> out = new ArrayList<>();
                for (Object item : UploadJson.list(request.get("parts"))) {
                    Map<String, Object> part = UploadJson.object(item);
                    int number = (int) UploadJson.whole(part.get("partNumber"), -1);
                    signedHash.put(number, UploadJson.string(part.get("sha256")));
                    Map<String, Object> signed = new LinkedHashMap<>();
                    signed.put("partNumber", (long) number);
                    signed.put("url", "http://127.0.0.1:" + storage.getAddress().getPort() + "/store/" + number);
                    Map<String, Object> headers = new LinkedHashMap<>();
                    headers.put("x-part-check", "sha-" + number);
                    if (extraHeaders) {
                        headers.put("Authorization", "Bearer leaked");
                        headers.put("Cookie", "session=leaked");
                    }
                    signed.put("headers", headers);
                    out.add(signed);
                }
                Map<String, Object> answer = new LinkedHashMap<>();
                answer.put("expiresInSeconds", 300L);
                answer.put("parts", out);
                send(exchange, 200, UploadJson.write(answer));
            } else if (rest.equals("/commit")) {
                if (commitStatus != 200) {
                    send(exchange, commitStatus, "{}");
                    return;
                }
                ByteArrayOutputStream whole = new ByteArrayOutputStream();
                for (byte[] part : parts.values()) {
                    whole.write(part);
                }
                status = sha(whole.toByteArray()).equals(declaredSha)
                    ? (verifyPolls > 0 ? "verifying" : "complete")
                    : "failed";
                send(exchange, 200, uploadJson());
            } else if (rest.equals("/abort")) {
                status = "aborted";
                send(exchange, 200, "{}");
            } else {
                send(exchange, 404, "{}");
            }
        }

        long count(String method, String pathPrefix) {
            synchronized (seen) {
                return seen.stream().filter(s -> s.method.equals(method) && s.path.startsWith(pathPrefix)).count();
            }
        }

        @Override
        public void close() {
            storage.stop(0);
            http.stop(0);
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }

    private static String sha(byte[] bytes) {
        try {
            return UploadEngine.hex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static final byte[] CONTENT = "0123456789".getBytes(StandardCharsets.UTF_8);

    private static File content() throws IOException {
        File file = File.createTempFile("smrt-upload", ".mp4");
        Files.write(file.toPath(), CONTENT);
        file.deleteOnExit();
        return file;
    }

    private static Map<String, Object> record(FakeServer server, File file, boolean withHash) {
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("id", "capture-1");
        record.put("fileId", FILE_ID);
        record.put("fileName", "clip.mp4");
        record.put("contentType", "video/mp4");
        record.put("sizeBytes", file.length());
        record.put("modifiedAtMs", file.lastModified());
        if (withHash) {
            record.put("sha256", sha(CONTENT));
        }
        record.put("protocol", server.protocol());
        return record;
    }

    /** Remembers what the engine reported. */
    private static final class Notes implements UploadEngine.Listener {
        String hashed;
        String uploadId;
        int partCount;
        int partsDone;
        long bytesSent;
        final List<String> statuses = new ArrayList<>();
        final List<Long> reportedBytes = new ArrayList<>();
        Runnable onProgress;

        @Override public void hashed(String sha256) { hashed = sha256; }

        @Override public void created(String id, long partSize, int count) { uploadId = id; partCount = count; }

        @Override public void progress(int done, long bytes) {
            partsDone = done;
            bytesSent = bytes;
            reportedBytes.add(bytes);
            if (onProgress != null) {
                onProgress.run();
            }
        }

        @Override public void serverStatus(String status) { statuses.add(status); }
    }

    private static UploadSource source(File file) {
        return new UploadSource() {
            @Override public Metadata metadata(String id) {
                check(UploadPolicy.isValidFileId(id), "only a durable ID reaches media storage");
                return FILE_ID.equals(id) && file.isFile() ? new Metadata(file.length(), file.lastModified()) : null;
            }

            @Override public InputStream open(String id) throws IOException {
                check(FILE_ID.equals(id), "only the stored ID opens media");
                return new FileInputStream(file);
            }
        };
    }

    private static UploadEngine engine(FakeServer server, Map<String, Object> record, File file, Notes notes, AtomicBoolean stop) {
        return new UploadEngine(record, source(file), true, () -> TOKEN, notes, stop::get).verifyPolling(1, 20);
    }

    private static <T extends Throwable> T expect(Class<T> type, String what, ThrowingRunnable body) {
        try {
            body.run();
        } catch (Throwable error) {
            if (type.isInstance(error)) {
                return type.cast(error);
            }
            throw new AssertionError(what + ": expected " + type.getSimpleName() + ", got " + error, error);
        }
        throw new AssertionError(what + ": expected " + type.getSimpleName() + ", nothing was thrown");
    }

    private interface ThrowingRunnable {
        void run() throws Throwable;
    }

    /** A host that hands out one token and remembers the last state of each record. */
    private static final class TestHost implements UploadRunner.Host {
        volatile String token = TOKEN;
        final Map<String, String> states = Collections.synchronizedMap(new LinkedHashMap<>());
        volatile Runnable onChange;

        volatile boolean active = true;

        @Override public boolean active() { return active; }

        @Override public String token() { return active ? token : null; }

        @Override public void changed(Map<String, Object> record) {
            states.put(String.valueOf(record.get("id")), String.valueOf(record.get("state")));
            Runnable hook = onChange;
            if (hook != null) {
                hook.run();
            }
        }
    }

    private static File mediaDir(File source, String name) throws IOException {
        File dir = Files.createTempDirectory("smrt-media").toFile();
        Files.copy(source.toPath(), new File(dir, name).toPath());
        return dir;
    }

    private static void queue(UploadStore store, FakeServer server, File media, String id, long createdAt) throws IOException {
        File file = new File(media, "clip.mp4");
        Map<String, Object> record = record(server, file, true);
        record.put("id", id);
        record.put("state", "queued");
        record.put("createdAtMs", createdAt);
        store.write(record);
    }

    private static void runnerTests(File source) throws Exception {
        File media = mediaDir(source, "clip.mp4");

        // Two uploads, oldest first, both finish.
        try (FakeServer server = new FakeServer()) {
            UploadStore store = new UploadStore(Files.createTempDirectory("smrt-q").toFile());
            TestHost host = new TestHost();
            queue(store, server, media, "capture-1", 1);
            UploadRunner runner = new UploadRunner(store, source(new File(media, "clip.mp4")), true, host).timing(60_000, 1, 20);
            check(runner.drain(() -> false) == UploadRunner.Result.IDLE, "drain ends idle");
            Map<String, Object> done = store.read("capture-1");
            check("done".equals(done.get("state")), "the record is done");
            check(UploadJson.whole(done.get("bytesSent"), 0) == CONTENT.length, "done records all bytes");
            check(UploadJson.whole(done.get("partsDone"), 0) == 3, "done records all parts");
            check("u 1".equals(done.get("uploadId")), "the upload ID is written down");
            check("complete".equals(done.get("serverStatus")), "the server's word is written down");
            check("done".equals(host.states.get("capture-1")), "the host hears about it");
            check(!runner.isDraining(), "not draining afterwards");
        }

        // Queued while a drain is finishing: a nudge makes the drain look again.
        try (FakeServer server = new FakeServer()) {
            UploadStore store = new UploadStore(Files.createTempDirectory("smrt-q").toFile());
            TestHost host = new TestHost();
            queue(store, server, media, "capture-1", 1);
            UploadRunner[] holder = new UploadRunner[1];
            AtomicBoolean added = new AtomicBoolean();
            host.onChange = () -> {
                if ("done".equals(host.states.get("capture-1")) && added.compareAndSet(false, true)) {
                    try {
                        queue(store, server, media, "capture-2", 2);
                    } catch (IOException e) {
                        throw new IllegalStateException(e);
                    }
                    check(holder[0].nudge(), "a running drain accepts a nudge");
                }
            };
            holder[0] = new UploadRunner(store, source(new File(media, "clip.mp4")), true, host).timing(60_000, 1, 20);
            check(!holder[0].nudge(), "no drain, no nudge");
            holder[0].drain(() -> false);
            check("done".equals(store.read("capture-2").get("state")), "the upload queued late is sent by the same drain");
        }

        // Signed out: needs-sign-in, and the rest of the queue is left alone.
        try (FakeServer server = new FakeServer()) {
            UploadStore store = new UploadStore(Files.createTempDirectory("smrt-q").toFile());
            TestHost host = new TestHost();
            host.token = null;
            queue(store, server, media, "capture-1", 1);
            queue(store, server, media, "capture-2", 2);
            UploadRunner runner = new UploadRunner(store, source(new File(media, "clip.mp4")), true, host).timing(60_000, 1, 20);
            check(runner.drain(() -> false) == UploadRunner.Result.IDLE, "signed out ends idle, with no retry");
            check("needs-sign-in".equals(store.read("capture-1").get("state")), "first needs sign-in");
            check("queued".equals(store.read("capture-2").get("state")), "second is not tried with the same bearer");
            check(server.seen.isEmpty(), "nothing was sent");
        }

        // Server trouble: waiting, and the drain asks to be run again.
        try (FakeServer server = new FakeServer()) {
            UploadStore store = new UploadStore(Files.createTempDirectory("smrt-q").toFile());
            TestHost host = new TestHost();
            queue(store, server, media, "capture-1", 1);
            server.signStatus = 503;
            UploadRunner runner = new UploadRunner(store, source(new File(media, "clip.mp4")), true, host).timing(60_000, 1, 20);
            check(runner.drain(() -> false) == UploadRunner.Result.RETRY, "server trouble asks for a retry");
            Map<String, Object> waiting = store.read("capture-1");
            check("waiting".equals(waiting.get("state")), "the record waits");
            check(String.valueOf(waiting.get("message")).startsWith("Transfer interrupted."), "says why in plain words");
            server.signStatus = 200;
            check(runner.drain(() -> false) == UploadRunner.Result.IDLE, "the next drain finishes it");
            check("done".equals(store.read("capture-1").get("state")), "a waiting record is picked up again");
        }

        // A verification window can end before the server finishes. Request a later poll.
        try (FakeServer server = new FakeServer()) {
            UploadStore store = new UploadStore(Files.createTempDirectory("smrt-q").toFile());
            File clip = new File(media, "clip.mp4");
            TestHost host = new TestHost();
            queue(store, server, media, "capture-1", 1);
            server.verifyPolls = 1000;
            UploadRunner runner = new UploadRunner(store, source(clip), true, host).timing(60_000, 1, 2);
            check(runner.drain(() -> false) == UploadRunner.Result.RETRY, "unfinished verification schedules another run");
            check("verifying".equals(store.read("capture-1").get("state")), "the record keeps verifying");
            long sent = server.count("PUT", "/store/");
            server.verifyPolls = 1;
            UploadRunner reopened = new UploadRunner(store, source(clip), true, host).timing(60_000, 1, 2);
            check(reopened.drain(() -> false) == UploadRunner.Result.IDLE, "later verification completes");
            check("done".equals(store.read("capture-1").get("state")), "the persisted upload is done");
            check(sent == server.count("PUT", "/store/"), "retry only checks the existing committed upload");
        }

        // Refused by the server: failed, and the next upload still runs.
        try (FakeServer server = new FakeServer()) {
            UploadStore store = new UploadStore(Files.createTempDirectory("smrt-q").toFile());
            TestHost host = new TestHost();
            queue(store, server, media, "capture-1", 1);
            Map<String, Object> missing = store.read("capture-1");
            missing.put("id", "capture-0");
            missing.put("fileId", "9df2a830-0e6e-4c49-bc9e-1a088ddddf93");
            missing.put("createdAtMs", 0L);
            store.write(missing);
            UploadRunner runner = new UploadRunner(store, source(new File(media, "clip.mp4")), true, host).timing(60_000, 1, 20);
            check(runner.drain(() -> false) == UploadRunner.Result.IDLE, "drain ends idle");
            check("failed".equals(store.read("capture-0").get("state")), "a missing file fails");
            check("done".equals(store.read("capture-1").get("state")), "the next upload still runs");
        }

        // The system stops the job after the first part. Restart with a fresh worker and store.
        try (FakeServer server = new FakeServer()) {
            File directory = Files.createTempDirectory("smrt-q").toFile();
            UploadStore store = new UploadStore(directory);
            TestHost host = new TestHost();
            queue(store, server, media, "capture-1", 1);
            AtomicBoolean stop = new AtomicBoolean();
            server.afterPut = () -> stop.set(true);
            UploadRunner runner = new UploadRunner(store, source(new File(media, "clip.mp4")), true, host).timing(60_000, 1, 20);
            check(runner.drain(stop::get) == UploadRunner.Result.STOPPED, "a stop ends the drain as stopped");
            Map<String, Object> paused = store.read("capture-1");
            check("waiting".equals(paused.get("state")), "a stopped upload waits");
            check(UploadJson.whole(paused.get("partsDone"), 0) == 1, "the part that arrived is written down");
            server.afterPut = null;
            UploadStore reopened = new UploadStore(directory);
            check("waiting".equals(reopened.read("capture-1").get("state")), "durable state survives a new worker");
            UploadRunner restarted = new UploadRunner(reopened, source(new File(media, "clip.mp4")), true, new TestHost())
                .timing(60_000, 1, 20);
            check(restarted.drain(() -> false) == UploadRunner.Result.IDLE, "the restarted worker finishes it");
            check(server.stored.get(1) == 1, "the first part was not sent twice");
        }

        // Changing the native session stops a running upload after its current request.
        try (FakeServer server = new FakeServer()) {
            UploadStore store = new UploadStore(Files.createTempDirectory("smrt-q").toFile());
            TestHost host = new TestHost();
            queue(store, server, media, "capture-1", 1);
            server.afterPut = () -> host.active = false;
            UploadRunner runner = new UploadRunner(store, source(new File(media, "clip.mp4")), true, host)
                .timing(60_000, 1, 20);
            check(runner.drain(() -> false) == UploadRunner.Result.STOPPED, "session switch stops the old queue");
            check(server.parts.size() == 1, "no second part goes out after the caller changes");
            check(server.count("POST", "/api/uploads/u 1/commit") == 0, "revoked caller cannot commit");
        }

        // Cancelled while sending: stays cancelled, the next upload runs.
        try (FakeServer server = new FakeServer()) {
            UploadStore store = new UploadStore(Files.createTempDirectory("smrt-q").toFile());
            TestHost host = new TestHost();
            queue(store, server, media, "capture-1", 1);
            UploadRunner[] holder = new UploadRunner[1];
            server.afterPut = () -> {
                server.afterPut = null;
                try {
                    store.cancel("capture-1", 5L);
                } catch (IOException e) {
                    throw new UncheckedIOException(e);
                }
                holder[0].cancel("capture-1").run();
            };
            holder[0] = new UploadRunner(store, source(new File(media, "clip.mp4")), true, host).timing(60_000, 1, 20);
            check(holder[0].drain(() -> false) == UploadRunner.Result.IDLE, "drain ends idle after a cancel");
            check("cancelled".equals(store.read("capture-1").get("state")), "a cancelled upload stays cancelled");
            check(server.parts.size() < 3, "sending stopped");
            holder[0].abortOnServer(store.read("capture-1"));
            check("aborted".equals(server.status), "the server is told to drop it");
        }

        // A record with a protocol that is not allowed fails without a request.
        try (FakeServer server = new FakeServer()) {
            UploadStore store = new UploadStore(Files.createTempDirectory("smrt-q").toFile());
            TestHost host = new TestHost();
            queue(store, server, media, "capture-1", 1);
            UploadRunner runner = new UploadRunner(store, source(new File(media, "clip.mp4")), false, host).timing(60_000, 1, 20);
            check(runner.drain(() -> false) == UploadRunner.Result.IDLE, "drain ends idle");
            check("failed".equals(store.read("capture-1").get("state")), "http fails in a release build");
            check(server.seen.isEmpty(), "nothing was sent over http");
        }
    }

    public static void main(String[] args) throws Exception {
        File file = content();

        // Whole file, three parts of 4, 4 and 2 bytes.
        try (FakeServer server = new FakeServer()) {
            Notes notes = new Notes();
            UploadEngine.Outcome outcome = engine(server, record(server, file, true), file, notes, new AtomicBoolean()).run();
            check(outcome == UploadEngine.Outcome.COMPLETE, "upload completes");
            check("u 1".equals(notes.uploadId) && notes.partCount == 3, "reports the upload and its part count");
            check(notes.partsDone == 3 && notes.bytesSent == CONTENT.length, "reports all bytes sent");
            check(Arrays.equals(server.parts.get(1), "0123".getBytes()), "part 1 holds the first 4 bytes");
            check(Arrays.equals(server.parts.get(3), "89".getBytes()), "the last part is short");
            check(server.signCalls.get() == 1, "three parts are signed in one request");
            check(notes.hashed == null, "a supplied hash is not recomputed");
            synchronized (server.seen) {
                for (Seen seen : server.seen) {
                    if (seen.path.startsWith("/store/")) {
                        check(seen.authorization == null, "no bearer on a part request");
                        check(seen.headers.get("x-part-check") != null, "signed headers are sent with the part");
                    } else {
                        check(("Bearer " + TOKEN).equals(seen.authorization), "bearer on every API request");
                    }
                }
            }
        }

        // A file reference without a hash: the engine hashes the file first.
        try (FakeServer server = new FakeServer()) {
            Notes notes = new Notes();
            engine(server, record(server, file, false), file, notes, new AtomicBoolean()).run();
            check(sha(CONTENT).equals(notes.hashed), "computes the whole-file hash when none was supplied");
            check(sha(CONTENT).equals(server.declaredSha), "declares that hash at create");
        }

        // Resume: the server already holds parts 1 and 2.
        try (FakeServer server = new FakeServer()) {
            server.parts.put(1, "0123".getBytes());
            server.parts.put(2, "4567".getBytes());
            Notes notes = new Notes();
            engine(server, record(server, file, true), file, notes, new AtomicBoolean()).run();
            check(server.count("PUT", "/store/") == 1, "only the missing part is sent");
            check(server.stored.get(3) == 1 && !server.stored.containsKey(1), "held parts are not sent again");
        }

        // The last part is shorter, including when it arrived before other parts.
        try (FakeServer server = new FakeServer()) {
            server.parts.put(3, "89".getBytes(StandardCharsets.UTF_8));
            Notes notes = new Notes();
            engine(server, record(server, file, true), file, notes, new AtomicBoolean()).run();
            check(notes.reportedBytes.get(0) == 2L, "resume counts exact bytes held by storage");
            check(server.count("PUT", "/store/") == 2, "does not resend the final part");
        }

        // Stopped after the first part, then run again.
        try (FakeServer server = new FakeServer()) {
            AtomicBoolean stop = new AtomicBoolean();
            server.afterPut = () -> stop.set(true);
            expect(UploadEngine.StoppedException.class, "stop",
                () -> engine(server, record(server, file, true), file, new Notes(), stop).run());
            check(server.parts.size() == 1, "one part arrived before the stop");
            server.afterPut = null;
            UploadEngine.Outcome outcome = engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run();
            check(outcome == UploadEngine.Outcome.COMPLETE, "the second run completes");
            check(server.stored.get(1) == 1 && server.stored.get(2) == 1 && server.stored.get(3) == 1, "every part stored exactly once across both runs");
            check(server.createCalls.get() == 2, "create is called again and finds the same upload");
        }

        // The server checks the file after commit.
        try (FakeServer server = new FakeServer()) {
            server.verifyPolls = 3;
            Notes notes = new Notes();
            UploadEngine.Outcome outcome = engine(server, record(server, file, true), file, notes, new AtomicBoolean()).run();
            check(outcome == UploadEngine.Outcome.COMPLETE, "polls until the check finishes");
            check(notes.statuses.contains("verifying") && notes.statuses.contains("complete"), "reports verifying then complete");
        }
        try (FakeServer server = new FakeServer()) {
            server.verifyPolls = 1000;
            UploadEngine.Outcome outcome = engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run();
            check(outcome == UploadEngine.Outcome.VERIFYING, "gives up polling and reports verifying");
        }
        try (FakeServer server = new FakeServer()) {
            server.status = "verifying";
            server.verifyPolls = 2;
            server.declaredSha = sha(CONTENT);
            engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run();
            check(server.count("PUT", "/store/") == 0, "an upload already committed sends no parts");
        }

        // A wrong declared hash fails at the server's check.
        try (FakeServer server = new FakeServer()) {
            Map<String, Object> record = record(server, file, true);
            record.put("sha256", sha("other".getBytes()));
            server.message = "The file does not match its checksum.";
            UploadEngine.RejectedException error = expect(UploadEngine.RejectedException.class, "failed status",
                () -> engine(server, record, file, new Notes(), new AtomicBoolean()).run());
            check("The server could not accept the file.".equals(error.getMessage()), "a server body cannot populate a public error");
        }

        // Trying again after the server failed an upload: create starts a new attempt.
        try (FakeServer server = new FakeServer()) {
            server.status = "failed";
            server.parts.put(1, "XXXX".getBytes());
            expect(UploadEngine.RejectedException.class, "a server that keeps the failure",
                () -> engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run());
            server.restartOnCreate = true;
            UploadEngine.Outcome outcome = engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run();
            check(outcome == UploadEngine.Outcome.COMPLETE, "a new attempt completes");
            check(Arrays.equals(server.parts.get(1), "0123".getBytes()), "every part is sent again in a new attempt");
        }

        // Signed out.
        try (FakeServer server = new FakeServer()) {
            expect(UploadEngine.SignedOutException.class, "no token",
                () -> new UploadEngine(record(server, file, true), source(file), true, () -> null, new Notes(), () -> false).run());
            check(server.seen.isEmpty(), "nothing is sent without a bearer");
            expect(UploadEngine.SignedOutException.class, "refused token",
                () -> new UploadEngine(record(server, file, true), source(file), true, () -> "stale", new Notes(), () -> false).run());
        }

        // Server answers.
        try (FakeServer server = new FakeServer()) {
            server.createStatus = 409;
            UploadEngine.RejectedException error = expect(UploadEngine.RejectedException.class, "409 on create",
                () -> engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run());
            check(error.getMessage().contains("HTTP 409"), "a refused create exposes only the status");
        }
        try (FakeServer server = new FakeServer()) {
            server.signStatus = 503;
            expect(IOException.class, "503 on sign",
                () -> engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run());
        }
        try (FakeServer server = new FakeServer()) {
            server.commitStatus = 409;
            expect(IOException.class, "409 on commit is tried again later",
                () -> engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run());
        }
        try (FakeServer server = new FakeServer()) {
            server.apiStatus = 302;
            expect(UploadEngine.RejectedException.class, "redirect",
                () -> engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run());
            check(server.redirectHits.get() == 0, "an API redirect is not followed");
        }

        // An expired part URL is signed again.
        try (FakeServer server = new FakeServer()) {
            server.refusePutsOnce = 1;
            UploadEngine.Outcome outcome = engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run();
            check(outcome == UploadEngine.Outcome.COMPLETE, "completes after a refused part");
            check(server.signCalls.get() == 2, "signs again after the refusal");
        }

        // A server cannot make the uploader send credentials to storage.
        try (FakeServer server = new FakeServer()) {
            server.extraHeaders = true;
            engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).run();
            synchronized (server.seen) {
                for (Seen seen : server.seen) {
                    if (seen.path.startsWith("/store/")) {
                        check(seen.authorization == null, "an Authorization header from the server is dropped");
                        check(seen.headers.get("cookie") == null, "a Cookie header from the server is dropped");
                    }
                }
            }
        }

        // The file changed after it was queued.
        try (FakeServer server = new FakeServer()) {
            Map<String, Object> record = record(server, file, true);
            record.put("sizeBytes", 99L);
            expect(UploadEngine.RejectedException.class, "changed size",
                () -> engine(server, record, file, new Notes(), new AtomicBoolean()).run());
            check(server.seen.isEmpty(), "a changed file is never offered to the server");
        }

        // Plain http is refused unless the build allows it.
        try (FakeServer server = new FakeServer()) {
            expect(IllegalArgumentException.class, "http without allowInsecure",
                () -> new UploadEngine(record(server, file, true), source(file), false, () -> TOKEN, new Notes(), () -> false));
        }

        // Abort is best effort and carries the bearer.
        try (FakeServer server = new FakeServer()) {
            engine(server, record(server, file, true), file, new Notes(), new AtomicBoolean()).abortUpload("u 1");
            check("aborted".equals(server.status), "abort reaches the server");
        }

        runnerTests(file);

        System.out.println("UploadEngineTest: ok");
    }
}
