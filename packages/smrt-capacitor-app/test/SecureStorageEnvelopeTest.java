package com.happyvertical.smrt.capacitor.app;

import java.security.GeneralSecurityException;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/** Plain-Java test exercising real AES-256-GCM encryption/decryption without Android. */
public final class SecureStorageEnvelopeTest {

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    private static SecretKey generateKey() throws Exception {
        KeyGenerator gen = KeyGenerator.getInstance("AES");
        gen.init(256);
        return gen.generateKey();
    }

    private static void expectFailure(Runnable action, String what) {
        try {
            action.run();
        } catch (RuntimeException expected) {
            return;
        }
        throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        SecretKey key = generateKey();
        SecretKey otherKey = generateKey();

        String envelopeA = SecureStorageEnvelope.encrypt(key, "opaque-session-token-1");
        String envelopeB = SecureStorageEnvelope.encrypt(key, "opaque-session-token-1");
        check(envelopeA.startsWith("v1:"), "versioned envelope prefix");
        check(!envelopeA.equals(envelopeB), "fresh random IV per encryption");
        check(!envelopeA.contains("opaque-session-token-1"), "plaintext never appears in envelope");
        check("opaque-session-token-1".equals(SecureStorageEnvelope.decrypt(key, envelopeA)), "round-trip decrypt");

        // Wrong key must fail GCM tag verification.
        expectFailure(() -> {
            try {
                SecureStorageEnvelope.decrypt(otherKey, envelopeA);
            } catch (GeneralSecurityException e) {
                throw new RuntimeException(e);
            }
        }, "wrong key rejected");

        // Tampered ciphertext byte must fail GCM tag verification deterministically.
        String[] parts = envelopeA.split(":", 3);
        byte[] cipherBytes = java.util.Base64.getDecoder().decode(parts[2]);
        cipherBytes[0] ^= 0x01;
        String tampered = parts[0] + ":" + parts[1] + ":" + java.util.Base64.getEncoder().encodeToString(cipherBytes);
        expectFailure(() -> {
            try {
                SecureStorageEnvelope.decrypt(key, tampered);
            } catch (GeneralSecurityException e) {
                throw new RuntimeException(e);
            }
        }, "tampered ciphertext rejected");

        // Malformed envelopes must be rejected.
        for (String bad : new String[]{"", "v0:aa:bb", "v1:onlyone", "v1:a:b:c", "v1:!!:!!"}) {
            expectFailure(() -> {
                try {
                    SecureStorageEnvelope.decrypt(key, bad);
                } catch (GeneralSecurityException e) {
                    throw new RuntimeException(e);
                }
            }, "malformed envelope rejected: " + bad);
        }
        System.out.println("SecureStorageEnvelopeTest: ok");
    }
}
