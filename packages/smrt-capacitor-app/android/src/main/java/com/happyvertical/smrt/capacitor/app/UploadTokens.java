package com.happyvertical.smrt.capacitor.app;

import android.content.Context;
import java.security.KeyStore;

/**
 * Reads a bearer that {@link SmrtSecureStoragePlugin} stored, for an upload
 * that runs with no WebView alive (#6664). Read-only: it never creates the key
 * and never drops an envelope it cannot read. Never logs a value.
 */
final class UploadTokens {

    private UploadTokens() {}

    /** The stored value, or {@code null} when there is none or it cannot be read. */
    static String read(Context context, String key) {
        if (!SecureStoragePolicy.isValidKey(key)) {
            return null;
        }
        String envelope = context
            .getSharedPreferences(SecureStoragePolicy.PREFS_NAME, Context.MODE_PRIVATE)
            .getString(key, null);
        if (envelope == null) {
            return null;
        }
        try {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            KeyStore.Entry entry = keyStore.getEntry(SecureStoragePolicy.KEY_ALIAS, null);
            if (!(entry instanceof KeyStore.SecretKeyEntry)) {
                return null;
            }
            return SecureStorageEnvelope.decrypt(((KeyStore.SecretKeyEntry) entry).getSecretKey(), envelope);
        } catch (Exception | LinkageError e) {
            // LinkageError: a class the envelope needs is missing on this Android version.
            return null;
        }
    }
}
