// Adapted from happyvertical/smrt#6667 by Will Griffin (d7dda245ab).
package com.happyvertical.smrt.androidhost;

import java.io.IOException;
import java.io.UncheckedIOException;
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
        /** The bearer bound to this queue, or {@code null} when signed out. */
        String token();

        /** A new identity or app configuration must stop the old queue. */
        default boolean active() {
            return true;
        }

        /** A record changed. {@code record} may carry progress that is not on disk yet. */
        void changed(Map<String, Object> record);
    }

    interface Stop {
        boolean stopped();
    }

    enum Result {
        /** Nothing more can be done now without the user. */
        IDLE,
        /** Continue this drain, then request a later verification run. */
        VERIFY_LATER,
        /** An upload is waiting for the network or the server; run again later. */
        RETRY,
        /** Stopped on request before the queue was empty. */
        STOPPED
    }

    private static final long PROGRESS_NOTE_MS = 500L;

    private final UploadStore store;
    private final UploadSource source;
    private final boolean allowInsecure;
    private final Host host;
    private final Object drainLock = new Object();
    private final Set<String> cancelled = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private volatile UploadEngine engine;
    private volatile String currentId;
    private volatile Map<String, Object> latest;
    private volatile boolean draining;
    private boolean nudged;
    private long stallMs = 90_000L;
    private long verifyPollMs = 5_000L;
    private int verifyPollLimit = 360;

    UploadRunner(UploadStore store, UploadSource source, boolean allowInsecure, Host host) {
        this.store = store;
        this.source = source;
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
    Runnable interruptTask() {
        UploadEngine current = engine;
        return () -> {
            if (current != null) current.abort();
        };
    }

    /** Stop sending {@code id} if it is the one in flight. Mark the store cancelled first. */
    Runnable cancel(String id) {
        if (id.equals(currentId)) {
            cancelled.add(id);
            return interruptTask();
        }
        return () -> {};
    }

    /** Tell the server to drop a cancelled upload. Best effort; call off the main thread. */
    void abortOnServer(Map<String, Object> record) {
        String uploadId = UploadJson.string(record.get("uploadId"));
        if (uploadId == null) {
            return;
        }
        try {
            new UploadEngine(record, source, allowInsecure, host::token, NO_NOTES, () -> false)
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
                boolean verificationPending = false;
                while (true) {
                    if (stop.stopped() || !host.active()) {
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
                            return verificationPending ? Result.RETRY : Result.IDLE;
                        }
                    }
                    tried.add(UploadJson.string(next.get("id")));
                    Result result = sendOne(next, stop);
                    if (result == Result.VERIFY_LATER) {
                        verificationPending = true;
                    } else if (result != null) {
                        return result;
                    }
                }
            } catch (UncheckedIOException e) {
                return Result.RETRY;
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

    long streamingBytes(String id, long durableBytes) {
        Map<String, Object> shown = latest;
        return shown != null && id.equals(shown.get("id"))
            ? UploadJson.whole(shown.get("bytesSent"), durableBytes)
            : durableBytes;
    }

    boolean isCurrent(String id) {
        return id.equals(currentId);
    }

    private void report(Map<String, Object> record) {
        latest = record;
        host.changed(record);
    }

    private Map<String, Object> set(String id, UploadStore.Change change) {
        Map<String, Object> record = store.update(id, System.currentTimeMillis(), change);
        if (record != null) {
            report(record);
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
                Map<String, Object> created = set(id, r -> {
                    r.put("uploadId", uploadId);
                    r.put("partSize", partSize);
                    r.put("partCount", (long) partCount);
                    return true;
                });
                if (created != null && UploadPolicy.STATE_CANCELLED.equals(created.get("state"))
                    && !created.containsKey("uploadId")) {
                    Map<String, Object> aborted = new LinkedHashMap<>(created);
                    aborted.put("uploadId", uploadId);
                    abortOnServer(aborted);
                }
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
                        report(shown);
                    }
                }
            }

            @Override
            public void serverStatus(String status) {
                if (status != null && status.length() <= 64 && !status.equals(lastStatus)) {
                    lastStatus = status;
                    set(id, r -> {
                        r.put("serverStatus", status);
                        Map<String, Object> protocol = UploadJson.object(r.get("protocol"));
                        if ("verifying".equals(UploadPolicy.classifyStatus(status,
                            UploadJson.object(protocol.get("statuses"))))) {
                            r.put("state", UploadPolicy.STATE_VERIFYING);
                        }
                        return true;
                    });
                }
            }
        };
        final UploadEngine current;
        try {
            current = new UploadEngine(
                record,
                source,
                allowInsecure,
                host::token,
                notes,
                () -> stop.stopped() || cancelled.contains(id)
            ).checkAccess(() -> !host.active()).verifyPolling(verifyPollMs, verifyPollLimit);
        } catch (IllegalArgumentException e) {
            finish(id, UploadPolicy.STATE_FAILED, e.getMessage());
            return null;
        }
        // A cancel that names this upload from here on is meant for this run.
        currentId = id;
        Map<String, Object> started = set(id, r -> {
            r.put("state", UploadPolicy.STATE_SENDING);
            r.remove("message");
            return true;
        });
        if (started == null || !UploadPolicy.STATE_SENDING.equals(started.get("state"))) {
            // Cancelled or removed between being picked and being started.
            currentId = null;
            cancelled.remove(id);
            return null;
        }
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
                return Result.VERIFY_LATER;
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
            if (stop.stopped() || !host.active()) {
                finish(id, UploadPolicy.STATE_WAITING, "Paused. It will continue by itself.");
                return Result.STOPPED;
            }
            finish(id, UploadPolicy.STATE_WAITING, "Transfer interrupted. It will be tried again.");
            return Result.RETRY;
        } catch (UncheckedIOException e) {
            return Result.RETRY;
        } catch (RuntimeException e) {
            finish(id, UploadPolicy.STATE_FAILED, "The upload stopped unexpectedly.");
            return null;
        } finally {
            watchdog.interrupt();
            engine = null;
            currentId = null;
            latest = null;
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
