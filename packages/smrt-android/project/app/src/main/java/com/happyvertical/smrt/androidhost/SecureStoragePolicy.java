package com.happyvertical.smrt.androidhost;

import java.util.regex.Pattern;

/**
 * Pure validation rules for Keystore-backed session storage for the native Android session.
 * Tested with plain Java (no Android SDK required).
 */
final class SecureStoragePolicy {

    static final String KEY_ALIAS = "smrt_native_session_aes256_v1";
    static final String PREFS_NAME = "smrt_native_session";
    static final int MAX_VALUE_CHARS = 16_384;
    private static final Pattern VALID_KEY = Pattern.compile("^[a-zA-Z0-9._-]{1,128}$");

    private SecureStoragePolicy() {}

    static boolean isValidKey(String key) {
        return key != null && VALID_KEY.matcher(key).matches();
    }

    static boolean isValidValue(String value) {
        return value != null && !value.isEmpty() && value.length() <= MAX_VALUE_CHARS;
    }
}
