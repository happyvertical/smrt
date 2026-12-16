package com.happyvertical.smrt.capacitor.session;

import java.util.Set;

/**
 * Pure identity rule for a downloaded APK (#5908), tested without Android.
 *
 * A hash only proves the bytes match what the host published. Before the system
 * installer opens, the archive must also be this app (same package), the build
 * the caller named, newer than what is installed, and signed by the same
 * certificates as the installed app.
 */
final class UpdateIdentity {

    private UpdateIdentity() {}

    /** Null when the archive may be installed, otherwise a short reason for the log. */
    static String problem(
            String installedPackage,
            String archivePackage,
            long archiveVersion,
            long build,
            long installedVersion,
            Set<String> archiveCerts,
            Set<String> installedCerts) {
        if (installedPackage == null || !installedPackage.equals(archivePackage)) {
            return "package name differs";
        }
        if (archiveVersion != build) {
            return "version code differs from the requested build";
        }
        if (archiveVersion <= installedVersion) {
            return "not newer than the installed version";
        }
        if (archiveCerts == null || installedCerts == null || archiveCerts.isEmpty() || !archiveCerts.equals(installedCerts)) {
            return "signing certificates differ";
        }
        return null;
    }
}
