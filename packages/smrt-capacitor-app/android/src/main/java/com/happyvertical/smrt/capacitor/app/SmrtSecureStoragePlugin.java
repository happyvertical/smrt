package com.happyvertical.smrt.capacitor.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Android Keystore-backed AES-256-GCM storage for opaque bearer session tokens
 * (#6569, slice U4). Values survive app restart and are synchronously wiped on
 * {@code remove}/{@code clear} via {@code SharedPreferences.Editor.commit()}.
 * Never logs token values or encrypted envelopes.
 */
@CapacitorPlugin(name = "SmrtSecureStorage")
public class SmrtSecureStoragePlugin extends Plugin {

    private AndroidSecureStore store() {
        return new AndroidSecureStore(getContext(), SecureStoragePolicy.PREFS_NAME, SecureStoragePolicy.KEY_ALIAS);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (!SecureStoragePolicy.isValidKey(key)) {
            call.reject("Invalid storage key.");
            return;
        }
        JSObject result = new JSObject();
        try {
            String value = store().read(key);
            result.put("value", value == null ? JSObject.NULL : value);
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
            store().write(key, value);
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
        try {
            store().remove(key);
            call.resolve();
        } catch (Exception e) {
            call.reject("Secure storage remove failed.");
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        try {
            store().clear();
            call.resolve();
        } catch (Exception e) {
            call.reject("Secure storage clear failed.");
        }
    }
}
