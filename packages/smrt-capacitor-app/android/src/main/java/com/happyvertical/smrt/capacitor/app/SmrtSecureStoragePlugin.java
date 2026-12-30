package com.happyvertical.smrt.capacitor.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/**
 * Android Keystore-backed AES-256-GCM storage for opaque bearer session tokens
 * (#6569, slice U4). Values survive app restart and are synchronously wiped on
 * {@code remove}/{@code clear} via {@code SharedPreferences.Editor.commit()}.
 * Never logs token values or encrypted envelopes.
 */
@CapacitorPlugin(name = "SmrtSecureStorage")
public class SmrtSecureStoragePlugin extends Plugin {

    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(SecureStoragePolicy.PREFS_NAME, Context.MODE_PRIVATE);
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(ANDROID_KEYSTORE);
        keyStore.load(null);
        if (keyStore.containsAlias(SecureStoragePolicy.KEY_ALIAS)) {
            KeyStore.Entry entry = keyStore.getEntry(SecureStoragePolicy.KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry secretEntry) {
                return secretEntry.getSecretKey();
            }
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                SecureStoragePolicy.KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        generator.init(spec);
        return generator.generateKey();
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (!SecureStoragePolicy.isValidKey(key)) {
            call.reject("Invalid storage key.");
            return;
        }
        String envelope = prefs().getString(key, null);
        JSObject result = new JSObject();
        if (envelope == null) {
            result.put("value", JSObject.NULL);
            call.resolve(result);
            return;
        }
        try {
            String value = SecureStorageEnvelope.decrypt(getOrCreateKey(), envelope);
            result.put("value", value);
            call.resolve(result);
        } catch (GeneralSecurityException e) {
            // Unreadable envelope (e.g. invalidated Keystore key): drop it and report signed out.
            prefs().edit().remove(key).commit();
            result.put("value", JSObject.NULL);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Secure storage read failed.");
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (!SecureStoragePolicy.isValidKey(key)) {
            call.reject("Invalid storage key.");
            return;
        }
        if (!SecureStoragePolicy.isValidValue(value)) {
            call.reject("Invalid storage value.");
            return;
        }
        try {
            String envelope = SecureStorageEnvelope.encrypt(getOrCreateKey(), value);
            // commit() (not apply()) so the token survives an immediate process kill.
            if (!prefs().edit().putString(key, envelope).commit()) {
                call.reject("Secure storage write failed.");
                return;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Secure storage write failed.");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (!SecureStoragePolicy.isValidKey(key)) {
            call.reject("Invalid storage key.");
            return;
        }
        prefs().edit().remove(key).commit();
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        prefs().edit().clear().commit();
        call.resolve();
    }
}
