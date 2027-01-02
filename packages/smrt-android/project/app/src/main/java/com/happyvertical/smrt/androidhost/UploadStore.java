// Adapted from happyvertical/smrt#6667 by Will Griffin (d7dda245ab).
package com.happyvertical.smrt.androidhost;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * One JSON file per queued upload, replaced atomically, so the queue survives a
 * killed process (#6664). Plain Java: no Android classes.
 */
final class UploadStore {

    /** Changes a record in place; return {@code false} to leave the file untouched. */
    interface Change {
        boolean apply(Map<String, Object> record);
    }

    private static final Object LOCK = new Object();
    private final File dir;

    UploadStore(File dir) {
        this.dir = dir;
    }

    private File file(String id) {
        if (!UploadPolicy.isValidCaptureId(id)) {
            throw new IllegalArgumentException("Invalid upload id.");
        }
        return new File(dir, id + ".json");
    }

    Map<String, Object> read(String id) {
        synchronized (LOCK) {
            File file = file(id);
            if (!file.isFile()) {
                return null;
            }
            try {
                return UploadJson.parseObject(new String(readAll(file), StandardCharsets.UTF_8));
            } catch (IOException | IllegalArgumentException e) {
                return null;
            }
        }
    }

    /** Every record, oldest first. */
    List<Map<String, Object>> all() {
        synchronized (LOCK) {
            List<Map<String, Object>> out = new ArrayList<>();
            File[] files = dir.listFiles();
            if (files == null) {
                return out;
            }
            for (File file : files) {
                String name = file.getName();
                if (!name.endsWith(".json")) {
                    continue;
                }
                String id = name.substring(0, name.length() - ".json".length());
                if (!UploadPolicy.isValidCaptureId(id)) {
                    continue;
                }
                Map<String, Object> record = read(id);
                if (record != null) {
                    out.add(record);
                }
            }
            out.sort(Comparator
                .comparingLong((Map<String, Object> r) -> UploadJson.whole(r.get("createdAtMs"), 0L))
                .thenComparing(r -> String.valueOf(r.get("id"))));
            return out;
        }
    }

    /** Insert once per capture ID, including across a process restart. */
    Map<String, Object> enqueue(Map<String, Object> candidate) throws IOException {
        synchronized (LOCK) {
            String id = UploadJson.string(candidate.get("id"));
            Map<String, Object> existing = read(id);
            if (existing == null) {
                write(candidate);
                return candidate;
            }
            if (!candidate.get("fileId").equals(existing.get("fileId"))) {
                throw new IllegalArgumentException("Another file already uses this capture ID.");
            }
            return existing;
        }
    }

    void write(Map<String, Object> record) throws IOException {
        synchronized (LOCK) {
            if (!dir.isDirectory() && !dir.mkdirs()) {
                throw new IOException("Unable to create the upload queue directory.");
            }
            File target = file(UploadJson.string(record.get("id")));
            File tmp = new File(dir, target.getName() + ".tmp");
            try {
                try (FileOutputStream out = new FileOutputStream(tmp)) {
                    out.write(UploadJson.write(record).getBytes(StandardCharsets.UTF_8));
                    out.getFD().sync();
                }
                // rename(2) replaces the old record in one step.
                if (!tmp.renameTo(target)) {
                    throw new IOException("Unable to save the upload record.");
                }
            } finally {
                tmp.delete();
            }
        }
    }

    private static byte[] readAll(File file) throws IOException {
        try (FileInputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) {
                if (out.size() + read > 64 * 1024) {
                    throw new IOException("The upload record is too large.");
                }
                out.write(buffer, 0, read);
            }
            return out.toByteArray();
        }
    }

    /**
     * Read, change and write under one lock. A cancelled record is never changed
     * again, so a run that is still winding down cannot revive it.
     */
    Map<String, Object> update(String id, long nowMs, Change change) {
        synchronized (LOCK) {
            Map<String, Object> record = read(id);
            if (record == null || UploadPolicy.STATE_CANCELLED.equals(record.get("state"))) {
                return record;
            }
            Map<String, Object> next = new LinkedHashMap<>(record);
            if (!change.apply(next)) {
                return record;
            }
            next.put("updatedAtMs", nowMs);
            try {
                write(next);
                return next;
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        }
    }

    /** Mark a record cancelled, whatever a running upload does next. */
    Map<String, Object> cancel(String id, long nowMs) throws IOException {
        synchronized (LOCK) {
            Map<String, Object> record = read(id);
            if (record == null || UploadPolicy.STATE_DONE.equals(record.get("state"))
                || UploadPolicy.STATE_CANCELLED.equals(record.get("state"))) {
                return record;
            }
            Map<String, Object> next = new LinkedHashMap<>(record);
            next.put("state", UploadPolicy.STATE_CANCELLED);
            next.put("updatedAtMs", nowMs);
            write(next);
            return next;
        }
    }

    boolean delete(String id) {
        synchronized (LOCK) {
            File file = file(id);
            return !file.exists() || file.delete();
        }
    }
}
