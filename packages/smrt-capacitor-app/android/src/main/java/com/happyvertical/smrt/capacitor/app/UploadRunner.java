package com.happyvertical.smrt.capacitor.app;

import java.io.File;
import java.io.IOException;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Works through the queued uploads one at a time and records what happened to
 * each (#6664). Plain Java: the Android services supply the token and hear
 * about changes through {@link Host}.
 */
final class UploadRunner {

    interface Host {
        /** The bearer stored under {@code key}, or {@code null} when signed out. */
        String token(String key);

        /** A record changed. {@code record} may carry progress that is not on disk yet. */
        void changed(Map<String, Object> record);
    }

    interface Stop {
        boolean stopped();
    }

    enum Result {
        /** Nothing more can be done now without the user. */
        IDLE,
        /** An upload is waiting for the network or the server; run again later. */
        RETRY,
        /** Stopped on request before the queue was empty. */
        STOPPED
    }

    static final String DEFAULT_TOKEN_KEY = "session_token";
    private static final long PROGRESS_NOTE_MS = 500L;

    private final UploadStore store;
    private final File mediaDir;
    private final boolean allowInsecure;
    private final Host host;
    private final Object drainLock = new Object();
    private final Set<String> cancelled = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private volatile UploadEngine engine;
    private volatile String currentId;
    private volatile boolean draining;
    private boolean nudged;
    private long stallMs = 90_000L;
    private long verifyPollMs = 5_000L;
    private int verifyPollLimit = 360;

    UploadRunner(UploadStore store, File mediaDir, boolean allowInsecure, Host host) {
        this.store = store;
        this.mediaDir = mediaDir;
        this.allowInsecure = allowInsecure;
        this.host = host;
    }

    UploadRunner timing(long stallMs, long verifyPollMs, int verifyPollLimit) {
        this.stallMs = stallMs;
        this.verifyPollMs = verifyPollMs;
        this.verifyPollLimit = verifyPollLimit;
        return this;
    }

    boolean isDraining() {
        return draining;
    }

    /** Unblock the upload in flight so it notices a stop or a cancel. */
    void interrupt() {
        UploadEngine current = engine;
        if (current != null) {
            current.abort();
        }
    }

    /** Stop sending {@code id} if it is the one in flight. Mark the store cancelled first. */
    void cancel(String id) {
        if (draining) {
            cancelled.add(id);
        }
        if (id.equals(currentId)) {
            interrupt();
        }
    }

    /** Tell the server to drop a cancelled upload. Best effort; call off the main thread. */
    void abortOnServer(Map<String, Object> record) {
        String uploadId = UploadJson.string(record.get("uploadId"));
        if (uploadId == null) {
            return;
        }
        try {
            new UploadEngine(record, mediaDir, allowInsecure, () -> host.token(tokenKey(record)), NO_NOTES, () -> false)
                .abortUpload(uploadId);
        } catch (RuntimeException ignored) {
            // A record with a bad protocol never reached the server.
        }
    }

    /** Send every unfinished upload, oldest first. Only one drain runs at a time. */
    Result drain(Stop stop) {
        synchronized (drainLock) {
            synchronized (this) {
                draining = true;
            }
            try {
                Set<String> tried = new HashSet<>();
                while (true) {
                    if (stop.stopped()) {
                        return Result.STOPPED;
                    }
                    Map<String, Object> next = null;
                    for (Map<String, Object> record : store.all()) {
                        String id = UploadJson.string(record.get("id"));
                        if (UploadPolicy.isUnfinished(UploadJson.string(record.get("state"))) && !tried.contains(id)) {
                            next = record;
                            break;
                        }
                    }
                    if (next == null) {
                        synchronized (this) {
                            if (nudged) {
                                // Something was queued while the last look was under way.
                                nudged = false;
                                continue;
                            }
                            draining = false;
                            return Result.IDLE;
                        }
                    }
                    tried.add(UploadJson.string(next.get("id")));
                    Result result = sendOne(next, stop);
                    if (result != null) {
                        return result;
                    }
                }
            } finally {
                synchronized (this) {
                    draining = false;
                    nudged = false;
                }
            }
        }
    }

    /**
     * Tell a drain that is under way to look at the queue once more before it
     * ends. Returns {@code false} when no drain is running, so the caller starts one.
     */
    synchronized boolean nudge() {
        if (draining) {
            nudged = true;
            return true;
        }
        return false;
    }

    private static String tokenKey(Map<String, Object> record) {
        Map<String, Object> protocol = UploadJson.object(record.get("protocol"));
        String key = protocol == null ? null : UploadJson.string(protocol.get("tokenKey"));
        return key == null ? DEFAULT_TOKEN_KEY : key;
    }

    private Map<String, Object> set(String id, UploadStore.Change change) {
        Map<String, Object> record = store.update(id, System.currentTimeMillis(), change);
        if (record != null) {
            host.changed(record);
        }
        return record;
    }

    private void finish(String id, String state, String message) {
        set(id, r -> {
            r.put("state", state);
            if (message == null) {
                r.remove("message");
            } else {
                r.put("message", message);
            }
            if (UploadPolicy.STATE_DONE.equals(state)) {
                r.put("bytesSent", r.get("sizeBytes"));
                r.put("partsDone", r.get("partCount"));
            }
            return true;
        });
    }

    /** Returns a result when the drain should end, or {@code null} to go on to the next upload. */
    private Result sendOne(Map<String, Object> record, Stop stop) {
        final String id = UploadJson.string(record.get("id"));
        final long size = UploadJson.whole(record.get("sizeBytes"), -1);
        String fileId = DevicePolicy.sanitizeFileName(UploadJson.string(record.get("fileId")), "");
        File file = new File(mediaDir, fileId);
        if (fileId.isEmpty() || !DevicePolicy.isWithinDirectory(mediaDir, file)) {
            finish(id, UploadPolicy.STATE_FAILED, "The file is no longer on this device.");
            return null;
        }
        UploadEngine.Listener notes = new UploadEngine.Listener() {
            private int lastParts = -1;
            private long lastNote;
            private String lastStatus;

            @Override
            public void hashed(String sha256) {
                set(id, r -> {
                    r.put("sha256", sha256);
                    return true;
                });
            }

            @Override
            public void created(String uploadId, long partSize, int partCount) {
                set(id, r -> {
                    r.put("uploadId", uploadId);
                    r.put("partSize", partSize);
                    r.put("partCount", (long) partCount);
                    return true;
                });
            }

            @Override
            public void progress(int partsDone, long bytesSent) {
                long now = System.currentTimeMillis();
                if (partsDone != lastParts) {
                    // Parts are the durable unit: write them down.
                    lastParts = partsDone;
                    lastNote = now;
                    set(id, r -> {
                        r.put("partsDone", (long) partsDone);
                        r.put("bytesSent", bytesSent);
                        return true;
                    });
                } else if (now - lastNote >= PROGRESS_NOTE_MS) {
                    // Bytes inside a part are only shown, never written.
                    lastNote = now;
                    Map<String, Object> current = store.read(id);
                    if (current != null && !UploadPolicy.STATE_CANCELLED.equals(current.get("state"))) {
                        Map<String, Object> shown = new LinkedHashMap<>(current);
                        shown.put("bytesSent", bytesSent);
                        host.changed(shown);
                    }
                }
            }

            @Override
            public void serverStatus(String status) {
                if (status != null && !status.equals(lastStatus)) {
                    lastStatus = status;
                    set(id, r -> {
                        r.put("serverStatus", status);
                        return true;
                    });
                }
            }
        };
        final UploadEngine current;
        try {
            current = new UploadEngine(
                record,
                file,
                allowInsecure,
                () -> host.token(tokenKey(record)),
                notes,
                () -> stop.stopped() || cancelled.contains(id)
            ).verifyPolling(verifyPollMs, verifyPollLimit);
        } catch (IllegalArgumentException e) {
            finish(id, UploadPolicy.STATE_FAILED, e.getMessage());
            return null;
        }
        // A cancel that names this upload from here on is meant for this run.
        cancelled.remove(id);
        Map<String, Object> started = set(id, r -> {
            r.put("state", UploadPolicy.STATE_SENDING);
            r.remove("message");
            return true;
        });
        if (started == null || !UploadPolicy.STATE_SENDING.equals(started.get("state"))) {
            // Cancelled or removed between being picked and being started.
            return null;
        }
        currentId = id;
        engine = current;
        // A dead connection can block a write for a very long time; cut it and try again.
        Thread watchdog = new Thread(() -> {
            try {
                while (true) {
                    Thread.sleep(Math.max(50L, Math.min(5_000L, stallMs / 4)));
                    if (System.currentTimeMillis() - current.lastProgressAt() > stallMs) {
                        current.abort();
                    }
                }
            } catch (InterruptedException ignored) {
                // The upload ended.
            }
        }, "smrt-upload-watchdog");
        watchdog.setDaemon(true);
        watchdog.start();
        try {
            UploadEngine.Outcome outcome = current.run();
            if (outcome == UploadEngine.Outcome.COMPLETE) {
                finish(id, UploadPolicy.STATE_DONE, null);
            } else {
                finish(id, UploadPolicy.STATE_VERIFYING, "The server is still checking the file.");
            }
            return null;
        } catch (UploadEngine.SignedOutException e) {
            finish(id, UploadPolicy.STATE_NEEDS_SIGN_IN, e.getMessage());
            // The same bearer would fail the rest too.
            return Result.IDLE;
        } catch (UploadEngine.RejectedException e) {
            finish(id, UploadPolicy.STATE_FAILED, e.getMessage());
            return null;
        } catch (IOException e) {
            if (cancelled.contains(id)) {
                // Whoever cancelled it also tells the server.
                return null;
            }
            if (stop.stopped()) {
                finish(id, UploadPolicy.STATE_WAITING, "Paused. It will continue by itself.");
                return Result.STOPPED;
            }
            // Only this class's own messages are shown; a network error can name hosts.
            String message = e.getClass() == IOException.class && e.getMessage() != null
                ? e.getMessage()
                : "Could not reach the server.";
            finish(id, UploadPolicy.STATE_WAITING, message + " It will be tried again.");
            return Result.RETRY;
        } catch (RuntimeException e) {
            finish(id, UploadPolicy.STATE_FAILED, "The upload stopped unexpectedly.");
            return null;
        } finally {
            watchdog.interrupt();
            engine = null;
            currentId = null;
            cancelled.remove(id);
        }
    }

    private static final UploadEngine.Listener NO_NOTES = new UploadEngine.Listener() {
        @Override public void hashed(String sha256) {}

        @Override public void created(String uploadId, long partSize, int partCount) {}

        @Override public void progress(int partsDone, long bytesSent) {}

        @Override public void serverStatus(String status) {}
    };
}
