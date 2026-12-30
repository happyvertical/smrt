package com.happyvertical.smrt.capacitor.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/** Keystore-backed storage shared by plugins, with separate private namespaces. */
final class AndroidSecureStore {
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final Object KEY_LOCK = new Object();
    private final SharedPreferences prefs;
    private final String alias;

    AndroidSecureStore(Context context, String preferences, String alias) {
        this.prefs = context.getSharedPreferences(preferences, Context.MODE_PRIVATE);
        this.alias = alias;
    }

    private SecretKey getOrCreateKey() throws Exception {
        synchronized (KEY_LOCK) {
            KeyStore keyStore = KeyStore.getInstance(ANDROID_KEYSTORE);
            keyStore.load(null);
            if (keyStore.containsAlias(alias)) {
                KeyStore.Entry entry = keyStore.getEntry(alias, null);
                if (entry instanceof KeyStore.SecretKeyEntry secretEntry) {
                    return secretEntry.getSecretKey();
                }
            }
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
            KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                    alias,
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build();
            generator.init(spec);
            return generator.generateKey();
        }
    }

    String read(String key) throws Exception {
        String envelope = prefs.getString(key, null);
        if (envelope == null) return null;
        try {
            return SecureStorageEnvelope.decrypt(getOrCreateKey(), envelope);
        } catch (GeneralSecurityException e) {
            remove(key);
            return null;
        }
    }

    void write(String key, String value) throws Exception {
        String envelope = SecureStorageEnvelope.encrypt(getOrCreateKey(), value);
        // Finish the write before returning so it survives an immediate process kill.
        if (!prefs.edit().putString(key, envelope).commit()) throw new IOException();
    }

    void remove(String key) throws IOException {
        if (!prefs.edit().remove(key).commit()) throw new IOException();
    }

    void clear() throws IOException {
        if (!prefs.edit().clear().commit()) throw new IOException();
    }
}
