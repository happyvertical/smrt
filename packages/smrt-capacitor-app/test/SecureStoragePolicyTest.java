package com.happyvertical.smrt.capacitor.app;

/** Plain-Java test (no JUnit, no Android): run by scripts/validate-plugin.mjs --test. */
public final class SecureStoragePolicyTest {

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    public static void main(String[] args) {
        check(SecureStoragePolicy.isValidKey("session_token"), "simple key");
        check(SecureStoragePolicy.isValidKey("app.slot-1_v2"), "allowed punctuation");
        check(!SecureStoragePolicy.isValidKey(null), "null key");
        check(!SecureStoragePolicy.isValidKey(""), "empty key");
        check(!SecureStoragePolicy.isValidKey("../evil"), "traversal key");
        check(!SecureStoragePolicy.isValidKey("a:b"), "colon key");
        check(!SecureStoragePolicy.isValidKey("a".repeat(129)), "overlong key");

        check(SecureStoragePolicy.isValidValue("opaque-token"), "normal value");
        check(!SecureStoragePolicy.isValidValue(null), "null value");
        check(!SecureStoragePolicy.isValidValue(""), "empty value");
        check(!SecureStoragePolicy.isValidValue("x".repeat(SecureStoragePolicy.MAX_VALUE_CHARS + 1)), "oversized value");
        System.out.println("SecureStoragePolicyTest: ok");
    }
}
