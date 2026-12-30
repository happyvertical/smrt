package com.happyvertical.smrt.capacitor.app;

import java.io.File;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Collections;

/** Plain-Java test (no JUnit, no Android): run by scripts/validate-plugin.mjs --test. */
public final class DevicePolicyTest {

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    public static void main(String[] args) throws Exception {
        check("clip.mp4".equals(DevicePolicy.sanitizeFileName("DCIM/100/clip.mp4", "fallback.bin")), "strips path prefix");
        check("fallback.bin".equals(DevicePolicy.sanitizeFileName("..", "fallback.bin")), "refuses dotdot");
        check("fallback.bin".equals(DevicePolicy.sanitizeFileName("   ", "fallback.bin")), "refuses blank");

        check("SDCARD/DCIM/clip.mp4".equals(DevicePolicy.sanitizeRelativePath("/SDCARD/DCIM/clip.mp4/")), "normalizes relative path");
        check(DevicePolicy.sanitizeRelativePath("SDCARD/../evil.mp4") == null, "rejects traversal");
        check(DevicePolicy.sanitizeRelativePath("SDCARD\\evil.mp4") == null, "rejects backslash");
        check(DevicePolicy.sanitizeRelativePath("a\0b") == null, "rejects null byte");

        File base = Files.createTempDirectory("smrt-device-base").toFile();
        File inside = new File(base, "photo-1.jpg");
        File outside = new File(base.getParentFile(), "outside.jpg");
        check(DevicePolicy.isWithinDirectory(base, inside), "inside file allowed");
        check(!DevicePolicy.isWithinDirectory(base, outside), "outside file rejected");
        check(!DevicePolicy.isWithinDirectory(base, new File(base, "../outside.jpg")), "traversal rejected");
        base.delete();

        check("granted".equals(DevicePolicy.classifyLocationPermission(true, true)), "fine+coarse -> granted");
        check("granted".equals(DevicePolicy.classifyLocationPermission(true, false)), "fine -> granted");
        check("approximate".equals(DevicePolicy.classifyLocationPermission(false, true)), "coarse-only -> approximate");
        check("denied".equals(DevicePolicy.classifyLocationPermission(false, false)), "none -> denied");

        check(DevicePolicy.matchesMimeAccept("image/jpeg", Arrays.asList("image/*", "video/*")), "wildcard mime matches");
        check(DevicePolicy.matchesMimeAccept("video/mp4", Collections.singletonList("video/mp4")), "exact mime matches");
        check(!DevicePolicy.matchesMimeAccept("text/plain", Collections.singletonList("image/*")), "non-matching mime rejected");
        check(DevicePolicy.matchesMimeAccept("application/octet-stream", Collections.emptyList()), "empty accept allows all");

        check(DevicePolicy.isDataUri("data:image/jpeg;base64,abc"), "detects data uri");
        check(!DevicePolicy.isDataUri("file:///data/user/0/app/files/x.jpg"), "allows file uri");

        String name = DevicePolicy.createCaptureFileName("video", "mp4");
        check(name.startsWith("video-") && name.endsWith(".mp4"), "capture filename format");

        long now = 1_700_000_000_000L;
        check(DevicePolicy.isFreshLocation(now - 5_000L, now, 60_000L), "recent fix is fresh");
        check(!DevicePolicy.isFreshLocation(now - 120_000L, now, 60_000L), "old cached fix is stale");
        check(!DevicePolicy.isFreshLocation(0L, now, 60_000L), "zero timestamp is stale");
        check(DevicePolicy.isBetterLocation(now - 2_000L, 50f, true, now - 40_000L, 5f, true), "recent fix beats older accurate fix");
        check(DevicePolicy.isBetterLocation(now - 2_000L, 5f, true, now - 4_000L, 50f, true), "more accurate fix wins within 10s");
        check(DevicePolicy.clampLocationTimeoutMs(null) == 15_000L, "default location timeout");
        check(DevicePolicy.clampLocationTimeoutMs(100L) == 1_000L, "min location timeout");
        check(DevicePolicy.clampLocationTimeoutMs(999_999L) == 60_000L, "max location timeout");
        System.out.println("DevicePolicyTest: ok");
    }
}
